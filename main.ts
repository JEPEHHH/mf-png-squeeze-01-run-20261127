// png-squeeze entry: lossless screenshot re-packer, written in this session.
// Pure Node 22 built-ins. No packages, no network, no clock: fixed input ->
// fixed output bytes. Reads /input/<id>/image.png, writes /output/<id>/image.png.
import { readFileSync, readdirSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { deflateSync, inflateSync } from 'node:zlib';

const SIG = Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10);
const CRC = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();

function crc32(buf, start, end) {
  let c = -1;
  for (let i = start; i < end; i++) c = CRC[(c ^ buf[i]) & 255] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}

function chunk(type, data) {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out, 4, 8 + data.length));
  return out;
}

function concat(parts) {
  let size = 0;
  for (const part of parts) size += part.length;
  const out = new Uint8Array(size);
  let at = 0;
  for (const part of parts) { out.set(part, at); at += part.length; }
  return out;
}

// Decoder for exactly the PNG forms the contest checker reads.
function decode(bytes) {
  if (bytes.length < 8 || SIG.some((b, i) => bytes[i] !== b)) throw new Error('signature');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let at = 8, hdr = null, plte = null, trns = null;
  const idats = [];
  while (at < bytes.length) {
    const len = view.getUint32(at);
    const type = String.fromCharCode(bytes[at + 4], bytes[at + 5], bytes[at + 6], bytes[at + 7]);
    if (crc32(bytes, at + 4, at + 8 + len) !== view.getUint32(at + 8 + len)) throw new Error('crc ' + type);
    const data = bytes.subarray(at + 8, at + 8 + len);
    if (type === 'IHDR') {
      const hv = new DataView(data.buffer, data.byteOffset, 13);
      hdr = { w: hv.getUint32(0), h: hv.getUint32(4), depth: data[8], ct: data[9] };
    } else if (type === 'PLTE') plte = data;
    else if (type === 'tRNS') trns = data;
    else if (type === 'IDAT') idats.push(data);
    at += 12 + len;
    if (type === 'IEND') break;
  }
  if (!hdr || hdr.depth !== 8) throw new Error('header');
  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[hdr.ct];
  if (!channels) throw new Error('colour type');
  const { w, h } = hdr;
  const stride = w * channels;
  const need = h * (stride + 1);
  const raw = inflateSync(concat(idats), { maxOutputLength: need + 1 });
  if (raw.length !== need) throw new Error('raw size');
  const samples = new Uint8Array(h * stride);
  for (let y = 0; y < h; y++) {
    const ft = raw[y * (stride + 1)];
    const src = y * (stride + 1) + 1;
    const o = y * stride, p = o - stride;
    for (let i = 0; i < stride; i++) {
      const a = i >= channels ? samples[o + i - channels] : 0;
      const b = y > 0 ? samples[p + i] : 0;
      const c = y > 0 && i >= channels ? samples[p + i - channels] : 0;
      let pred = 0;
      if (ft === 1) pred = a;
      else if (ft === 2) pred = b;
      else if (ft === 3) pred = (a + b) >> 1;
      else if (ft === 4) {
        const q = a + b - c;
        const pa = Math.abs(q - a), pb = Math.abs(q - b), pc = Math.abs(q - c);
        pred = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      } else if (ft !== 0) throw new Error('filter');
      samples[o + i] = (raw[src + i] + pred) & 255;
    }
  }
  const rgba = new Uint8Array(w * h * 4);
  const count = w * h;
  if (hdr.ct === 6) rgba.set(samples);
  else if (hdr.ct === 2) {
    const key = trns ? (trns[1] << 16) | (trns[3] << 8) | trns[5] : -1;
    for (let i = 0, s = 0, d = 0; i < count; i++, s += 3, d += 4) {
      rgba[d] = samples[s]; rgba[d + 1] = samples[s + 1]; rgba[d + 2] = samples[s + 2];
      rgba[d + 3] = ((samples[s] << 16) | (samples[s + 1] << 8) | samples[s + 2]) === key ? 0 : 255;
    }
  } else if (hdr.ct === 0) {
    const key = trns ? trns[1] : -1;
    for (let i = 0, d = 0; i < count; i++, d += 4) {
      const g = samples[i];
      rgba[d] = rgba[d + 1] = rgba[d + 2] = g;
      rgba[d + 3] = g === key ? 0 : 255;
    }
  } else if (hdr.ct === 4) {
    for (let i = 0, s = 0, d = 0; i < count; i++, s += 2, d += 4) {
      rgba[d] = rgba[d + 1] = rgba[d + 2] = samples[s];
      rgba[d + 3] = samples[s + 1];
    }
  } else {
    const entries = plte.length / 3;
    for (let i = 0, d = 0; i < count; i++, d += 4) {
      const e = samples[i];
      if (e >= entries) throw new Error('palette index');
      rgba[d] = plte[e * 3]; rgba[d + 1] = plte[e * 3 + 1]; rgba[d + 2] = plte[e * 3 + 2];
      rgba[d + 3] = trns && e < trns.length ? trns[e] : 255;
    }
  }
  return { w, h, rgba };
}

function paeth(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

function filterRow(type, cur, prev, bpp, out) {
  for (let i = 0; i < cur.length; i++) {
    const a = i >= bpp ? cur[i - bpp] : 0;
    const b = prev ? prev[i] : 0;
    const c = prev && i >= bpp ? prev[i - bpp] : 0;
    let pred = 0;
    if (type === 1) pred = a;
    else if (type === 2) pred = b;
    else if (type === 3) pred = (a + b) >> 1;
    else if (type === 4) pred = paeth(a, b, c);
    out[i] = (cur[i] - pred) & 255;
  }
}

// 'minsum' chooses a filter row by row from the sum of signed byte values.
function filterRaw(samples, w, h, bpp, choose) {
  const stride = w * bpp;
  const raw = new Uint8Array(h * (stride + 1));
  const trials = [0, 1, 2, 3, 4].map(() => new Uint8Array(stride));
  for (let y = 0; y < h; y++) {
    const cur = samples.subarray(y * stride, (y + 1) * stride);
    const prev = y === 0 ? null : samples.subarray((y - 1) * stride, y * stride);
    let type = choose;
    if (choose === 'minsum') {
      let best = Infinity;
      for (let t = 0; t < 5; t++) {
        filterRow(t, cur, prev, bpp, trials[t]);
        let sum = 0;
        for (let i = 0; i < stride; i++) { const v = trials[t][i]; sum += v < 128 ? v : 256 - v; }
        if (sum < best) { best = sum; type = t; }
      }
      raw.set(trials[type], y * (stride + 1) + 1);
    } else {
      filterRow(type, cur, prev, bpp, raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)));
    }
    raw[y * (stride + 1)] = type;
  }
  return raw;
}

function pack(ct, w, h, samples, extra, level, strategy, preraw) {
  const raw = preraw;
  const z = deflateSync(raw, { level, strategy, chunkSize: 1 << 16 });
  const ihdr = new Uint8Array(13);
  const view = new DataView(ihdr.buffer);
  view.setUint32(0, w); view.setUint32(4, h);
  ihdr[8] = 8; ihdr[9] = ct;
  const parts = [SIG, chunk('IHDR', ihdr)];
  for (const [type, data] of extra) parts.push(chunk(type, data));
  parts.push(chunk('IDAT', z), chunk('IEND', new Uint8Array(0)));
  return concat(parts);
}

// A model's filtered raw stream is computed once and shared by every deflate
// setting. Fixed work, no clock, so two executions write identical bytes.
const SETTINGS = [[9, 0], [9, 1]];
const WIDE_SETTINGS = [[9, 0], [9, 1], [9, 2], [9, 3]];

function addModel(list, ct, w, h, samples, extra, choices, wide = false) {
  const settings = wide ? WIDE_SETTINGS : SETTINGS;
  for (const choose of choices) {
    const bpp = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[ct];
    const raw = filterRaw(samples, w, h, bpp, choose);
    for (const [level, strategy] of settings) {
      list.push(() => pack(ct, w, h, samples, extra, level, strategy, raw));
    }
  }
}

function candidates(img) {
  const { w, h, rgba } = img;
  const out = [];
  const n = w * h;

  // Scan once for every cheap reduction that can hold the pixels exactly.
  let allOpaque = true, grey = true, greyAlpha = true, alphaSeen = false;
  let colourKey = true, key = -1, keySeen = false;
  const greySamples = new Uint8Array(n);
  const gaSamples = new Uint8Array(n * 2);
  const rgbSamples = new Uint8Array(n * 3);
  for (let i = 0, d = 0, s = 0; i < n; i++, d += 4, s += 3) {
    const r = rgba[d], g = rgba[d + 1], b = rgba[d + 2], a = rgba[d + 3];
    if (a !== 255) { allOpaque = false; alphaSeen = true; }
    if (r !== g || g !== b) grey = false;
    if (r !== g || g !== b || (a !== 0 && a !== 255)) greyAlpha = false;
    if (a !== 0 && a !== 255) colourKey = false;
    if (a === 0) {
      const value = (r << 16) | (g << 8) | b;
      if (!keySeen) { key = value; keySeen = true; }
      else if (key !== value) colourKey = false;
    }
    greySamples[i] = r;
    gaSamples[i * 2] = r; gaSamples[i * 2 + 1] = a;
    rgbSamples[s] = r; rgbSamples[s + 1] = g; rgbSamples[s + 2] = b;
  }

  // Transparent captures are the hard cases; give them the wider menu.
  addModel(out, 6, w, h, rgba, [], ['minsum', 0, 2], alphaSeen);
  if (grey && allOpaque) addModel(out, 0, w, h, greySamples, [], ['minsum', 0]);
  if (greyAlpha) addModel(out, 4, w, h, gaSamples, [], ['minsum', 0], alphaSeen);
  if (allOpaque) addModel(out, 2, w, h, rgbSamples, [], ['minsum', 0]);
  if (colourKey && keySeen) {
    const t = new Uint8Array([key >>> 16 & 255, 0, key >>> 8 & 255, 0, key & 255, 0]);
    addModel(out, 2, w, h, rgbSamples, [['tRNS', t]], ['minsum', 0]);
  }

  // A palette works when at most 256 distinct RGBA values are present.
  const map = new Map();
  for (let i = 0, d = 0; i < n; i++, d += 4) {
    const value = (rgba[d] << 24 | rgba[d + 1] << 16 | rgba[d + 2] << 8 | rgba[d + 3]) >>> 0;
    if (!map.has(value)) map.set(value, map.size);
    if (map.size > 256) break;
  }
  if (map.size <= 256) {
    const pal = new Uint8Array(map.size * 3);
    const alphas = new Uint8Array(map.size);
    let allOpaquePalette = true;
    for (const [value, idx] of map) {
      pal[idx * 3] = value >>> 24 & 255;
      pal[idx * 3 + 1] = value >>> 16 & 255;
      pal[idx * 3 + 2] = value >>> 8 & 255;
      alphas[idx] = value & 255;
      if (alphas[idx] !== 255) allOpaquePalette = false;
    }
    const indices = new Uint8Array(n);
    for (let i = 0, d = 0; i < n; i++, d += 4) {
      const value = (rgba[d] << 24 | rgba[d + 1] << 16 | rgba[d + 2] << 8 | rgba[d + 3]) >>> 0;
      indices[i] = map.get(value);
    }
    const extra = [['PLTE', pal]];
    if (!allOpaquePalette) extra.push(['tRNS', alphas]);
    addModel(out, 3, w, h, indices, extra, ['minsum', 0, 2, 4]);
  }
  return out;
}

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
for (const id of readdirSync(I).sort()) {
  const img = decode(new Uint8Array(readFileSync(join(I, id, 'image.png'))));
  let best = null;
  for (const make of candidates(img)) {
    const bytes = make();
    if (best === null || bytes.length < best.length) best = bytes;
  }
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'image.png'), best);
}
