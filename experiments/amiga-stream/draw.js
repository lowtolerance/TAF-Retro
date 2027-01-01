// SPDX-License-Identifier: GPL-2.0-or-later
// The client. It knows one-bit surfaces in a flat memory, three-input raster operations, rows of up to six bit layers,
// palette changes at a place on the screen, small movable pictures, and looping samples. It knows no machine and no game.
export const WIDTH = 838, LEFT = 69, LINES = 312, EDGE = 1816;
const u16 = (m, a) => m[a] << 8 | m[a + 1];

// Three-input raster operation on rows of 16-bit words. op: function table (8 bits), flags, shifts, masks, constants, size, steps, places.
export const OP = { table: 0, flags: 1, shiftA: 2, shiftB: 3, maskA: 4, maskZ: 5, a: 6, b: 7, c: 8, wide: 9, high: 10, stepA: 11, stepB: 12, stepC: 13, stepD: 14, A: 15, B: 16, C: 17, D: 18, count: 19 };
export const F = { A: 1, B: 2, C: 4, D: 8, back: 16, fill: 32, edges: 64, carry: 128, line: 256, steep: 512, up: 1024, also: 2048, single: 4096, under: 8192 };
export function raster(m, size, o, write, read) {
  const mask = size - 1 & ~1, t = o[OP.table], f = o[OP.flags]; if (f & F.line) return line(m, mask, o, write, read);
  let pa = o[OP.A], pb = o[OP.B], pc = o[OP.C], pd = o[OP.D]; const back = f & F.back ? 1 : 0, step = back ? -2 : 2, s = back ? -1 : 1, sa = o[OP.shiftA], sb = o[OP.shiftB], wide = o[OP.wide];
  let a = o[OP.a], b = o[OP.b], c = o[OP.c], hb = o[OP.b], oa = 0, ob = 0;
  for (let y = o[OP.high]; y--;) {
    let k = o[OP.maskA], carry = f & F.carry ? 1 : 0;
    for (let x = wide; x--;) {
      if (!x) k &= o[OP.maskZ];
      if (f & F.A) { const p = pa & mask; if (read) read(p); a = m[p] << 8 | m[p + 1]; pa += step; }
      if (f & F.B) { const p = pb & mask; if (read) read(p); b = m[p] << 8 | m[p + 1]; pb += step; }
      if (f & F.C) { const p = pc & mask; if (read) read(p); c = m[p] << 8 | m[p + 1]; pc += step; }
      const na = a & k, ha = back ? (na << 16 | oa) >>> 16 - sa & 65535 : (oa << 16 | na) >>> sa & 65535; oa = na;
      if (f & F.B) { hb = back ? (b << 16 | ob) >>> 16 - sb & 65535 : (ob << 16 | b) >>> sb & 65535; ob = b; }
      let d = mix(ha, hb, c, t);
      if (f & F.fill) { let q = 0; for (let i = 0; i < 16; i++) { const bit = d >> i & 1; if (f & F.edges) { carry ^= bit; q |= carry << i; } else { q |= (carry | bit) << i; carry ^= bit; } } d = q; }
      if (f & F.D) { write(pd & mask, d); pd += step; }
      k = 65535;
    }
    pa += s * o[OP.stepA]; pb += s * o[OP.stepB]; pc += s * o[OP.stepC]; pd += s * o[OP.stepD];
  }
}
const mix = (a, b, c, t) => { const A = ~a, B = ~b, C = ~c; return ((t & 128 && a & b & c) | (t & 64 && a & b & C) | (t & 32 && a & B & c) | (t & 16 && a & B & C) | (t & 8 && A & b & c) | (t & 4 && A & b & C) | (t & 2 && A & B & c) | (t & 1 && A & B & C)) & 65535; };
// A patterned line. A holds the running error, stepA and stepB what each move adds to it.
function line(m, mask, o, write, read) {
  const f = o[OP.flags], t = o[OP.table]; let first = true, under = !!(f & F.under), x = o[OP.shiftA], n = o[OP.shiftB], e = o[OP.A], p = o[OP.C], d = o[OP.D], pb = o[OP.B], b = o[OP.b], c = o[OP.c]; const a = o[OP.a] & o[OP.maskA];
  const right = () => { if (++x === 16) { x = 0; p += 2; } }, left = () => { if (x-- === 0) { x = 15; p -= 2; } }, down = () => { p += o[OP.stepC]; first = true; }, up = () => { p -= o[OP.stepC]; first = true; };
  for (let i = o[OP.high]; i--;) {
    if (f & F.B) { const q = pb & mask; if (read) read(q); b = u16(m, q); pb += o[OP.stepB]; } if (f & F.C) { const q = p & mask; if (read) read(q); c = u16(m, q); }
    const r = mix(a >>> x, (b << 16 | b) >>> n & 1 ? 65535 : 0, c, t); if (n-- === 0) n = 15; const go = (!(f & F.single) || first) && f & F.C; first = false;
    if (!under) f & F.steep ? f & F.up ? up() : down() : f & F.up ? left() : right();
    f & F.steep ? f & F.also ? left() : right() : f & F.also ? up() : down();
    if (f & F.A) e = e + o[under ? OP.stepB : OP.stepA] | 0; under = (e << 16 >> 16) < 0;
    if (go) write(d & mask, r); d = p;
  }
}

// Byte reader for the packet's streams.
export class Reader { constructor(b, p = 0) { this.b = b; this.p = p; } u() { let v = 0, s = 1, c; do { c = this.b[this.p++]; v += (c & 127) * s; s *= 128; } while (c & 128); return v; } s() { const v = this.u(); return v % 2 ? -(v + 1) / 2 : v / 2; } }
// A row band: how many rows, first pixel of the odd and even layers, where the window opens and closes, where movable pictures may begin, words per row, kind, two steps, six places.
export const BAND = 16, B = { rows: 0, odd: 1, even: 2, from: 3, to: 4, clip: 5, words: 6, kind: 7, step1: 8, step2: 9, at: 10 };
export const LAYER = [32768, 4096, 512, 64, 8, 0, 0, 0], DEPTH = [16384, 8192, 2048, 1024, 256, 128, 32, 16], MOVABLE = 16384 | 8192 | 2048 | 1024 | 256 | 128 | 32 | 16;
// Registers a change can name: 0–31 colors, 32 layer mode (1 hold-and-modify, 2 two pictures, 4 half-bright), 33 depths (picture 1, picture 2 × 8, 64 picture 2 in front).
export class Client {
  constructor(size = 1 << 20) { this.size = size; this.mem = new Uint8Array(size); this.pal = new Uint16Array(64); this.mode = 0; this.depth = 0; this.picture = new Uint16Array(WIDTH * LINES); this.op = new Int32Array(OP.count); this.bands = [[], []]; this.changes = []; this.items = []; this.art = []; this.place = 0; this.step = 0; this.index = new Uint8Array(1024); this.m = new Uint8Array(1024); this.z = new Uint16Array(1024); this.voices = [0, 1, 2, 3].map(() => ({ wave: null, next: null, at: 0, on: false, period: 0, volume: 0 })); this.waves = []; this.events = []; this.keep = false; this.quick = false; }
  packet(b) {
    const h = new Reader(b), n = []; for (let i = 0; i < 7; i++) n.push(h.u()); let p = h.p; const s = n.map((k) => { const r = new Reader(b, p); p += k; r.end = p; return r; });
    this.readBands(s[2]); this.readChanges(s[3]); this.readItems(s[4]); this.next = 0; this.change = 0; this.row = 0; this.band = 0; this.start();
    const o = s[0], data = s[1];
    while (o.p < o.end) {
      const v = o.u(), k = v & 3;
      if (k === 0) { this.place += o.s(); const c = v >> 2; this.mem.set(data.b.subarray(data.p, data.p += c), this.place); this.place += c; }
      else if (k === 1) { this.readOp(o, v >> 2); raster(this.mem, this.size, this.op, (q, d) => { this.mem[q] = d >> 8; this.mem[q + 1] = d; }); }
      else if (k === 2) this.show(v >> 2);
      else { const w = v >> 2; this.place += o.s(); const rows = o.u(); this.step += o.s(); for (let i = 0; i < rows; i++) this.mem.set(data.b.subarray(data.p, data.p += w), this.place + i * this.step); }
    }
    this.show(LINES); this.fix(s[5]); this.readSound(s[6]);
  }
  // Only the sound of a packet, for a player that works ahead of the picture.
  listen(b) { const h = new Reader(b), n = []; for (let i = 0; i < 7; i++) n.push(h.u()); const r = new Reader(b, h.p + n.slice(0, 6).reduce((x, y) => x + y)); r.end = r.p + n[6]; this.readSound(r); }
  readOp(o, mask) { for (let i = 0; i < OP.count; i++, mask = Math.floor(mask / 2)) if (mask & 1) this.op[i] += o.s(); }
  readBands(r) {
    const v = r.u(), n = v >> 2, like = v & 3, old = like === 3 ? [] : this.bands[like]; let list = [];
    if (like === 2) list = this.bands[0]; else for (let i = 0; i < n; i++) { const q = old[i] || list[i - 1] || new Int32Array(BAND), c = new Int32Array(q); let m = r.u(); for (let k = 0; m; k++, m >>= 1) if (m & 1) c[k] += r.s(); list.push(c); }
    this.bands = [list, this.bands[0]];
  }
  readChanges(r) {
    const k = r.u(); if (k === 0) return; if (k === 1) { const n = r.u(); let at = -1; const c = this.changes.map((q) => q.slice()); for (let i = 0; i < n; i++) { at += r.u() + 1; c[at][3] ^= r.u(); } this.changes = c; return; }
    const n = r.u(), c = []; let y = 0, x = 0, g = 0; for (let i = 0; i < n; i++) { const d = r.u(); if (d & 1) { y += (d >> 2); x = 0; } if (d & 2) x = r.u(); g = g + r.s(); c.push([y, x, g, 0]); } for (const q of c) q[3] = r.u(); this.changes = c;
  }
  readItems(r) {
    const k = r.u(); if (k === 0) return; const c = []; for (let i = 0; i < k - 1; i++) { const q = (this.items[i] || [0, 0, 0, 0]).slice(), m = r.u(); for (let j = 0; j < 4; j++) if (m >> j & 1) q[j] += r.s(); if (m & 16) { const n = r.u(); this.art.push(r.b.slice(r.p, r.p += n)); q[3] = this.art.length - 1; } c.push(q); } this.items = c;
  }
  start() { this.rows = Array.from({ length: LINES }, () => null); for (const q of this.items) { const d = this.art[q[3]]; for (let i = 0; i < d.length / 4; i++) if (q[1] + i < LINES) (this.rows[q[1] + i] ||= []).push([q[0], q[2], u16(d, i * 4), u16(d, i * 4 + 2)]); } for (const r of this.rows) if (r) r.sort((a, b) => a[1] - b[1]); }
  // quick skips the drawing, to catch up fast.
  show(to) { if (this.quick) { while (this.change < this.changes.length && this.changes[this.change][0] < to) { const q = this.changes[this.change++]; this.set(q[2], q[3]); } return; } for (; this.next < to; this.next++) { while (this.band < this.bands[0].length && this.row === this.bands[0][this.band][0]) { this.band++; this.row = 0; } const b = this.bands[0][this.band]; this.line(this.next, b, this.row); this.row++; } }
  set(g, v) { if (g < 32) { this.pal[g] = v; this.pal[g + 32] = v >> 1 & 0x777; } else if (g === 32) this.mode = v; else this.depth = v; }
  line(y, b, row) {
    const e = this.index, M = this.m, Z = this.z, out = this.picture, base = y * WIDTH - LEFT, end = LEFT + WIDTH; const planes = b ? b[B.kind] & 7 : 0; e.fill(0);
    if (planes) { const dot = b[B.kind] >> 3, n = b[B.words]; for (let p = 0; p < planes; p++) { let a = b[B.at + p] + row * b[B.step1 + (p & 1)], x = b[B.odd + (p & 1)] >> 1; const bit = 1 << p; for (let i = 0; i < n; i++, a += 2) { const w = this.mem[a] << 8 | this.mem[a + 1]; if (!w) { x += 16 * dot; continue; } for (let k = 15; k >= 0; k--) { if (w >> k & 1) for (let j = 0; j < dot; j++) e[x + j & 1023] |= bit; x += dot; } } } }
    // What each pixel shows and how near it is, split where the mode changes.
    const from = b ? b[B.from] : 9999, to = b ? b[B.to] : 0, things = this.rows[y], sofar = this.change; let x = 0, c = sofar; const mode = this.mode, depth = this.depth;
    for (;;) { while (c < this.changes.length && this.changes[c][0] === y && this.changes[c][2] < 32) c++; const q = c < this.changes.length && this.changes[c][0] === y ? this.changes[c] : null, stop = Math.min(q ? q[1] : 1024, 1024); if (stop > x && planes) this.near(e, M, Z, x, stop); x = Math.max(x, stop); if (!q) break; if (q[2] === 32) this.mode = q[3]; else this.depth = q[3]; c++; }
    this.mode = mode; this.depth = depth; if (!planes) { M.fill(0); Z.fill(0); } let ham = null; if (things) { ham = M.slice(); this.movable(things, M, Z, b ? b[B.clip] : 9999); }
    // Colors, left to right.
    let hold = this.pal[0]; x = 0; c = sofar;
    for (;;) {
      const q = c < this.changes.length && this.changes[c][0] === y ? this.changes[c] : null, stop = Math.min(q ? q[1] : 1024, 1024);
      if (this.mode & 1) for (; x < stop; x++) { const s = x * 2; if (s < from || s >= to) { hold = this.pal[0]; if (x >= LEFT && x < end) out[base + x] = hold; continue; } const i = (ham || M)[x], k = e[x] >> 4; hold = k === 0 ? this.pal[i] : k === 1 ? hold & 0xff0 | i & 15 : k === 2 ? hold & 0x0ff | (i & 15) << 8 : hold & 0xf0f | (i & 15) << 4; if (x >= LEFT && x < end) out[base + x] = (Z[x] & MOVABLE) > (Z[x] & ~MOVABLE) ? this.pal[M[x]] : hold; }
      else for (; x < stop; x++) if (x >= LEFT && x < end) { const s = x * 2; out[base + x] = this.pal[s < to && (s >= from || things && s >= b[B.clip] && (Z[x] & MOVABLE) > (Z[x] & ~MOVABLE)) ? M[x] : 0]; }
      if (!q) break; this.set(q[2], q[3]); c++;
    }
    this.change = c;
  }
  near(e, M, Z, x, stop) {
    const p1 = LAYER[this.depth & 7], p2 = LAYER[this.depth >> 3 & 7], front = this.depth & 64; 
    if (!(this.mode & 2)) { const odd = !p2 && !(this.mode & 1); for (; x < stop; x++) { const s = e[x]; M[x] = odd && s & 16 ? s & 48 : s; Z[x] = s ? p2 : 0; } return; }
    for (; x < stop; x++) { const s = e[x], a = s & 1 | s >> 1 & 2 | s >> 2 & 4, b = s >> 1 & 1 | s >> 2 & 2 | s >> 3 & 4; if (b && (front || !a)) { M[x] = p2 ? b + 8 : 0; Z[x] = p2 | 3; } else if (a) { M[x] = p1 ? a : 0; Z[x] = p1 | 2; } else { M[x] = 0; Z[x] = 1; } }
  }
  movable(things, M, Z, clip) {
    const A = this.a ||= new Uint8Array(1060);
    for (let p = 6; p >= 0; p -= 2) {
      // Two shift registers. A new load replaces what was left of the last one.
      let two = 0, from = 1024, to = 0; for (const t of things) if ((t[0] & 6) === p) { two |= t[0] & 8; from = Math.min(from, t[1] >> 1); to = Math.max(to, (t[1] >> 1) + 32); } if (to === 0) continue; to = Math.min(to, 1024); A.fill(0, from, to);
      for (const t of things) if ((t[0] & 6) === p) { const s = t[0] & 1 ? 2 : 0; for (let i = 0, x = t[1] >> 1; i < 16; i++, x += 2) A[x] = A[x] & ~(3 << s) | (t[2] >> 15 - i & 1 | (t[3] >> 15 - i & 1) << 1) << s; }
      for (let x = from; x < to; x += 2) { const v = A[x]; if (!v) continue; const ca = v & 3, cb = v >> 2;
        for (let k = x; k < x + 2; k++) { if (k * 2 < clip) continue;
          if (two) { if (DEPTH[p + 1] > Z[k]) { M[k] = 16 | v; Z[k] |= DEPTH[p + 1]; } }
          else { if (ca) { if (DEPTH[p] > Z[k]) M[k] = 16 + 2 * p | ca; Z[k] |= DEPTH[p]; } if (cb) { if (DEPTH[p + 1] > Z[k]) M[k] = 16 + 2 * p | cb; Z[k] |= DEPTH[p + 1]; } } }
      }
    }
  }
  fix(r) { let at = 0; while (r.p < r.end) { at += r.u(); let n = r.u(); while (n--) { const k = r.u(), v = r.u(); this.picture.fill(v, at, at += k); } } }
  // Voices. Events: 0 play from the start, 1 stop, 2 period, 3 volume, 4 what to play once the current round ends.
  readSound(r) {
    this.events = []; let at = 0;
    while (r.p < r.end) { const v = r.u(), k = v >> 2 & 7; at += Math.floor(v / 32); let x = 0; if (k === 0 || k === 4) { const back = r.u(); if (back) x = this.waves.length - back; else { const n = r.u(), d = new Int8Array(n); let p = 0; for (let i = 0; i < n; i++) d[i] = p = p + r.b[r.p++] & 255; this.waves.push(d); x = this.waves.length - 1; } } else if (k > 1) x = r.u(); this.events.push([at, v & 3, k, x]); }
    if (!this.keep) this.events.forEach((e) => this.hear(e));
  }
  hear([, i, k, x]) { const v = this.voices[i]; if (k === 0) { v.wave = v.next = this.waves[x]; v.at = 0; v.on = true; } else if (k === 1) v.on = false; else if (k === 2) v.period = x; else if (k === 3) v.volume = x; else v.next = this.waves[x]; }
  // One picture's worth of sound into two arrays. tick is how many clock ticks of the sample rate divider pass per output sample.
  play(left, right, tick, lines = 313) {
    const n = left.length; let e = 0; left.fill(0); right.fill(0);
    for (let i = 0; i < n; i++) { while (e < this.events.length && this.events[e][0] * n <= i * lines) this.hear(this.events[e++]); for (let c = 0; c < 4; c++) { const v = this.voices[c]; if (!v.on || !v.period || !v.wave) continue; v.at += tick / Math.max(v.period, 113); while (v.at >= v.wave.length) { v.at -= v.wave.length; v.wave = v.next; } const s = v.wave[Math.floor(v.at)] * v.volume / 8192; if (c === 0 || c === 3) left[i] += s; else right[i] += s; } }
    while (e < this.events.length) this.hear(this.events[e++]);
  }
}
