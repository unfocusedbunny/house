// Turns the Blender export into small, fast files for the app.
// Usage: node scripts/build-model.mjs [source.glb]
// - splits it in two: "house" (shows first) and "garden" (loads right after)
// - compresses shapes (meshopt) and textures (webp), keeps every object name
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, prune, weld, meshopt, textureCompress } from '@gltf-transform/functions';
import { MeshoptEncoder, MeshoptDecoder } from 'meshoptimizer';
import sharp from 'sharp';
import fs from 'node:fs';
import crypto from 'node:crypto';

const SRC = process.argv[2] || 'model-src/house.glb';
const OUT = 'public/model';
await MeshoptEncoder.ready; await MeshoptDecoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder });

// which top-level groups (children of "House") go in which part
const PARTS = {
  house: ['Level_GF', 'Level_UF', 'Level_Attic', 'Roof', 'Lot'],
  garden: ['Garden', 'CastleWall'],
};

fs.mkdirSync(OUT, { recursive: true });
for (const f of fs.readdirSync(OUT)) if (/^(house|garden)-.*\.glb$/.test(f)) fs.unlinkSync(`${OUT}/${f}`);
// parts that load only on request (the castle estate, scripts/build-estate.mjs) stay as they are
let lazy = [];
try { lazy = JSON.parse(fs.readFileSync(`${OUT}/manifest.json`, 'utf8')).parts.filter(p => p.lazy); } catch { /* first build */ }
const manifest = { parts: [] };
const known = Object.values(PARTS).flat();

for (const [part, keep] of Object.entries(PARTS)) {
  const doc = await io.read(SRC);
  const house = doc.getRoot().listScenes()[0].listChildren().find(n => n.getName() === 'House');
  for (const child of house.listChildren()) {
    const name = child.getName();
    if (!known.includes(name)) console.warn(`! "${name}" is not in any part: it goes in "house"`);
    const inPart = keep.includes(name) || (part === 'house' && !known.includes(name));
    if (!inPart) {   // drop the whole branch (collect first: disposing while walking skips siblings)
      const drop = []; child.traverse(n => drop.push(n)); drop.forEach(n => n.dispose());
    }
  }
  // Blender writes texCoord -1 for some textures (shutters, door chevrons); that made prune drop
  // their UVs and they rendered black. They use the first UV map, so say so.
  for (const mat of doc.getRoot().listMaterials())
    for (const ti of [mat.getBaseColorTextureInfo(), mat.getNormalTextureInfo(), mat.getEmissiveTextureInfo(),
      mat.getOcclusionTextureInfo(), mat.getMetallicRoughnessTextureInfo()])
      if (ti && ti.getTexCoord() < 0) ti.setTexCoord(0);
  // Doors and drawers turn around their own origin (the hinge). Compression (meshopt's quantize) moves a
  // childless node's origin to the middle of its shape, so the doors swung around their middle (Mimi, Dec 3).
  // The shape goes on a child node instead: that one gets moved, the door node keeps its hinge.
  for (const n of doc.getRoot().listNodes()) {
    const mesh = n.getMesh(), x = n.getExtras();
    if (!mesh || (x?.move !== 'swing' && x?.move !== 'slide')) continue;
    n.addChild(doc.createNode(n.getName() + '_shape').setMesh(mesh));
    n.setMesh(null);
  }
  await doc.transform(
    dedup({ keepUniqueNames: true }),
    prune({ keepLeaves: true, keepAttributes: false }),
    weld(),
    textureCompress({ encoder: sharp, targetFormat: 'webp', quality: 80, resize: [1024, 1024] }),
    meshopt({ encoder: MeshoptEncoder, level: 'high' }),
  );
  const bytes = await io.writeBinary(doc);
  const hash = crypto.createHash('sha1').update(bytes).digest('hex').slice(0, 8);
  const file = `${part}-${hash}.glb`;
  fs.writeFileSync(`${OUT}/${file}`, bytes);
  manifest.parts.push({ name: part, file, bytes: bytes.byteLength });
  console.log(part, (bytes.byteLength / 1024).toFixed(0) + ' KB');
}
manifest.parts.push(...lazy);
fs.writeFileSync(`${OUT}/manifest.json`, JSON.stringify(manifest, null, 2));
console.log('source', (fs.statSync(SRC).size / 1024).toFixed(0) + ' KB');
