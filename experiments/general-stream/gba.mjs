// SPDX-License-Identifier: GPL-2.0-or-later
// Game Boy Advance in general engine terms. Runs on the server only.
import { Resampler, Stream } from './pack.mjs';
import { Translator, Voices, fill } from './translator.mjs';
// Tables: scroll for four layers, then two turned layers, the strength of a fade, and windows for the layers, sprites and effects.
const WARP = 8, LEVEL = 16, EVA = 17, EVB = 18, WINDOW = 19, SLOTS = 12, TABLES = WINDOW + SLOTS * 4;
// Tile numbers: 1024 for each layer, 256 for each turned layer, then small and large color sprites.
const SPUN = 4096, SMALL = 4608, LARGE = 5632, BANKS = 6656;
const SIZES = [[[1, 1], [2, 2], [4, 4], [8, 8]], [[2, 1], [4, 1], [4, 2], [8, 4]], [[1, 2], [1, 4], [2, 4], [4, 8]]];
// The two noise patterns, as on the Game Boy. The short one is simply a waveform.
let r = 0x7f;
const SHORT = Array.from({ length: 127 }, () => { const v = ~r & 1; r = (r >> 1) | (((r ^ (r >> 1)) & 1) << 6); return v; });
const duty = n => [1, 0x81, 0x87, 0x7e][n].toString(2).padStart(8, '0').split('').map(Number);
export const setup = () => ({
  size: [240, 160], page: [32, 32], pages: 48, block: 1, depth: 4, banks: BANKS, palette: 512, sprites: 128, sized: true, matrices: 32, rank: true, second: true, tables: TABLES,
  surfaces: [[240, 160], [240, 160], [160, 128], [160, 128]],
  colors: Array.from({ length: 32768 }, (_, i) => i),
  sound: {
    clock: 2097152, rate: 48000, tick: 32, stereo: true, waves: [duty(0), duty(1), duty(2), duty(3), SHORT, [0]],
    voices: [{ bus: 0 }, { bus: 0 }, { bus: 0, wave: 5 }, { bus: 0, noise: true, bit: 13 }, { bus: 0, wave: 4 }],
    buses: [Array.from({ length: 8192 }, (_, i) => i)], filters: [130 / 48000, 0], gain: 24,
  },
  stream: { sides: 1, gain: 1, wait: 480 },
});
const s16 = v => (v << 16) >> 16;

export class GbaTranslator extends Translator {
  vram = new Uint8Array(0x18000); pal = new Uint8Array(1024); oam = new Uint8Array(1024);
  constructor(o) { super({ ...o, setup: setup(o) }); this.voices = new Voices([[0, 0, 0], [0, 0, 0], [0, 0, 5], [0, 0, 13], [0, 0, 4]], 32); this.stream = new Stream(o.encode); }
  frame(ev, sound, want) {
    const segments = [], drawn = new Set();
    let dirty = true;
    const open = () => segments.push({ mem: { v: this.vram.slice(), c: new Uint16Array(this.pal.slice().buffer), o: new Uint16Array(this.oam.slice().buffer), tables: Array.from({ length: TABLES }, () => new Int32Array(160)), used: new Set(), layers: [] }, lines: [] });
    for (const [k, b] of ev) {
      if (k === 'M') { [this.vram, this.pal, this.oam][b[0]].set(b.subarray(5), (b[1] << 16) | b[2] | (b[3] << 8)); dirty = true; continue; }
      if (dirty) open();
      dirty = false; drawn.add(b[0]);
      segments.at(-1).lines.push(decode(b));
    }
    if (!segments.length) open();
    segments[0].blank = Array.from({ length: 160 }, (_, l) => l).filter(l => !drawn.has(l)).map(l => [l, want[l * 240]]);
    const extras = [], heard = this.hear(sound ?? { ev: [], A: [], B: [], total: 0 }, extras);
    return super.frame(segments, want, heard, extras);
  }
  waves = new Map(); resample = new Resampler(32768, 48000, 130); dac = [0, 0]; route = 0;
  hear({ ev, A, B, total, step = 512 }, extras) {
    // A game can choose a finer sound rate, so times are turned into clocks here.
    const clocks = step / 8;
    if (step !== this.step) { this.step = step; this.resample.per = 16777216 / step / 48000; }
    const mixed = new Float32Array(total), v = this.voices;
    let a = 0, b = 0, e = 0;
    // The mixed stream: two channels of 8-bit samples, each at half or full strength, sent as one side.
    for (let t = 0; t < total; t++) {
      while (e < ev.length && ev[e].t <= t) { if (ev[e].k === 'S') this.route = ev[e].v[16]; e++; }
      while (a < A.length && A[a][0] <= t) this.dac[0] = A[a++][1];
      while (b < B.length && B[b][0] <= t) this.dac[1] = B[b++][1];
      const q = this.route, x = (this.dac[0] * 4) >> (q & 16 ? 0 : 1), y = (this.dac[1] * 4) >> (q & 32 ? 0 : 1);
      mixed[t] = 24 * (x * ((q & 1) + ((q >> 1) & 1)) + y * (((q >> 2) & 1) + ((q >> 3) & 1)));
    }
    extras.push(...this.stream.take(this.resample.run(mixed)));
    for (const x of ev) {
      if (x.k === 'W') { this.ram = x.wave; continue; }
      const [f1, v1, d1, f2, v2, d2, f3, v3, , ratio, v4, f4, pan, l, r, shift] = x.v, at = x.t * clocks, one = (n, s, k) => Math.round((n * s * ((pan >> k) & 1) * 4) / (1 << (shift - 2))), side = (n, k) => one(n, l, k) + 1024 * one(n, r, k + 4);
      v.set(at, 0, [2 * (2048 - f1), side(v1, 0), d1]); v.set(at, 1, [2 * (2048 - f2), side(v2, 1), d2]);
      const slow = (ratio ? 8 * ratio : 4) << (f4 & 15), short = f4 >> 8;
      v.set(at, 3, [slow, short ? 0 : side(v4, 3), 13]); v.set(at, 4, [slow, short ? side(v4, 3) : 0, 4]);
      if (this.ram) {
        const wave = turned(Array.from({ length: 32 }, (_, i) => (this.ram[i >> 1] >> (i & 1 ? 0 : 4)) & 15)), loud = [0, 4, 2, 1, 3][v3] ?? 0, key = wave.join();
        if (loud && !this.waves.has(key)) { const n = 6 + this.waves.size; this.waves.set(key, n); extras.push({ k: 'wave', at: n, data: wave }); }
        v.set(at, 2, [2048 - f3, side(loud / 4, 2), loud ? this.waves.get(key) : 5]);
      }
    }
    return v.take(total * clocks);
  }
  lit() { const up = v => (v << 3) | (v >> 2); return c => (up(c & 31) << 16) | (up((c >> 5) & 31) << 8) | up((c >> 10) & 31); }

  depth(n) { return n >= LARGE || (n >= SPUN && n < SMALL) ? 8 : n >= SMALL ? 4 : this.layers?.[n >> 10]?.deep ? 8 : 4; }
  tile({ v }, n) {
    const many = this.depth(n) * 8, L = this.layers;
    const at = n >= LARGE ? 0x10000 + (((n - LARGE) & 511) * 2 + ((n - LARGE) >> 9)) * 32 : n >= SMALL ? 0x10000 + (n - SMALL) * 32 : n >= SPUN ? (L?.[2 + ((n - SPUN) >> 8)]?.tiles ?? 0) + (n & 255) * 64 : (L?.[n >> 10]?.tiles ?? 0) + (n & 1023) * many;
    // A layer cannot read the sprite half of memory.
    const end = n >= SMALL ? 0x18000 : 0x10000;
    if (at + many <= end) return v.subarray(at, at + many);
    const out = new Uint8Array(many); if (at < end) out.set(v.subarray(at, end)); return out;
  }
  pixels(raw) { return raw.length === 64 ? raw : Uint8Array.from({ length: 64 }, (_, i) => (raw[i >> 1] >> (i & 1 ? 4 : 0)) & 15); }
  cell({ v, layers }, page, x, y) {
    if (page >= 16) {
      const L = layers[2 + ((page - 16) >> 4)], p = (page - 16) & 15;
      return L?.spun ? [v[(L.map + (((p >> 2) * 32 + y) * L.size) / 8 + (p & 3) * 32 + x) & 0xffff], 0] : [0, 0];
    }
    const L = layers[page >> 2]; if (!L || L.spun) return [0, 0];
    const at = (L.map + (page & 3) * 2048 + (y * 32 + x) * 2) & 0xffff, t = v[at] | (v[at + 1] << 8);
    return [t & 1023, (L.deep ? 0 : t >> 12) | ((t >> 10) & 1 ? 16 : 0) | ((t >> 11) & 1 ? 32 : 0)];
  }
  palette({ mem }) { return [...mem.c].map(c => c & 0x7fff); }
  parts([, , tile, , size]) { const w = size & 15, h = (size >> 4) & 15, row = size >> 8, out = []; for (let r = 0; r < h; r++) for (let c = 0; c < w; c++) out.push(tile + c + r * row); return out; }
  objects({ o, flat, bitmap }) {
    return Array.from({ length: 128 }, (_, i) => {
      const [a, b, c] = o.subarray(i * 4), turned = (a >> 8) & 1, mode = (a >> 10) & 3, shape = a >> 14, deep = (a >> 13) & 1, name = c & 1023;
      if ((!turned && a & 512) || mode > 1 || shape > 2 || (bitmap && name < 512)) return null;
      const [w, h] = SIZES[shape][b >> 14], big = turned && a & 512 ? 2 : 1, x = ((b & 511) << 23) >> 23;
      let y = a & 255; if (y + h * 8 * big > 256) y -= 256;
      if (x <= -w * 8 * big || y >= 160) return null;
      const row = flat ? w : deep ? 16 : 32, at = deep ? 1024 + (flat ? (name & 1) * 512 : 0) + (name >> 1) : name;
      return [x, y, at, (deep ? 0 : c >> 12) | (turned ? 0 : (b >> 8) & 48) | (((c >> 10) & 3) << 6) | (mode << 8), w | (h << 4) | (row << 8), (big - 1) | (turned ? (((b >> 9) & 31) + 1) * 2 : 0)];
    });
  }
  matrices({ o }) {
    const used = new Set(); for (let i = 0; i < 128; i++) if (o[i * 4] & 256) used.add((o[i * 4 + 1] >> 9) & 31);
    return Array.from({ length: 32 }, (_, i) => (used.has(i) ? [0, 1, 2, 3].map(k => s16(o[i * 16 + k * 4 + 3])) : null));
  }
  lines({ mem }) { return [...mem.used].sort((a, b) => a - b).map(i => [i, mem.tables[i]]); }
  painted({ mem }, ops) {
    return [...new Set(ops.filter(o => o.op[0] === 'sheet').map(o => o.op[1]))].map(at => {
      const s = this.setup.surfaces[at], want = new Uint16Array(s[0] * s[1]), { v, deep, base } = mem.paper;
      for (let i = 0; i < want.length; i++) want[i] = deep ? v[base + i * 2] | ((v[base + i * 2 + 1] & 127) << 8) : v[base + i];
      return [at, want];
    });
  }
  spare(mem) { return mem.layers.flatMap((L, n) => (L && !L.spun ? Array.from({ length: L.cols * L.rows * 1024 }, (_, i) => n * 4096 + i) : [])); }
  spareTiles(mem) { return mem.layers.flatMap((L, n) => (L && !L.spun ? Array.from({ length: L.deep ? 256 : 512 }, (_, i) => n * 1024 + i) : [])).concat(Array.from({ length: 1024 }, (_, i) => SMALL + i)); }

  ops(segments) {
    const back = [], slots = Array.from({ length: 20 }, () => []), effects = [], light = [];
    const add = (list, l, mem, a, ...op) => { const p = list.at(-1); if (p?.mem === mem && p.op[0] === op[0] && p.op[a + 1] === l && op.every((v, i) => i === a || i === a + 1 || p.op[i] === v)) p.op[a + 1]++; else list.push({ op, mem }); };
    for (const { mem, lines, blank = [] } of segments) {
      const T = mem.tables, { used } = mem, mask = (slot, cuts, l) => { const t = WINDOW + slot * 4; for (let i = 0; i < 4; i++) { T[t + i][l] = cuts[i] ?? 0; used.add(t + i); } return t + 1; };
      const at = l => light.at(-1)?.op[2] === l ? light.at(-1).op[2]++ : light.push({ op: ['light', l, l + 1, 15], mem });
      for (const [l, c] of blank) { fill(back, l, c); at(l); }
      for (const r of lines) {
        const { l, mode } = r;
        at(l);
        if (r.blank) { fill(back, l, 0x7fff); continue; }
        fill(back, l, mem.c[0] & 0x7fff);
        mem.flat = r.flat; mem.bitmap = mode > 2; this.layers = mem.layers;
        const seen = n => { if (!r.windows) return [0]; const c = spans(r, n); return !c.length ? [] : c.length === 1 && c[0][0] === 0 && c[0][1] === 240 ? [0] : c.length < 3 ? [mask(n, c.flat(), l)] : [mask(n, c.slice(0, 2).flat(), l), mask(n + 6, c.slice(2).flat(), l)]; };
        for (let n = 0; n < 4; n++) {
          if (!((r.on >> n) & 1)) continue;
          const g = r.bg[n], slot = slots[(3 - g.pri) * 5 + 3 - n], mosaic = g.mosaic && r.mosaic > 1 ? r.mosaic : 0;
          if (mode === 0 || (mode === 1 && n < 2)) {
            mem.layers[n] = { deep: g.deep, tiles: g.tiles, map: g.map, cols: g.size & 1 ? 2 : 1, rows: g.size & 2 ? 2 : 1 };
            for (const m of seen(n)) this.layer(slot, mem, l, n, g, m, mosaic);
          } else if ((mode === 1 && n === 2) || (mode === 2 && n > 1)) {
            const size = 128 << g.size, w = r.warp[n - 2];
            mem.layers[n] = { deep: 1, spun: true, tiles: g.tiles, map: g.map, size };
            for (const m of seen(n)) this.turned(slot, mem, l, n - 2, w, ['turn', SPUN + (n - 2) * 256, l, l + 1, 0, 0, 0, 0, 0, 0, 16 + (n - 2) * 16, n, g.wrap ? 0 : 1, m, 0, mosaic, size]);
          } else if (mode > 2 && mode < 6 && n === 2) {
            const page = mode === 3 ? 0 : r.page; mem.paper = { v: mem.v, deep: mode !== 4, base: page * 0xa000 };
            for (const m of seen(2)) this.turned(slot, mem, l, 0, r.warp[0], ['sheet', (mode === 5 ? 2 : 0) + page, mode === 4 ? 0 : -1, l, l + 1, 0, 0, 0, 0, 0, 0, 0, mode === 4 ? 0 : -1, 2, m, 0]);
          }
        }
        if (r.on & 16) for (const m of seen(4)) for (let p = 0; p < 4; p++) add(slots[(3 - p) * 5 + 4], l, mem, 3, 'objects', SMALL, 256, l, l + 1, 0, 0, p, 4, m);
        const glass = r.on & 16 && (mem.glass ??= mem.o.some((a, i) => !(i & 3) && ((a >> 10) & 3) === 1 && (a & 0x300) !== 0x200)), second = (r.second & 63) | (r.second & 16 ? 128 : 0);
        const table = (t, v) => { T[t][l] = v; used.add(t); return -t - 1; };
        if (glass) add(effects, l, mem, 1, 'blend', l, l + 1, 128, second, table(EVA, r.eva), table(EVB, r.evb), 0);
        if (r.effect && r.first) for (const m of seen(5)) {
          if (r.effect === 1) add(effects, l, mem, 1, 'blend', l, l + 1, r.first, second, table(EVA, r.eva), table(EVB, r.evb), m);
          else if (r.evy) add(effects, l, mem, 1, 'fade', l, l + 1, r.effect === 2 ? 1 : 0, table(LEVEL, r.evy), r.first, m);
        }
      }
      for (const s of slots) for (const p of s) if (p.mem === mem) finish(p, mem);
    }
    const covering = effects.some(e => e.op[0] === 'blend');
    // The four sprite passes share one look at the sprites, so drop those for priorities nobody uses.
    const ranks = new Set(); for (const { mem } of segments) for (let i = 0; i < 128; i++) ranks.add((mem.o[i * 4 + 2] >> 10) & 3);
    const drawn = slots.flat().filter(o => o.op[0] !== 'objects' || ranks.has(o.op[7]));
    return [...(covering ? [{ op: ['target', 2] }] : []), ...back, ...drawn, ...effects, ...light];
  }
  layer(list, mem, l, n, g, m, mosaic) {
    const L = mem.layers[n], x = g.x & (L.cols * 256 - 1), y = (g.y + l) & (L.rows * 256 - 1), p = list.findLast(q => q.op[13] === m);
    if (p?.mem === mem && p.op[0] === 'plane' && p.op[5] === l && p.op[1] === n * 1024 && p.op[3] === (L.deep ? 0 : 16) && p.op[14] === mosaic && p.op[9] === L.cols && p.op[10] === L.rows) { p.op[5]++; p.xs.push(x); p.ys.push(y); return; }
    list.push({ op: ['plane', n * 1024, 0, L.deep ? 0 : 16, l, l + 1, x, y, n * 4, L.cols, L.rows, 0, n, m, mosaic, 0, 0], mem, n, H: L.rows * 256, xs: [x], ys: [y] });
  }
  turned(list, mem, l, n, w, op) {
    const p = list.at(-1), a = op[0] === 'turn' ? 2 : 3;
    if (p?.mem === mem && p.op[a + 1] === l && op.every((v, i) => i === a || i === a + 1 || p.op[i] === v)) { p.op[a + 1]++; p.warp.push(w); return; }
    list.push({ op, mem, n, warp: [w] });
  }
}
// One band when a scroll or a turn is steady, a table when it changes from line to line.
function finish(p, mem) {
  const T = mem.tables;
  if (p.op[0] === 'plane') {
    const t = p.n * 2, y0 = p.op[4];
    if (p.xs.some(x => x !== p.xs[0])) { p.xs.forEach((x, i) => (T[t][y0 + i] = x)); p.op[6] = 0; p.op[15] = t + 1; mem.used.add(t); }
    const off = p.ys.map((y, i) => (((y - p.ys[0] - i) % p.H) + p.H) % p.H).map(v => (v > p.H / 2 ? v - p.H : v));
    if (off.some(Boolean)) { off.forEach((v, i) => (T[t + 1][y0 + i] = v)); p.op[16] = t + 2; mem.used.add(t + 1); }
  } else if (p.op[0] === 'sheet' && p.warp.every(([x, y, a, c], i) => { const [X, Y, A, C] = p.warp[0], [x1, y1] = p.warp[1] ?? p.warp[0]; return a === A && c === C && x === X + (x1 - X) * i && y === Y + (y1 - Y) * i; })) {
    const [x, y, a, c] = p.warp[0], [x1, y1] = p.warp[1] ?? p.warp[0]; [p.op[5], p.op[6], p.op[7], p.op[8], p.op[9], p.op[10]] = [x, y, a, c, x1 - x, y1 - y];
  } else if (p.op[0] === 'turn' || p.op[0] === 'sheet') {
    const y0 = p.op[p.op[0] === 'turn' ? 2 : 3], t = WARP + p.n * 4;
    p.warp.forEach((w, i) => w.forEach((v, k) => (T[t + k][y0 + i] = v))); p.op[p.op[0] === 'turn' ? 14 : 15] = t + 1; for (let k = 0; k < 4; k++) mem.used.add(t + k);
  }
}
// The hardware turns a waveform as it plays, so start each one from the same place.
function turned(w) { let best = null; for (let i = 0; i < w.length; i++) { const x = [...w.slice(i), ...w.slice(0, i)]; if (!best || x.join() < best.join()) best = x; } return best; }
// Where layer n (or 4 for sprites, 5 for effects) shows on this line, as a list of spans.
function spans(r, n) {
  const out = [], ok = x => { const w = r.win.find(q => q.on && (q.a <= q.b ? x >= q.a && x < q.b : x >= q.a || x < q.b)); return ((w ? w.shows : r.outside) >> n) & 1; };
  const cuts = [0, ...r.win.filter(q => q.on).flatMap(q => [q.a, q.b]).filter(x => x > 0 && x < 240), 240].sort((a, b) => a - b);
  for (let i = 0; i + 1 < cuts.length; i++) if (cuts[i] < cuts[i + 1] && ok(cuts[i])) { if (out.at(-1)?.[1] === cuts[i]) out.at(-1)[1] = cuts[i + 1]; else out.push([cuts[i], cuts[i + 1]]); }
  return out;
}
function decode(b) {
  const io = a => b[4 + a] | (b[5 + a] << 8), s32 = i => b[92 + i * 4] | (b[93 + i * 4] << 8) | (b[94 + i * 4] << 16) | (b[95 + i * 4] << 24), dc = io(0), fxy = i => s16(b[108 + i * 2] | (b[109 + i * 2] << 8)), on = b[3];
  return {
    l: b[0], blank: b[1], mode: dc & 7, page: (dc >> 4) & 1, flat: (dc >> 6) & 1, on: (b[2] & 15) | (dc & 4096 ? 16 : 0), windows: dc >> 13,
    bg: [0, 1, 2, 3].map(n => { const c = io(8 + n * 2); return { pri: c & 3, tiles: ((c >> 2) & 3) * 0x4000, mosaic: (c >> 6) & 1, deep: (c >> 7) & 1, map: ((c >> 8) & 31) * 0x800, wrap: (c >> 13) & 1, size: c >> 14, x: io(16 + n * 4) & 511, y: io(18 + n * 4) & 511 }; }),
    warp: [[s32(0), s32(1), fxy(0), fxy(1)], [s32(2), s32(3), fxy(2), fxy(3)]],
    win: [0, 1].map(n => ({ on: (dc >> (13 + n)) & 1 && (on >> n) & 1, a: io(0x40 + n * 2) >> 8, b: Math.min(240, io(0x40 + n * 2) & 255), shows: (io(0x48) >> (n * 8)) & 63 })), outside: io(0x4a) & 63,
    mosaic: (io(0x4c) & 15) + 1, first: io(0x50) & 63, effect: (io(0x50) >> 6) & 3, second: (io(0x50) >> 8) & 63,
    eva: Math.min(16, io(0x52) & 31), evb: Math.min(16, (io(0x52) >> 8) & 31), evy: Math.min(16, io(0x54) & 31),
  };
}
