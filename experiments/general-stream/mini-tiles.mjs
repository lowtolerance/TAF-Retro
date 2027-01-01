// SPDX-License-Identifier: GPL-2.0-or-later
// Master System, Game Gear, SG-1000, PC Engine, Neo Geo Pocket and WonderSwan in general engine terms. Runs on the server only.
import { Hearing, soundSetup } from './mini-sound.mjs';
import { colors } from './mini-log.mjs';
import { Translator, band, fill } from './translator.mjs';

const rgb = c => colors[c], hue = (c, i) => c[i * 2] | (c[i * 2 + 1] << 8);
class Tiled extends Translator {
  /** o.memory: carried over from the last translator when the screen size changes. sizes: how many bytes of each kind of memory the tap reports. tables: how many per-line tables. */
  constructor(o, sizes, setup) { const s = soundSetup(o.chip); super({ ...o, setup: { size: [o.w, o.h], block: 1, colors, ...setup, ...s } }); this.size = [o.w, o.h]; this.hearing = new Hearing(o.chip, s); this.memory = o.memory ?? sizes.map(n => new Uint8Array(n)); }
  frame({ ev, sound, total, want }) {
    const segments = [], { memory, setup: { tables = 0 } } = this; let last = '', dirty = true;
    const start = () => segments.push({ mem: { m: memory.map(b => b.slice()), tables: Array.from({ length: tables }, () => new Int32Array(this.size[1])), used: new Set() }, lines: [] });
    for (const [k, a, b, c] of ev) {
      if (k === 'M') { memory[a].set(c, b); dirty = true; continue; }
      const l = this.line(a), key = this.key(l);
      if (l.y < 0 || l.y >= this.size[1]) continue;
      if (dirty || key !== last) start();
      dirty = false; last = key; segments.at(-1).lines.push(l);
    }
    if (!segments.length) start();
    const heard = this.hearing.frame(sound, total);
    return super.frame(segments, want, heard.sound, heard.extras, heard.notes);
  }
  key() { return ''; } // Registers that move whole maps count as a change of memory.
  palette({ mem }) { const c = mem.m[1]; return Array.from({ length: c.length >> 1 }, (_, i) => hue(c, i)); }
  parts([, , tile, , size]) { return Array.from({ length: (size & 15) * (size >> 4) }, (_, i) => tile + i); }
  lines({ mem }) { return [...mem.used].sort((a, b) => a - b).map(i => [i, mem.tables[i]]); }
}
// Collect lines of a map into bands. Scroll that changes from line to line ends up in tables.
function plane(list, mem, l, { bank = 0, pal = 0, per, x, y, first = 0, cols = 1, rows = 1, pri = 0, tag = 0, mask = 0, xs, ys }) {
  const W = cols * 256, H = rows * 256, p = list.at(-1), op = ['plane', bank, pal, per, l, l + 1, x & (W - 1), y & (H - 1), first, cols, rows, pri, tag, mask, 0, 0, 0];
  if (p?.mem === mem && p.op[0] === 'plane' && p.op[5] === l && op.every((v, i) => (i >= 4 && i <= 7) || v === p.op[i])) { p.op[5]++; p.xs.push(op[6]); p.ys.push(op[7]); } else list.push({ op, mem, xs: [op[6]], ys: [op[7]], at: [xs, ys], H });
}
function objects(list, mem, l, bank, pal, limit, strips, pri, tag, mask = 0) {
  const p = list.at(-1), op = ['objects', bank, pal, l, l + 1, limit, strips, pri, tag, mask];
  if (p?.mem === mem && p.op[0] === 'objects' && p.op[4] === l && op.every((v, i) => i === 3 || i === 4 || v === p.op[i])) p.op[4]++; else list.push({ op, mem });
}
function box(list, l, x, w, color) {
  const p = list.at(-1);
  if (p?.op[0] === 'rect' && p.op[2] + p.op[4] === l && p.op[1] === x && p.op[3] === w && p.op[5] === color) p.op[4]++; else list.push({ op: ['rect', x, l, w, 1, color, 1] });
}
function settle(list) {
  for (const p of list) if (p.xs) {
    const T = p.mem.tables, y0 = p.op[4], [xs, ys] = p.at;
    if (p.xs.some(v => v !== p.xs[0])) { p.xs.forEach((v, i) => (T[xs][y0 + i] = v)); p.op[6] = 0; p.op[15] = xs + 1; p.mem.used.add(xs); }
    const off = p.ys.map((y, i) => (((y - p.ys[0] - i) % p.H) + p.H) % p.H).map(v => (v > p.H / 2 ? v - p.H : v));
    if (off.some(Boolean)) { off.forEach((v, i) => (T[ys][y0 + i] = v)); p.op[16] = ys + 1; p.mem.used.add(ys); }
  }
  return list;
}
// Where a layer may show on this line, as up to two spans. Returns the mask number for the engine, 0 for everywhere, -1 for nowhere.
function mask(mem, l, at, spans, w) {
  spans = spans.map(([a, b]) => [Math.max(0, a), Math.min(w, b)]).filter(([a, b]) => b > a);
  if (!spans.length) return -1;
  if (spans.length === 1 && spans[0][0] === 0 && spans[0][1] === w) return 0;
  [...spans.flat(), 0, 0].slice(0, 4).forEach((v, i) => { mem.tables[at + i][l] = v; mem.used.add(at + i); });
  return at + 1;
}

/** Tiles 0-511 are the Master System's. 512-1279 are the older modes' background, 1280-5375 their sprites, a pattern and a color each. */
export class MasterSystem extends Tiled {
  constructor(o) { super(o, [16384, 64], { page: [32, 32], pages: 2, depth: 4, banks: 5376, palette: 48, sprites: 64, opaque: true }); }
  line(b) { const w = i => b[i] | (b[i + 1] << 8); return { r: b.subarray(0, 11), y: b[11], vscroll: b[12], mode: b[13], tall: b[14], kind: b[15], vx: b[16], l: b[17], names: w(18), sprites: w(20), patterns: w(22), tints: w(24), shapes: w(26) }; }
  key(l) { return [l.names, l.sprites, l.patterns, l.tints, l.shapes, l.mode, l.r[7] & 15, l.r[1] & 3, l.y - l.l].join(); }
  tile({ m: [v], o }, n) {
    if (n < 512) return v.subarray(n * 32, n * 32 + 32);
    const out = new Uint8Array(16);
    if (n >= 1280) { const p = (n - 1280) & 255, at = (o?.shapes ?? 0) + p * 8; out.set(v.subarray(at, at + 8)); out.fill(((n - 1280) >> 8) << 4, 8); return out; }
    const t = n - 512, c = t & 255;
    if ((o?.mode & 7) === 2) { out.set(v.subarray((o.patterns & 0x2000) + t * 8, (o.patterns & 0x2000) + t * 8 + 8)); out.set(v.subarray((o.tints & 0x2000) + t * 8, (o.tints & 0x2000) + t * 8 + 8), 8); }
    else { const at = o?.patterns ?? 0; out.set(v.subarray(at + c * 8, at + c * 8 + 8)); out.fill(v[(o?.tints ?? 0) + (c >> 3)], 8); }
    return out;
  }
  pixels(raw) {
    if (raw.length === 16) return Uint8Array.from({ length: 64 }, (_, i) => ((raw[i >> 3] >> (7 - (i & 7))) & 1 ? raw[8 + (i >> 3)] >> 4 : raw[8 + (i >> 3)] & 15));
    return Uint8Array.from({ length: 64 }, (_, i) => { const at = (i >> 3) * 4, x = 7 - (i & 7); return ((raw[at] >> x) & 1) | (((raw[at + 1] >> x) & 1) << 1) | (((raw[at + 2] >> x) & 1) << 2) | (((raw[at + 3] >> x) & 1) << 3); });
  }
  cell({ m: [v], o }, page, x, y) {
    if (!o) return [0, 0];
    if (page) return [512 + v[(o.names + y * 32 + x) & 0x3fff] + ((o.mode & 7) === 2 ? (y >> 3) * 256 : 0), 2];
    let at = o.names + y * 64 + x * 2; if (o.kind === 2 && !(o.r[2] & 1)) at &= ~0x400;
    const t = v[at & 0x3fff] | (v[(at + 1) & 0x3fff] << 8);
    return [t & 511, ((t >> 11) & 1) | (t & 0x200 ? 16 : 0) | (t & 0x400 ? 32 : 0) | (t & 0x1000 ? 64 : 0)];
  }
  palette({ mem: { m: [, c], o } }) { return Array.from({ length: 48 }, (_, i) => hue(c, i < 32 ? i : i === 32 ? 16 | (o ? o.r[7] & 15 : 0) : i - 16)); }
  objects({ m: [v], o }, tall) {
    const out = Array(64).fill(null); if (!o) return out;
    const dy = o.y - o.l;
    if (o.mode > 7) {
      const s = o.sprites, high = o.r[6] & 4 ? 256 : 0;
      for (let i = 0; i < 64; i++) { let y = v[s + i]; if (!o.tall && y === 208) break; if (y > 240) y -= 256; const x = v[s + 128 + i * 2] - (o.r[0] & 8 ? 8 : 0) - o.vx; y += 1 + dy; if (y > -8 * tall && y < this.size[1] && x > -8 && x < this.size[0]) out[i] = [x, y, (v[s + 129 + i * 2] & (tall === 2 ? 254 : 255)) | high, 1]; else if (y > -8 * tall && y < this.size[1]) out[i] = [-8 - o.vx, y, 0, 1]; }
      return out;
    }
    for (let i = 0; i < 32; i++) {
      const s = o.sprites + i * 4, a = v[s + 3]; let y = v[s]; if (y === 208) break; if (y > 224) y -= 256;
      const x = v[s + 1] - (a & 128 ? 32 : 0) - o.vx, n = 1280 + (a & 15) * 256 + (tall === 2 ? v[s + 2] & 252 : v[s + 2]); y += 1 + dy;
      if (y <= -8 * tall || y >= this.size[1]) continue;
      out[i * 2] = [x, y, n, 2]; if (tall === 2) out[i * 2 + 1] = [x + 8, y, n + 2, 2];
    }
    return out;
  }
  spare({ o }) { return o ? Array.from({ length: o.mode > 7 ? 896 : 768 }, (_, i) => (o.mode > 7 ? i : 1024 + i)) : []; }
  spareTiles({ o }) { return !o ? [] : o.mode > 7 ? Array.from({ length: 448 }, (_, i) => i) : Array.from({ length: (o.mode & 7) === 2 ? 768 : 256 }, (_, i) => 512 + i); }
  ops(segments) {
    const back = [], front = [], [w] = this.size;
    for (const { mem, lines } of segments) for (const o of lines) {
      const { r, y, l, vx } = o, c = mem.m[1], old = o.mode <= 7; mem.o = o;
      if (!(r[1] & 0x40)) { fill(back, y, hue(c, 16 | (r[7] & 15))); continue; }
      const blank = r[0] & 0x20 && o.kind !== 1 && !old, tall = r[1] & 2 ? 2 : 1;
      if (old) { band(front, 'tiles', y, [0, 0, 0, 0x1111], [vx, l], 512, mem); band(front, 'sprites', y, [0, 0, tall, tall * 4, 0], null, 0, mem); continue; }
      const roll = r[0] & 0x40 && l < 16 && o.kind !== 1 ? 0 : 256 - r[8], shift = roll & 7, clip = Math.max(0, (blank ? 8 : shift ? 8 - shift : 0) - vx), H = o.tall ? 256 : 224;
      if (clip) fill(back, y, hue(c, blank ? 16 | (r[7] & 15) : 0));
      band(front, 'tiles', y, [0, 0, clip, 0], [(roll + vx) & 255, (l + o.vscroll) % H], 512, mem);
      if (r[0] & 0x80) band(back.right ??= [], 'tiles', y, [0, 0, 192 - vx - shift, 0], [(roll + vx) & 255, l], 512, mem);
      band(back.sprites ??= [], 'sprites', y, [0, 0, tall, 8, blank ? Math.max(0, 8 - vx) : 0], null, 0, mem);
    }
    const f = front.filter(o => o.op[0] === 'sprites');
    return [...back, ...front.filter(o => o.op[0] === 'tiles'), ...(back.right ?? []), ...(back.sprites ?? []), ...f];
  }
}

/** Tiles 0-4095 are the background's. Sprites come in six shapes, and each shape sees the same patterns in its own order. */
const TALL = [2, 4, 8, 8];
export class PcEngine extends Tiled {
  constructor(o) { super(o, [65536, 1024, 512], { page: [32, 32], pages: 8, depth: 4, banks: 4096 * 7, palette: 512, sprites: 64, sized: true, tables: 6 }); }
  line(b) { const w = i => b.readInt16LE(i * 2); return { y: w(0), left: w(1), width: w(2), skip: w(3), x: w(4), by: w(5), row: w(6), cr: b.readUInt16LE(14), mwr: b.readUInt16LE(16) }; }
  key(l) { return l.width ? (this.kept = [l.mwr & 0x70, l.y - l.row, l.left - l.skip].join()) : this.kept ?? ''; }
  // Background and sprite patterns are laid out differently, so tiles are told apart by their pixels.
  pixels(raw) { return raw; }
  tile({ m: [v] }, n) {
    let bit;
    if (n < 4096) { const at = n * 32; bit = (p, y) => v[at + (p >> 1) * 16 + y * 2 + (p & 1)]; }
    else {
      // An 8 by 8 corner of a 16 by 16 pattern: four planes of sixteen 16-bit rows.
      const h = TALL[(n - 4096) >> 13], at = (n - 4096) & 4095, col = ((at / h) | 0) & 3, row = at % h, no = ((at / (h * 4)) | 0) * h + (col >> 1) + (row >> 1) * 2, base = no * 128 + (row & 1) * 16 + (col & 1 ? 0 : 1);
      bit = (p, y) => v[(base + p * 32 + y * 2) & 0xffff];
    }
    return Uint8Array.from({ length: 64 }, (_, i) => { const y = i >> 3, x = 7 - (i & 7); let c = 0; for (let p = 0; p < 4; p++) c |= ((bit(p, y) >> x) & 1) << p; return c; });
  }
  cell({ m: [v], wide = 1 }, page, x, y) { const at = ((((page / wide) | 0) * 32 + y) * wide * 32 + (page % wide) * 32 + x) * 2, t = v[at] | (v[at + 1] << 8); return [t & 4095, t >> 12]; }
  // Sprite tiles are numbered in the order the engine draws them: down each column of 8 by 8 pieces, then across.
  objects({ m: [, , s], dy = 0, dx = 0 }) {
    const [w, h] = this.size, u = i => s[i * 2] | (s[i * 2 + 1] << 8);
    return Array.from({ length: 64 }, (_, i) => {
      const y = (u(i * 4) & 1023) - 64 + dy, x = (u(i * 4 + 1) & 1023) - 32 + dx, a = u(i * 4 + 3), wide = (a >> 8) & 1, k = (a >> 12) & 3, tall = TALL[k];
      if (y + tall * 8 <= 0 || y >= h) return null;
      const no = ((u(i * 4 + 2) >> 1) & 1023) & ~[0, 2, 6, 6][k] & ~wide;
      const at = (no - (no % tall)) * 4 + (no % tall) * tall * 2;
      return [x, y, 4096 * (1 + Math.min(k, 2) * 2 + wide) + at, (a & 15) | (a & 0x800 ? 16 : 0) | (a & 0x8000 ? 32 : 0) | (a & 0x80 ? 64 : 0), (wide ? 4 : 2) | (tall << 4)];
    });
  }
  spare({ wide = 1, high = 1 }) { return Array.from({ length: wide * high * 1024 }, (_, i) => i); }
  spareTiles() { return Array.from({ length: 2048 }, (_, i) => i); }
  ops(segments) {
    const back = [], boxes = [], low = [], bg = [], high = [], [w] = this.size;
    for (const { mem, lines } of segments) for (const o of lines) {
      const { y: l, cr } = o, c = mem.m[1], on = cr & 0x80, spr = cr & 0x40, inner = hue(c, on || !spr ? 0 : 256), end = o.left + o.width;
      if (!o.width) { fill(back, l, hue(c, 256)); continue; }
      const m = mask(mem, l, 2, [[o.left, end]], w);
      if (m) { fill(back, l, hue(c, 256)); box(boxes, l, o.left, o.width, rgb(inner)); } else fill(back, l, inner);
      mem.wide = [1, 2, 4, 4][(o.mwr >> 4) & 3]; mem.high = 1 + ((o.mwr >> 6) & 1); mem.dy = l - o.row; mem.dx = o.left - o.skip;
      if (spr) { objects(low, mem, l, 0, 256, 16, 32, 0, 4, m); objects(high, mem, l, 0, 256, 16, 32, 1, 4, m); }
      if (on) plane(bg, mem, l, { per: 16, x: o.x + o.skip - o.left, y: o.by, cols: mem.wide, rows: mem.high, mask: m, xs: 0, ys: 1 });
    }
    return [...back, ...boxes, ...low, ...settle(bg), ...high];
  }
}

/** Two maps, 64 small sprites, and a window. Colors 0-63 are the sprites', 64-127 the first map's, 128-191 the second's. */
export class NeoGeoPocket extends Tiled {
  constructor(o) { super(o, [4096, 388, 8192, 256, 64], { page: [32, 32], pages: 2, depth: 2, banks: 512, palette: 194, sprites: 64, sized: true, tables: 8 }); }
  line(b) { const [y, wx, ww, wy, wh, x1, y1, x2, y2, sx, sy, swap, mono] = b; return { y, wx, ww, wy, wh, x1, y1, x2, y2, sx, sy, swap, mono }; }
  tile({ m }, n) { return m[2].subarray(n * 16, n * 16 + 16); }
  pixels(raw) { return Uint8Array.from({ length: 64 }, (_, i) => { const y = i >> 3, x = i & 7; return (raw[y * 2 + (x < 4 ? 1 : 0)] >> (6 - (x & 3) * 2)) & 3; }); }
  cell({ m: [v], mono }, page, x, y) { const at = page * 2048 + (y * 32 + x) * 2, t = v[at] | (v[at + 1] << 8); return [t & 511, (mono ? (t >> 13) & 1 : (t >> 9) & 15) | (t & 0x8000 ? 16 : 0) | (t & 0x4000 ? 32 : 0)]; }
  objects({ m, sx = 0, sy = 0, mono }) {
    const out = []; let px = 0, py = 0;
    for (let i = 0; i < 64; i++) {
      const s = m[3], t = s[i * 4] | (s[i * 4 + 1] << 8); let x = s[i * 4 + 2], y = s[i * 4 + 3]; if (t & 0x400) x += px; if (t & 0x200) y += py; px = x; py = y;
      const pri = (t >> 11) & 3; if (!pri) continue;
      x = (x + sx) & 255; y = (y + sy) & 255; if (x > 248) x -= 256; if (y > 248) y -= 256;
      if (x < this.size[0] && y < this.size[1]) out.push([x, y, t & 511, (mono ? (t >> 13) & 1 : m[4][i] & 15) | (t & 0x8000 ? 16 : 0) | (t & 0x4000 ? 32 : 0) | (pri << 6), 0x11]);
    }
    // The most important sprite wins, then the earlier one.
    out.sort((a, b) => (b[3] >> 6) - (a[3] >> 6));
    while (out.length < 64) out.push(null);
    return out;
  }
  ops(segments) {
    const back = [], boxes = [], slots = [[], [], [], [], []], [w] = this.size;
    for (const { mem, lines } of segments) for (const o of lines) {
      const l = o.y, c = mem.m[1], m = l >= o.wy && l < o.wy + o.wh ? mask(mem, l, 4, [[o.wx, o.wx + o.ww]], w) : -1;
      mem.sx = o.sx; mem.sy = o.sy; mem.mono = o.mono;
      fill(back, l, hue(c, m ? 192 : 193)); if (m < 0) continue;
      if (m) box(boxes, l, o.wx, Math.min(w, o.wx + o.ww) - o.wx, rgb(hue(c, 193)));
      const one = { pal: 64, per: 4, x: o.x1, y: o.y1 + l, first: 0, mask: m, xs: 0, ys: 1 }, two = { pal: 128, per: 4, x: o.x2, y: o.y2 + l, first: 1, mask: m, xs: 2, ys: 3 };
      objects(slots[0], mem, l, 0, 0, 64, 64, 1, 4, m); plane(slots[1], mem, l, o.swap ? one : two); objects(slots[2], mem, l, 0, 0, 64, 64, 2, 4, m); plane(slots[3], mem, l, o.swap ? two : one); objects(slots[4], mem, l, 0, 0, 64, 64, 3, 4, m);
    }
    return [...back, ...boxes, ...slots.flatMap(settle)];
  }
}

/** Page 0 is the back map, page 1 the front one. Tiles from 1024 up are the same patterns with a solid color 0, sent as color 4. */
export class WonderSwan extends Tiled {
  constructor(o) { super(o, [65536, 514, 512], { page: [32, 32], pages: 2, depth: 4, banks: 2048, palette: 256, sprites: 128, sized: true, tables: 16 }); }
  line(b) { const [y, mode, on, maps, x1, y1, x2, y2] = b; return { y, mode, on, maps, x1, y1, x2, y2, fg: b.subarray(8, 12), spr: b.subarray(12, 16), count: b[16] }; }
  key(l) { return [l.mode, l.maps].join(); }
  depth(n) { return this.deep ? 4 : n < 1024 ? 2 : 3; }
  // The same bytes are a different picture in each mode, so tiles are told apart by their pixels.
  pixels(raw) { return raw; }
  tile({ m: [v], mode = 0 }, n) {
    const deep = mode >= 6, at = (n & 1023) * (deep ? 32 : 16) + (deep ? 0x4000 : 0x2000), raw = v.subarray(at, at + (deep ? 32 : 16));
    if (deep) return Uint8Array.from({ length: 64 }, (_, i) => { const y = i >> 3, x = i & 7; if (mode === 7) return x & 1 ? raw[y * 4 + (x >> 1)] & 15 : raw[y * 4 + (x >> 1)] >> 4; let c = 0; for (let p = 0; p < 4; p++) c |= ((raw[y * 4 + p] >> (7 - x)) & 1) << p; return c; });
    return Uint8Array.from({ length: 64 }, (_, i) => { const y = i >> 3, x = 7 - (i & 7), c = ((raw[y * 2] >> x) & 1) | (((raw[y * 2 + 1] >> x) & 1) << 1); return !c && n >= 1024 ? 4 : c; });
  }
  solid(mode, pal) { return !(mode & 2) && !(pal & 4) ? 1024 : 0; }
  cell({ m: [v], maps = 0, mode = 0 }, page, x, y) {
    const at = (((maps >> (page * 4)) & 15) << 11) + (y * 32 + x) * 2, t = v[at] | (v[at + 1] << 8), pal = (t >> 9) & 15;
    return [((t & 511) | (mode && t & 0x2000 ? 512 : 0)) + this.solid(mode, pal), pal | (t & 0x4000 ? 16 : 0) | (t & 0x8000 ? 32 : 0)];
  }
  palette({ mem: { m: [, c], mode = 0 } }) { return Array.from({ length: 256 }, (_, i) => hue(c, !(mode & 2) && (i & 15) === 4 ? i & ~15 : i)); }
  objects({ m: [, , s], count = 0, mode = 0 }) {
    const out = [];
    for (let i = 0; i < count; i++) {
      const a = s[i * 4 + 1], pal = 8 + ((a >> 1) & 7); let y = s[i * 4 + 2], x = s[i * 4 + 3]; if (y > 150) y = (y << 24) >> 24; if (x >= 249) x -= 256;
      if (x < 224 && y < 144) out.push([x, y, (s[i * 4] | ((a & 1) << 8)) + this.solid(mode, pal), pal | (a & 64 ? 16 : 0) | (a & 128 ? 32 : 0) | (a & 32 ? 64 : 0) | (a & 16 ? 128 : 0), 0x11]);
    }
    out.sort((a, b) => ((b[3] >> 6) & 1) - ((a[3] >> 6) & 1)); while (out.length < 128) out.push(null);
    return out;
  }
  spareTiles({ mode = 0 }) { return Array.from({ length: mode ? 1024 : 512 }, (_, i) => i + (mode & 2 ? 0 : 1024)); }
  ops(segments) {
    const back = [], slots = Array.from({ length: 6 }, () => []), [w] = this.size;
    const inside = ([x0, y0, x1, y1], l) => (l >= y0 && l <= y1 && x0 <= x1 ? [[x0, x1 + 1]] : []), outside = ([x0, y0, x1, y1], l) => { if (x0 > x1) [x0, x1] = [x1, x0]; if (y0 > y1) [y0, y1] = [y1, y0]; return l >= y0 && l <= y1 ? [[0, x0], [x1 + 1, w]] : [[0, w]]; };
    for (const { mem, lines } of segments) for (const o of lines) {
      const { y: l, on } = o; mem.mode = o.mode; mem.maps = o.maps; mem.count = o.count; this.deep = o.mode >= 6;
      fill(back, l, hue(mem.m[1], 256));
      if (on & 1) plane(slots[0], mem, l, { per: 16, x: o.x1, y: o.y1 + l, first: 0, xs: 0, ys: 1 });
      const fg = on & 0x20 ? mask(mem, l, 4, (on & 0x10 ? outside : inside)(o.fg, l), w) : 0;
      if (on & 2 && fg >= 0) plane(slots[3], mem, l, { per: 16, x: o.x2, y: o.y2 + l, first: 1, mask: fg, xs: 2, ys: 3 });
      if (on & 4) [0, 1].forEach(out => { const m = on & 8 ? mask(mem, l, 8 + out * 4, (out ? outside : inside)(o.spr, l), w) : 0; if (m >= 0) [0, 1].forEach(front => objects(slots[front * 3 + 1 + out], mem, l, 0, 0, 32, 32, front | (out << 1), 4, m)); });
    }
    return [...back, ...slots.flatMap(settle)];
  }
}
