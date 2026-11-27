// Scratch probe (not part of the entry): decode the practice PNGs and print
// how small zlib level 9 can make each colour form under several filters.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { deflateSync, inflateSync } from 'node:zlib';
import { decodePng } from './program/scorer/checker/png.mjs';
import { formsOf, filtered, SCREEN } from './program/generator/subject/scale.mjs';

const dir = 'practice/input';
const manifest = JSON.parse(readFileSync('practice/reference/manifest.json', 'utf8'));
for (const inst of manifest.instances) {
  const id = inst.id;
  const bytes = new Uint8Array(readFileSync(join(dir, id, 'image.png')));
  const img = decodePng(bytes);
  const forms = formsOf(img.rgba);
  const row = [];
  for (const form of forms) {
    for (const choice of form.filters) {
      if (choice === 'brute') continue;
      let raw;
      try { raw = filtered(form.samples, img.width, img.height, form.bpp, choice); } catch { continue; }
      const z9 = deflateSync(raw, { level: 9, memLevel: 9, strategy: 0 });
      const z6 = deflateSync(raw, SCREEN);
      const z1 = deflateSync(raw, { level: 9, memLevel: 9, strategy: 1 });
      row.push({ ct: form.colourType, choice: String(choice), z6: z6.length, z9: z9.length, z1: z1.length });
    }
  }
  row.sort((a, b) => a.z9 - b.z9);
  console.log(id, inst.key.theme, 'scale', inst.key.scale_bytes, JSON.stringify(row.slice(0, 6)));
}
