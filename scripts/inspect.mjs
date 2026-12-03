import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const doc = await io.read(process.argv[2]);
const root = doc.getRoot();
console.log('meshes', root.listMeshes().length, 'materials', root.listMaterials().length, 'textures', root.listTextures().length, 'nodes', root.listNodes().length, 'accessors', root.listAccessors().length);
let tex = 0; for (const t of root.listTextures()) { tex += t.getImage().byteLength; }
let geo = 0; for (const a of root.listAccessors()) geo += a.getArray().byteLength;
console.log('texture bytes', tex, 'geometry bytes', geo);
for (const t of root.listTextures()) console.log('  tex', t.getName(), t.getMimeType(), t.getSize(), t.getImage().byteLength);
function walk(n, d) {
  const m = n.getMesh();
  let tris = 0; if (m) for (const p of m.listPrimitives()) { const i = p.getIndices(); tris += (i ? i.getCount() : p.getAttribute('POSITION').getCount()) / 3; }
  if (d <= 2) console.log('  '.repeat(d) + n.getName() + (m ? ` [${m.listPrimitives().length}p ${tris}t]` : '') + (n.listChildren().length ? ` (${n.listChildren().length} kids)` : ''));
  for (const c of n.listChildren()) walk(c, d + 1);
}
for (const s of root.listScenes()) for (const n of s.listChildren()) walk(n, 0);
