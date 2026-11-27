import { deflateOptimal } from './optimal.mjs';
import { inflateSync } from 'node:zlib';
const d = Buffer.from('hello hello hello world world 1234567890');
const s = deflateOptimal(new Uint8Array(d));
console.log([...s].map((b) => b.toString(16).padStart(2, '0')).join(' '));
try { console.log(inflateSync(s).toString()); } catch (e) { console.log('ERR', e.message); }
