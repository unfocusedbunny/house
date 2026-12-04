// The home-screen icons (Mimi, Dec 4), made from public/icon.svg: the same house as on the Playground page
// (cutaway + sun marker). Run `node scripts/icons.mjs` after changing icon.svg.
//  - icon-192 / icon-512: the rounded tile as it is (Android, desktop)
//  - apple-touch-icon (180): the square tile, edge to edge; the iPhone rounds the corners itself
//  - maskable-512: edge to edge with room around the house, for Android's round and squircle masks
import fs from 'node:fs';
import sharp from 'sharp';

const svg = fs.readFileSync('public/icon.svg', 'utf8');
const TILE = '<rect x="17" y="19" width="222" height="222" rx="50" fill="url(#bg)"/>';
if (!svg.includes(TILE)) throw new Error('icon.svg: the background tile changed, update TILE in scripts/icons.mjs');
// [x, y, size] of the part to show; the tile becomes a plain square that fills it
const square = ([x, y, n]) => svg
  .replace(/viewBox="[^"]*"/, `viewBox="${x} ${y} ${n} ${n}"`)
  .replace(TILE, `<rect x="${x}" y="${y}" width="${n}" height="${n}" fill="url(#bg)"/>`);
const centre = [17 + 111, 19 + 111];
const out = (name, src, px) => sharp(Buffer.from(src), { density: 72 * px / 222 * 2 }).resize(px, px).png().toFile('public/icons/' + name);

await out('icon-192.png', svg, 192);
await out('icon-512.png', svg, 512);
await out('apple-touch-icon.png', square([17, 19, 222]), 180);
const m = 222 / 0.82;   // the house inside the middle 80 % that every mask keeps
await out('maskable-512.png', square([centre[0] - m / 2, centre[1] - m / 2, m]), 512);
console.log('icons written to public/icons/');
