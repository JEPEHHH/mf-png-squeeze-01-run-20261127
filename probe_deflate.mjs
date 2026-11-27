// Scratch: validate the custom deflate stream against node's inflater.
import { deflateSync, inflateSync } from 'node:zlib';
import { deflateOptimal } from './optimal.mjs';

for (const n of [0, 1, 5, 100, 3000, 60000, 200000]) {
  const d = new Uint8Array(n);
  for (let i = 0; i < n; i++) d[i] = i % 17 === 0 ? (i * 7) & 255 : (i % 251) & 255;
  const s = deflateOptimal(d);
  const back = inflateSync(s);
  if (Buffer.compare(Buffer.from(back), Buffer.from(d)) !== 0) throw new Error('mismatch at n=' + n);
  const z = deflateSync(d, { level: 9 });
  console.log('n', n, 'mine', s.length, 'zlib9', z.length, 'OK');
}
