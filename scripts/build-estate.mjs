// The castle estate round the house (Mimi, Dec 4): its own small file that only loads when you tap the estate
// button, so the house opens as fast as before.
// Usage: node scripts/build-estate.mjs [model-src/estate.glb]   (made by estate.py in Blender)
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, prune, weld, meshopt, textureCompress } from '@gltf-transform/functions';
import { MeshoptEncoder, MeshoptDecoder } from 'meshoptimizer';
import sharp from 'sharp';
import fs from 'node:fs';
import crypto from 'node:crypto';

const SRC = process.argv[2] || 'model-src/estate.glb';
const OUT = 'public/model';
await MeshoptEncoder.ready; await MeshoptDecoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder });

const doc = await io.read(SRC);
await doc.transform(
  dedup({ keepUniqueNames: true }),
  prune({ keepLeaves: true, keepAttributes: false }),
  weld(),
  textureCompress({ encoder: sharp, targetFormat: 'webp', quality: 80, resize: [1024, 1024] }),
  meshopt({ encoder: MeshoptEncoder, level: 'high' }),
);
const bytes = await io.writeBinary(doc);
const hash = crypto.createHash('sha1').update(bytes).digest('hex').slice(0, 8);
const file = `estate-${hash}.glb`;
for (const f of fs.readdirSync(OUT)) if (/^estate-.*\.glb$/.test(f)) fs.unlinkSync(`${OUT}/${f}`);
fs.writeFileSync(`${OUT}/${file}`, bytes);
const manifest = JSON.parse(fs.readFileSync(`${OUT}/manifest.json`, 'utf8'));
manifest.parts = manifest.parts.filter(p => p.name !== 'estate');
manifest.parts.push({ name: 'estate', file, bytes: bytes.byteLength, lazy: true });   // lazy: only on request
fs.writeFileSync(`${OUT}/manifest.json`, JSON.stringify(manifest, null, 2));
console.log('estate', (bytes.byteLength / 1024).toFixed(0) + ' KB');
