import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const doc = await io.read(process.argv[2]);
function walk(n, path, d) {
  const m = n.getMesh(); let bytes = 0;
  if (m) for (const p of m.listPrimitives()) { for (const a of p.listAttributes()) bytes += a.getArray().byteLength; const i = p.getIndices(); if (i) bytes += i.getArray().byteLength; }
  let sub = bytes;
  const kids = n.listChildren().map(c => walk(c, path + '/' + n.getName(), d + 1));
  for (const k of kids) sub += k;
  if (d >= 3 || process.argv[3] === 'all') console.log(path + '/' + n.getName(), bytes ? Math.round(bytes/1024)+'KB' : '', 'sub', Math.round(sub/1024)+'KB', JSON.stringify(n.getTranslation().map(v=>+v.toFixed(2))));
  return sub;
}
for (const s of doc.getRoot().listScenes()) for (const n of s.listChildren()) walk(n, '', 0);
