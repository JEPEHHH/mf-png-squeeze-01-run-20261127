// Optimal-parsing DEFLATE writer (dynamic Huffman), pure Node built-ins.
// Used as an alternative to node:zlib: whichever stream is shorter wins.
// Deterministic: no clock, no randomness, no environment input.

const LBASE = [3,4,5,6,7,8,9,10,11,13,15,17,19,23,27,31,35,43,51,59,67,83,99,115,131,163,195,227,258];
const LEXTRA = [0,0,0,0,0,0,0,0,1,1,1,1,2,2,2,2,3,3,3,3,4,4,4,4,5,5,5,5,0];
const DBASE = [1,2,3,4,5,7,9,13,17,25,33,49,65,97,129,193,257,385,513,769,1025,1537,2049,3073,4097,6145,8193,12289,16385,24577];
const DEXTRA = [0,0,0,0,1,1,2,2,3,3,4,4,5,5,6,6,7,7,8,8,9,9,10,10,11,11,12,12,13,13];
const CLORDER = [16,17,18,0,8,7,9,6,10,5,11,4,12,3,13,2,14,1,15];
const MAXLIT = 286;
const MAXDIST = 30;

function codeLengths(freq, maxBits, maxCode) {
  const heap = [];
  for (let i = 0; i < maxCode; i++) if (freq[i] > 0) heap.push({ s: freq[i], i, l: 0 });
  const root = { s: 0, i: -1, l: 0, a: null, b: null };
  const leaves = new Array(maxCode).fill(null);
  if (heap.length === 0) return { lengths: new Uint8Array(maxCode), lengthsNz: 0 };
  if (heap.length === 1) {
    const one = heap[0];
    const lengths = new Uint8Array(maxCode);
    lengths[one.i] = 1;
    return { lengths, lengthsNz: 1 };
  }
  // Simple O(n^2) Huffman build: alphabets are tiny (<= 316 symbols).
  const nodes = heap.map((h) => ({ s: h.s, i: h.i, a: null, b: null }));
  while (nodes.length > 1) {
    let bi = 0, bj = 1;
    if (nodes[bi].s > nodes[bj].s) [bi, bj] = [bj, bi];
    for (let k = 2; k < nodes.length; k++) {
      if (nodes[k].s < nodes[bi].s) { bj = bi; bi = k; }
      else if (nodes[k].s < nodes[bj].s) bj = k;
    }
    const a = nodes[bi], b = nodes[bj];
    nodes[bi] = { s: a.s + b.s, a, b };
    nodes.splice(bj, 1);
  }
  const walk = (node, depth) => {
    if (node.i >= 0) { leaves[node.i] = depth; return; }
    if (depth < maxBits) { walk(node.a, depth + 1); walk(node.b, depth + 1); }
    else { node.limited = true; }
  };
  walk(nodes[0], 0);
  // If the tree was too deep, flatten by assigning depth cap to all leaves.
  let tooDeep = false;
  for (let i = 0; i < maxCode; i++) if (leaves[i] !== null && leaves[i] > maxBits) tooDeep = true;
  const lengths = new Uint8Array(maxCode);
  let nz = 0;
  if (tooDeep) {
    // Fallback: give every used symbol a near-uniform code within the cap.
    const used = [];
    for (let i = 0; i < maxCode; i++) if (freq[i] > 0) used.push(i);
    const bits = Math.max(1, Math.ceil(Math.log2(used.length)));
    if (bits > maxBits) {
      const overflow = used.length - (1 << maxBits);
      for (let k = 0; k < used.length; k++) lengths[used[k]] = k < overflow ? maxBits : Math.max(1, bits - 1);
    } else for (const i of used) lengths[i] = Math.max(1, bits);
    nz = used.length;
  } else {
    for (let i = 0; i < maxCode; i++) if (leaves[i] !== null && leaves[i] > 0) { lengths[i] = leaves[i]; nz++; }
  }
  return { lengths, lengthsNz: nz };
}

function canonicalCodes(lengths) {
  const counts = new Uint16Array(16);
  for (const l of lengths) if (l > 0) counts[l]++;
  const next = new Uint16Array(16);
  let code = 0;
  for (let b = 1; b <= 15; b++) { code = (code + counts[b - 1]) << 1; next[b] = code; }
  const out = new Uint16Array(lengths.length);
  for (let i = 0; i < lengths.length; i++) { const l = lengths[i]; if (l > 0) out[i] = next[l]++; }
  return out;
}

function rleCodeLengths(litLen, distLen) {
  const seq = [];
  const n = Math.max(MAXLIT, MAXDIST);
  let run = 0;
  const pushRun = () => {
    while (run > 0) {
      if (run >= 11) { const take = Math.min(138, run); seq.push([18, take - 11]); run -= take; }
      else if (run >= 3) { const take = Math.min(10, run); seq.push([17, take - 3]); run -= take; }
      else { while (run-- > 0) seq.push([0, 0]); run = 0; }
    }
  };
  for (let i = 0; i < n; i++) {
    const a = i < MAXLIT ? litLen[i] : 0;
    const b = i < MAXDIST ? distLen[i] : 0;
    if (a === 0 && b === 0) { run++; continue; }
    pushRun();
    seq.push([a, 0]);
    if (i >= MAXLIT) seq.push([b, 0]);
  }
  pushRun();
  return seq;
}

class Bits {
  constructor() { this.out = []; this.acc = 0; this.n = 0; }
  put(value, bits) {
    this.acc |= value << this.n;
    this.n += bits;
    while (this.n >= 8) {
      this.out.push(this.acc & 255);
      this.acc >>>= 8;
      this.n -= 8;
    }
  }
  finish() { if (this.n > 0) { this.out.push(this.acc & 255); this.acc = 0; this.n = 0; } return Uint8Array.from(this.out); }
}
const rev = (v, n) => { let r = 0; for (let k = 0; k < n; k++) { r = (r << 1) | ((v >>> k) & 1); } return r; };

function litSymbol(len) {
  for (let s = 0; s < 29; s++) if (len <= LBASE[s + 1] || s === 28) return 257 + s;
  return 285;
}
function distSymbol(d) {
  for (let s = 0; s < 30; s++) if (d <= DBASE[s + 1] || s === 29) return s;
  return 29;
}
const lExtraFor = (sym) => LEXTRA[sym - 257] ?? 0;
const dExtraFor = (sym) => DEXTRA[sym] ?? 0;

/** Hash-chain match search, returning one best (length, distance) per position. */
function findMatches(data) {
  const n = data.length;
  const WINDOW = 32768;
  const CHAIN = 48;
  const head = new Int32Array(65536).fill(-1);
  const prev = new Int32Array(n).fill(-1);
  const lenAt = new Uint8Array(n);
  const distAt = new Int32Array(n);
  const hashAt = (i) => ((data[i] * 65599 + data[i + 1] * 257 + data[i + 2]) ^ (data[i] << 7)) & 65535;
  for (let i = 0; i + 2 < n; i++) {
    const h = hashAt(i);
    let bestLen = 2, bestDist = 0;
    let p = head[h];
    let chain = CHAIN;
    while (p >= 0 && chain-- > 0) {
      const dist = i - p;
      if (dist > WINDOW) break;
      let l = 0;
      while (l < 258 && i + l < n && data[p + l] === data[i + l]) l++;
      if (l > bestLen) { bestLen = l; bestDist = dist; if (l === 258) break; }
      p = prev[p];
    }
    lenAt[i] = bestLen;
    distAt[i] = bestDist;
    prev[i] = head[h];
    head[h] = i;
  }
  return { lenAt, distAt };
}

/** One parse of the data into literal and match tokens, guided by per-token bit costs. */
function parse(data, matches, litBits, distBits, dynamic) {
  const n = data.length;
  const { lenAt, distAt } = matches;
  const cost = new Float32Array(n + 1);
  const next = new Int32Array(n + 1);
  const kind = new Uint8Array(n + 1);
  for (let i = n - 1; i >= 0; i--) {
    let best = cost[i + 1] + (litBits ? litBits[data[i]] : 8) + 1;
    next[i] = i + 1;
    kind[i] = 0;
    const len = lenAt[i], dist = distAt[i];
    if (len >= 3) {
      let c = 1;
      const sym = litSymbol(len);
      if (dynamic) c += (litBits ? litBits[sym] : 8) + lExtraFor(sym);
      const ds = distSymbol(dist);
      if (dynamic) c += (distBits ? distBits[ds] : 5) + dExtraFor(ds);
      c += cost[i + len];
      if (c < best) { best = c; next[i] = i + len; kind[i] = 1; }
    }
    cost[i] = best;
  }
  const tokens = [];
  let i = 0;
  while (i < n) {
    if (kind[i] === 0) tokens.push({ lit: data[i] });
    else tokens.push({ len: lenAt[i], dist: distAt[i] });
    i = next[i];
  }
  return tokens;
}

function tokenFreq(tokens) {
  const lit = new Uint32Array(MAXLIT);
  const dist = new Uint32Array(MAXDIST);
  for (const t of tokens) {
    if (t.lit !== undefined) lit[t.lit]++;
    else {
      lit[litSymbol(t.len)]++;
      dist[distSymbol(t.dist)]++;
    }
  }
  lit[256]++;
  return { lit, dist };
}

function buildBlock(tokens, final) {
  const { lit, dist } = tokenFreq(tokens);
  const cl = codeLengths(lit, 15, MAXLIT);
  const dl = codeLengths(dist, 15, MAXDIST);
  const seq = rleCodeLengths(cl.lengths, dl.lengths);
  const cf = new Uint32Array(19);
  for (const [s] of seq) cf[s]++;
  const cc = codeLengths(cf, 7, 19);
  const litCodes = canonicalCodes(cl.lengths);
  const distCodes = canonicalCodes(dl.lengths);
  const clCodes = canonicalCodes(cc.lengths);
  const bits = new Bits();
  bits.put(final ? 1 : 0, 1);
  bits.put(2, 2);
  let hlit = MAXLIT;
  while (hlit > 257 && cl.lengths[hlit - 1] === 0) hlit--;
  let hdist = MAXDIST;
  while (hdist > 1 && dl.lengths[hdist - 1] === 0) hdist--;
  let hclen = 19;
  while (hclen > 4 && cc.lengths[CLORDER[hclen - 1]] === 0) hclen--;
  bits.put(hlit - 257, 5);
  bits.put(hdist - 1, 5);
  bits.put(hclen - 4, 4);
  for (let i = 0; i < hclen; i++) bits.put(cc.lengths[CLORDER[i]], 3);
  for (const [s, extra] of seq) {
    bits.put(rev(clCodes[s], cc.lengths[s]), cc.lengths[s]);
    if (s === 16) bits.put(extra, 2);
    else if (s === 17) bits.put(extra, 3);
    else if (s === 18) bits.put(extra, 7);
  }
  for (const t of tokens) {
    if (t.lit !== undefined) {
      bits.put(rev(litCodes[t.lit], cl.lengths[t.lit]), cl.lengths[t.lit]);
    } else {
      const s = litSymbol(t.len);
      bits.put(rev(litCodes[s], cl.lengths[s]), cl.lengths[s]);
      if (lExtraFor(s)) bits.put(t.len - LBASE[s - 257], lExtraFor(s));
      const ds = distSymbol(t.dist);
      bits.put(rev(distCodes[ds], dl.lengths[ds]), dl.lengths[ds]);
      if (dExtraFor(ds)) bits.put(t.dist - DBASE[ds], dExtraFor(ds));
    }
  }
  bits.put(rev(litCodes[256], cl.lengths[256]), cl.lengths[256]);
  return bits.finish();
}

/** Compress one raw stream with an iterated optimal parse. */
export function deflateOptimal(data) {
  const matches = findMatches(data);
  let tokens = parse(data, matches, null, null, false);
  let best = buildBlock(tokens, true);
  for (let pass = 0; pass < 3; pass++) {
    const { lit, dist } = tokenFreq(tokens);
    const lc = codeLengths(lit, 15, MAXLIT).lengths;
    const dc = codeLengths(dist, 15, MAXDIST).lengths;
    const lb = new Float32Array(MAXLIT);
    const db = new Float32Array(MAXDIST);
    for (let i = 0; i < MAXLIT; i++) lb[i] = lc[i] || 15;
    for (let i = 0; i < MAXDIST; i++) db[i] = dc[i] || 15;
    tokens = parse(data, matches, lb, db, true);
    const block = buildBlock(tokens, true);
    if (block.length < best.length) best = block;
  }
  const adler = (() => {
    let a = 1, b = 0;
    for (let i = 0; i < data.length;) {
      const end = Math.min(data.length, i + 5552);
      for (; i < end; i++) { a += data[i]; b += a; }
      a %= 65521; b %= 65521;
    }
    return ((b << 16) | a) >>> 0;
  })();
  const out = new Uint8Array(2 + best.length + 4);
  out[0] = 0x78; out[1] = 0x5e;
  out.set(best, 2);
  new DataView(out.buffer).setUint32(2 + best.length, adler);
  return out;
}
