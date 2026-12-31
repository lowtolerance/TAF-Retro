// SPDX-License-Identifier: GPL-2.0-or-later
// Super Nintendo in general engine terms. Runs on the server only.
import { Follower, Library, Notes } from './pack.mjs';
import { Translator, fill } from './translator.mjs';
// Tables: scroll for four layers, then the turned layer, the fixed color, and windows for ten layers and two color switches. Last come scrolls for single columns, across and down.
const XS = 0, WARP = 8, FIXED = 12, WINDOW = 13, COLUMN = WINDOW + 12 * 4, SETS = 8, TABLES = COLUMN + SETS * 2;
export const setup = () => ({
  size: [256, 224], page: [32, 32], pages: 80, block: 1, depth: 4, banks: 4352 + 4 * 512, palette: 256, sprites: 128, sized: true, rows16: true, second: true, tint: 0xc0, tables: TABLES,
  colors: Array.from({ length: 32768 }, (_, i) => i),
  player: { rate: 32000, samples: 8, gain: 1 },
});
// Which layer goes where, back to front, as [layer, front tiles or sprite priority]. Layer 4 is sprites.
const ORDER = {
  0: [[3, 0], [2, 0], [4, 0], [3, 1], [2, 1], [4, 1], [1, 0], [0, 0], [4, 2], [1, 1], [0, 1], [4, 3]],
  1: [[2, 0], [4, 0], [2, 1], [4, 1], [1, 0], [0, 0], [4, 2], [1, 1], [0, 1], [4, 3]],
  8: [[2, 0], [4, 0], [4, 1], [1, 0], [0, 0], [4, 2], [1, 1], [0, 1], [4, 3], [2, 1]],
  2: [[1, 0], [4, 0], [0, 0], [4, 1], [1, 1], [4, 2], [0, 1], [4, 3]],
  7: [[4, 0], [0, 0], [4, 1], [4, 2], [4, 3]],
};
const DEPTH = [[2, 2, 2, 2], [4, 4, 2], [4, 4], [8, 4], [8, 2], [4, 2], [4], [8]];
const NOISE = [0, 2048, 1536, 1280, 1024, 768, 640, 512, 384, 320, 256, 192, 160, 128, 96, 80, 64, 48, 40, 32, 24, 20, 16, 12, 10, 8, 6, 5, 4, 3, 2, 1];
const SIZES = [[1, 2], [1, 4], [1, 8], [2, 4], [2, 8], [4, 8], [2, 4], [2, 4]];

export class SnesTranslator extends Translator {
  vram = new Uint8Array(65536); cg = new Uint8Array(512); oam = new Uint8Array(512); high = new Uint8Array(32);
  constructor(o) { super({ ...o, setup: setup(o) }); }
  frame(ev, sound, want) {
    const segments = [], drawn = new Set();
    let dirty = true;
    this.level = new Uint8Array(224).fill(15);
    const open = () => segments.push({ mem: { v: new Uint16Array(this.vram.slice().buffer), c: new Uint16Array(this.cg.slice().buffer), o: new Uint16Array(this.oam.slice().buffer), h: this.high.slice(), tables: Array.from({ length: TABLES }, () => new Int32Array(224)), maps: [], used: new Set() }, lines: [] });
    // Color 0 shows only behind everything, and each band of backdrop names its own color. So a sky that changes it down the screen needs no split.
    for (const [k, b] of ev) {
      if (k === 'M') { [this.vram, this.cg, this.oam, this.high][b[0]].set(b.subarray(4), b[1] | (b[2] << 8)); if (b[0] !== 1 || (b[1] | (b[2] << 8)) + b[3] > 2) dirty = true; continue; }
      const r = new Uint16Array(Uint8Array.from(b).buffer);
      if (r[0] > 223) continue;
      if (dirty) open();
      dirty = false; drawn.add(r[0]);
      segments.at(-1).lines.push({ ...decode(r), back: (this.cg[0] | (this.cg[1] << 8)) & 0x7fff });
      this.level[r[0]] = r[4];
    }
    if (!segments.length) open();
    segments[0].blank = Array.from({ length: 224 }, (_, l) => l).filter(l => !drawn.has(l));
    const extras = [];
    return super.frame(segments, want, null, extras, this.hear(sound, extras));
  }
  ram = new Uint8Array(65536); notes = new Notes(); library = new Library(); gains = new Array(8).fill(0);
  follow = Array.from({ length: 8 }, (_, v) => new Follower((t, f, x) => this.notes.send(t, v, f, x, f === 2)));
  hear(sound, extras) {
    const { ev, total } = sound ?? { ev: [], total: 0 }, { notes } = this, steps = Array.from({ length: 8 }, () => []);
    for (const e of ev) {
      if (e.k === 'M') this.ram.set(e.b.subarray(4), e.b[1] | (e.b[2] << 8));
      else if (e.k === 'G') steps[e.v].push([e.t, e.gain]);
      else if (e.k === 'V') {
        // The loudness has to be known when a note starts, so the sound is looked up right there.
        if (e.start) notes.send(e.t, e.v, 0, this.recording(e.dir, e.src), true);
        notes.send(e.t, e.v, 1, e.pitch); notes.send(e.t, e.v, 4, e.l); notes.send(e.t, e.v, 5, e.r); notes.send(e.t, e.v, 6, e.echo | (e.noise << 1));
      } else {
        const s = i => (e.b[i] << 24) >> 24, on = !e.b[8];
        extras.push({ k: 'room', delay: Math.max(1, (e.b[5] | (e.b[6] << 8)) >> 0), feedback: s(4), left: on ? s(2) : 0, right: on ? s(3) : 0, main: on ? [s(0), s(1)] : [0, 0], noise: NOISE[e.b[7]] ? Math.round(65536 / NOISE[e.b[7]]) : 0, taps: Array.from({ length: 8 }, (_, i) => s(10 + i)) });
      }
    }
    for (let v = 0; v < 8; v++) {
      const s = steps[v];
      let i = 0, g = this.gains[v];
      const curve = new Float32Array(total);
      for (let t = 0; t < total; t++) { while (i < s.length && s[i][0] <= t) g = s[i++][1]; curve[t] = g / 2048; }
      this.gains[v] = g;
      this.follow[v].frame(t => curve[t], total);
    }
    extras.push(...this.library.take());
    return notes.take(total);
  }
  recording(dir, src) {
    const { ram } = this, word = a => ram[a & 65535] | (ram[(a + 1) & 65535] << 8), from = word(dir + src * 4), loop = word(dir + src * 4 + 2);
    let n = 0, h;
    do { h = ram[(from + n) & 65535]; n += 9; } while (!(h & 1) && n < 65536);
    const data = Uint8Array.from({ length: n }, (_, i) => ram[(from + i) & 65535]), back = h & 2 ? ((loop - from) / 9) * 16 : -1;
    return this.library.id(Buffer.from(data).toString('latin1') + back, () => ({ data, loop: Number.isInteger(back) && back >= 0 && back < (n / 9) * 16 ? back : -1 }));
  }
  // The finished picture, for checking.
  lit() { const up = (v, l) => (((v << 3) | (v >> 2)) * l / 15) | 0; return (c, i) => { const l = this.level[i >> 8]; return (up(c & 31, l) << 16) | (up((c >> 5) & 31, l) << 8) | up((c >> 10) & 31, l); }; }

  // Tile numbers: 1024 for each layer, then 256 for the turned layer, then 512 for each of four sprite sheets.
  depth(n) { return n >= 4352 ? 4 : n >= 4096 ? 8 : this.layers?.[n >> 10]?.depth ?? 2; }
  tile({ v, sheets, layers }, n) {
    if (n >= 4096 && n < 4352) return Uint8Array.from({ length: 64 }, (_, i) => v[(n - 4096) * 64 + i] >> 8);
    const d = this.depth(n), at = n >= 4352 ? (sheets?.[(n - 4352) >> 9]?.[((n - 4352) >> 8) & 1] ?? 0) + (n & 255) * 16 : (layers?.[n >> 10]?.tiles ?? 0) + (n & 1023) * d * 4, out = new Uint16Array(d * 4);
    for (let i = 0; i < out.length; i++) out[i] = v[(at + i) & 0x7fff];
    return new Uint8Array(out.buffer);
  }
  pixels(raw, n) {
    if (raw.length === 64 && n >= 4096) return raw;
    const d = raw.length / 8;
    return Uint8Array.from({ length: 64 }, (_, i) => { const y = i >> 3, x = 7 - (i & 7); let p = 0; for (let k = 0; k < d; k += 2) p |= (((raw[k * 8 + y * 2] >> x) & 1) << k) | (((raw[k * 8 + y * 2 + 1] >> x) & 1) << (k + 1)); return p; });
  }
  cell({ v, layers }, page, x, y) {
    if (page >= 64) return [v[((((page - 64) >> 2) * 32 + y) * 128 + ((page & 3) * 32 + x)) & 0x7fff] & 255, 0];
    const L = layers?.[page >> 4]; if (!L) return [0, 0];
    let cx = ((page & 15) % L.cols) * 32 + x, cy = (((page & 15) / L.cols) | 0) * 32 + y, sx = 0, sy = 0;
    if (L.big) { sx = cx & 1; sy = cy & 1; cx >>= 1; cy >>= 1; }
    const t = v[(L.map + (cy & 31) * 32 + (cx & 31) + (cx & 32 && L.wide ? 1024 : 0) + (cy & 32 && L.high ? (L.wide ? 2048 : 1024) : 0)) & 0x7fff], fx = (t >> 14) & 1, fy = t >> 15;
    return [((t & 1023) + (L.big ? (sx ^ fx) + (sy ^ fy) * 16 : 0)) & 1023, ((t >> 10) & 7) | (fx << 4) | (fy << 5) | (t & 0x2000 ? 64 : 0)];
  }
  palette({ mem }) { return [...mem.c].map((c, i) => (i ? c & 0x7fff : 0)); }
  parts([, , tile, , size]) { const out = []; for (let r = 0; r < size >> 4; r++) for (let c = 0; c < (size & 15); c++) out.push((tile & ~255) | ((tile + (r << 4)) & 0xf0) | ((tile + c) & 15)); return out; }
  objects({ o, h, size, from }) {
    return Array.from({ length: 128 }, (_, k) => {
      const i = (k * 2 + from) & 255, a = o[i], t = o[i + 1], hi = h[i >> 3] >> (i & 7), n = SIZES[size][(hi >> 1) & 1], x = (a & 255) - (hi & 1 ? 256 : 0);
      let y = a >> 8; if (y + n * 8 > 256) y -= 256;
      return x > -n * 8 && y < 224 ? [x, y, t & 511, ((t >> 9) & 7) | (t & 0x4000 ? 16 : 0) | (t & 0x8000 ? 32 : 0) | (((t >> 12) & 3) << 6), n | (n << 4)] : null;
    });
  }
  lines({ mem }) { return [...mem.used].sort((a, b) => a - b).map(i => [i, mem.tables[i]]); }
  spare(mem) { return (mem.layers ?? []).flatMap((L, n) => (L ? Array.from({ length: L.cols * L.rows * 1024 }, (_, i) => n * 16384 + i) : [])); }
  spareTiles(mem) { return (mem.layers ?? []).flatMap((L, n) => (L ? Array.from({ length: 1024 }, (_, i) => n * 1024 + i) : [])).concat(mem.sheets?.length ? Array.from({ length: 512 }, (_, i) => 4352 + i) : []); }

  ops(segments) {
    const lists = { under: [], back: [], main: Array.from({ length: 12 }, () => []), sub: Array.from({ length: 12 }, () => []), shut: [], mix: [], light: [] };
    const add = (list, l, mem, ...op) => { const p = list.at(-1), a = op[0] === 'turn' ? 2 : 1; if (p?.mem === mem && p.op[0] === op[0] && p.op[a + 1] === l && op.slice(a + 2).every((v, i) => p.op[a + 2 + i] === v) && op.slice(1, a).every((v, i) => p.op[1 + i] === v)) p.op[a + 1]++; else list.push({ op: [...op], mem }); };
    for (const { mem, lines, blank = [] } of segments) {
      const T = mem.tables, used = mem.used, mask = (slot, spans, l) => { const t = WINDOW + slot * 4; for (let i = 0; i < 4; i++) { T[t + i][l] = spans[i]; used.add(t + i); } return t + 1; };
      for (const l of blank) { fill(lists.back, l, 0); add(lists.light, l, mem, 'light', l, l + 1, 0); }
      for (const r of lines) {
        const l = r.l, mode = r.mode === 1 && r.bg3 ? 8 : r.mode;
        add(lists.light, l, mem, 'light', l, l + 1, r.bright);
        if (r.off) { fill(lists.back, l, 0); continue; }
        fill(lists.back, l, r.back);
        const order = ORDER[mode] ?? (mode === 3 || mode === 4 || mode === 5 ? ORDER[2] : []), depth = DEPTH[r.mode];
        mem.layers ??= []; mem.sheets ??= []; mem.size = r.size; mem.from = r.from;
        // The turned layer uses its own pages, so the other four can keep theirs.
        if (r.mode !== 7) r.bg.forEach((g, n) => { if (depth[n]) mem.layers[n] = { depth: depth[n], tiles: g.tiles, map: g.map, wide: g.flags & 1, high: g.flags & 2, big: g.flags & 4, cols: (g.flags & 1 ? 2 : 1) * (g.flags & 4 ? 2 : 1), rows: (g.flags & 2 ? 2 : 1) * (g.flags & 4 ? 2 : 1) }; });
        this.layers = mem.layers;
        const mixing = r.math && r.prevent !== 3, both = mixing && r.how & 1;
        if (both) fill(lists.under, l, 0);
        for (const under of both ? [0, 1] : [0]) {
          const on = under ? r.sub : r.main, windowed = under ? r.subWin : r.mainWin, slots = under ? lists.sub : lists.main;
          order.forEach(([n, pri], s) => {
            if (!((on >> n) & 1)) return;
            const m = (windowed >> n) & 1 && r.win[n] & 3 ? mask(under * 5 + n, spans(r, r.win[n], true), l) : 0;
            if (n === 4) { let sheet = mem.sheets.findIndex(q => q[0] === r.obj1 && q[1] === r.obj2); if (sheet < 0) sheet = Math.min(3, mem.sheets.push([r.obj1, r.obj2]) - 1); add(slots[s], l, mem, 'objects', 4352 + sheet * 512, 128, l, l + 1, 32, -34, pri, 4, m); const q = slots[s].at(-1), p = slots[s].at(-2); if (p?.mem === mem && p.op[0] === 'objects' && p.op[4] === l && p.op[9] === m && p.op[1] === q.op[1]) { p.op[4]++; slots[s].pop(); } return; }
            const g = r.bg[n];
            if (r.mode === 7) this.turned(slots[s], mem, r, l, m);
            else {
              // Blocks are counted from the line where the game last set the mosaic. The engine counts from the top, so the scroll makes up the difference.
              const mosaic = g.flags & 8 && r.mosaic > 1 ? r.mosaic : 0, shift = mosaic ? (l % mosaic) - ((l + 1 - r.start) % mosaic) : 0;
              const own = r.mode === 2 || r.mode === 4 ? this.columns(mem, r, n, 1 + shift) : null;
              if (own) { this.apart(slots[s], mem, l, n, 1 << depth[n], g.x, g.y + l + 1 + shift, pri + 1, m, mosaic, own); return; }
              this.layer(slots[s], mem, l, n, r.mode === 0 ? n * 32 : 0, 1 << depth[n], g.x, g.y + l + 1 + shift, pri + 1, m, mosaic);
            }
          });
        }
        if (r.clip) add(lists.shut, l, mem, 'shut', l, l + 1, r.clip === 3 ? 0 : mask(10, spans(r, r.win[5], r.clip === 1), l));
        if (mixing) {
          const m = r.prevent ? mask(11, spans(r, r.win[5], r.prevent === 2), l) : 0, how = (r.how & 2 ? 1 : 0) | (r.how & 4 ? 2 : 0) | (r.how & 1 ? 4 : 0), q = lists.mix, p = q.at(-1);
          T[FIXED][l] = r.fixed;
          if (p?.mem === mem && p.op[2] === l && p.op[3] === how && p.op[4] === r.math && p.op[6] === m) { p.op[2]++; if (p.op[5] !== r.fixed) { p.op[5] = -FIXED - 1; used.add(FIXED); } }
          else q.push({ op: ['mix', l, l + 1, how, r.math, r.fixed, m], mem });
        }
      }
      for (const s of [...lists.main, ...lists.sub]) for (const p of s) if (p.mem === mem) finish(p, mem);
    }
    const out = [];
    if (lists.under.length) out.push({ op: ['target', 1] }, ...lists.under, ...lists.sub.flat(), { op: ['target', 0] });
    return [...out, ...lists.back, ...lists.main.flat(), ...lists.shut, ...lists.mix, ...lists.light];
  }
  layer(list, mem, l, n, pal, per, x, y, pri, m, mosaic) {
    const L = mem.layers[n], p = list.at(-1), H = L.rows * 256, W = L.cols * 256;
    x &= W - 1; y &= H - 1;
    const sy = mosaic ? 0 : y;
    if (p?.mem === mem && p.op[0] === 'plane' && p.op[5] === l && p.op[1] === n * 1024 && p.op[2] === pal && p.op[3] === per && p.op[13] === m && p.op[11] === pri && p.op[14] === mosaic) { p.op[5]++; p.xs.push(x); p.ys.push(y); return; }
    list.push({ op: ['plane', n * 1024, pal, per, l, l + 1, x, y, n * 16, L.cols, L.rows, pri, n, m, mosaic, 0, 0], mem, n, H, xs: [x], ys: [y] });
  }
  // Modes 2 and 4 read the third layer's map as scrolls for single columns of the first two.
  columns(mem, r, n, line) {
    const g = r.bg[2], bits = g.flags & 4 ? 4 : 3, half = g.flags & 4 ? 512 : 256, valid = n ? 0x4000 : 0x2000, across = [0], down = [0];
    const value = (k, row) => { const x = k * 8 + g.x, y = row * 8 + g.y; return mem.v[(g.map + (((y >> bits) & 31) << 5) + ((x >> bits) & 31) + (x & half && g.flags & 1 ? 1024 : 0) + (y & half && g.flags & 2 ? (g.flags & 1 ? 2048 : 1024) : 0)) & 0x7fff]; };
    for (let k = 0; k < 32; k++) {
      let h = value(k, 0), v = 0;
      if (r.mode === 2) v = value(k, 1); else if (h & 0x8000) { v = h; h = 0; }
      across.push(h & valid ? (h & 0x3f8) + 1 : 0); down.push(v & valid ? (((v & 1023) + line) & 1023) + 1 : 0);
    }
    if (!across.some(Boolean) && !down.some(Boolean)) return null;
    mem.columns ??= [];
    const key = across + '/' + down;
    let set = mem.columns.indexOf(key);
    if (set < 0) {
      if (mem.columns.length === SETS) return [0, 0];
      set = mem.columns.push(key) - 1;
      for (const [at, list] of [[COLUMN + set * 2, across], [COLUMN + set * 2 + 1, down]]) { mem.tables[at].fill(0); mem.tables[at].set(list); mem.used.add(at); }
    }
    return [across.some(Boolean) ? COLUMN + set * 2 + 1 : 0, down.some(Boolean) ? COLUMN + set * 2 + 2 : 0];
  }
  apart(list, mem, l, n, per, x, y, pri, m, mosaic, [across, down]) {
    const L = mem.layers[n], p = list.at(-1), H = L.rows * 256;
    x &= L.cols * 256 - 1; y &= H - 1;
    if (p?.mem === mem && p.op[0] === 'columns' && p.op[5] === l && [n * 1024, 0, per].every((v, i) => p.op[i + 1] === v) && p.op[6] === x && (p.op[7] + l - p.op[4]) % H === y && [pri, n, m, mosaic, across, down].every((v, i) => p.op[i + 11] === v)) { p.op[5]++; return; }
    list.push({ op: ['columns', n * 1024, 0, per, l, l + 1, x, y, n * 16, L.cols, L.rows, pri, n, m, mosaic, across, down], mem });
  }
  turned(list, mem, r, l, m) {
    const mosaic = r.bg[0].flags & 8 && r.mosaic > 1 ? r.mosaic : 0, edge = r.m7f & 1 ? (r.m7f & 2 ? 2 : 1) : 0, p = list.at(-1), fx = r.m7f & 4, s = [r.sx + (fx ? r.m[0] * 255 : 0), r.sy + (fx ? r.m[2] * 255 : 0), fx ? -r.m[0] : r.m[0], fx ? -r.m[2] : r.m[2]];
    const step = [r.m[1], r.m[3]];
    if (p?.mem === mem && p.op[0] === 'turn' && p.op[3] === l && p.op[12] === edge && p.op[13] === m && p.op[15] === mosaic) { p.op[3]++; p.warp.push(s); p.steps.push(step); return; }
    list.push({ op: ['turn', 4096, l, l + 1, 0, 0, 0, 0, 0, 0, 64, 0, edge, m, 0, mosaic, 1024], mem, warp: [s], steps: [step] });
  }
}
// One band when a scroll or a turn is steady, a table when it changes from line to line.
function finish(p, mem) {
  const T = mem.tables, y0 = p.op[p.op[0] === 'plane' ? 4 : 2];
  if (p.op[0] === 'plane') {
    const t = XS + p.n * 2;
    if (p.xs.some(x => x !== p.xs[0])) { p.xs.forEach((x, i) => (T[t][y0 + i] = x)); p.op[6] = 0; p.op[15] = t + 1; mem.used.add(t); }
    const off = p.ys.map((y, i) => (((y - p.ys[0] - i) % p.H) + p.H) % p.H).map(v => (v > p.H / 2 ? v - p.H : v));
    if (off.some(Boolean)) { off.forEach((v, i) => (T[t + 1][y0 + i] = v)); p.op[16] = t + 2; mem.used.add(t + 1); }
  } else if (p.op[0] === 'turn') {
    const [ex, ey] = p.steps[0], [, , dx, dy] = p.warp[0], q = y0 + 1, x = p.warp[0][0] - ((ex * q) & ~63), y = p.warp[0][1] - ((ey * q) & ~63);
    const steady = !p.op[15] && p.warp.every(([a, b, c, d], i) => c === dx && d === dy && a === x + ((ex * (q + i)) & ~63) && b === y + ((ey * (q + i)) & ~63));
    if (steady) [p.op[4], p.op[5], p.op[6], p.op[7], p.op[8], p.op[9]] = [x, y, dx, dy, ex, ey];
    else { p.warp.forEach((w, i) => w.forEach((v, k) => (T[WARP + k][y0 + i] = v))); p.op[14] = WARP + 1; for (let k = 0; k < 4; k++) mem.used.add(WARP + k); }
  }
}
// Where a window rule holds, as two spans. flip asks for the outside.
function spans(r, rule, flip) {
  const test = (a, b, inv) => x => (x >= a && x <= b) !== !!inv, one = rule & 1 ? test(r.w[0], r.w[1], rule & 4) : null, two = rule & 2 ? test(r.w[2], r.w[3], rule & 8) : null, how = rule >> 4;
  const hit = !one && !two ? () => false : !two ? one : !one ? two : [x => one(x) || two(x), x => one(x) && two(x), x => one(x) !== two(x), x => one(x) === two(x)][how], out = [];
  for (let x = 0, was = false; x <= 256; x++) { const now = x < 256 && hit(x) !== flip; if (now !== was) out.push(x); was = now; }
  while (out.length < 4) out.push(0);
  return out;
}
const s16 = v => (v << 16) >> 16;
function decode(r) {
  let i = 5;
  const o = { l: r[0], mode: r[1], bg3: r[2], off: r[3], bright: r[4], bg: [] };
  for (let n = 0; n < 4; n++) o.bg.push({ x: r[i++], y: r[i++], flags: r[i++], map: r[i++], tiles: r[i++] });
  for (const k of ['mosaic', 'main', 'sub', 'mainWin', 'subWin', 'math']) o[k] = r[i++];
  o.win = [...r.subarray(i, (i += 6))]; o.w = [...r.subarray(i, (i += 4))];
  for (const k of ['clip', 'prevent', 'how', 'fixed', 'size', 'obj1', 'obj2', 'from', 'odd']) o[k] = r[i++];
  o.m = [...r.subarray(i, (i += 8))].map(s16); o.m7f = r[i++];
  o.sx = r[i] | (r[i + 1] << 16); o.sy = r[i + 2] | (r[i + 3] << 16); o.start = r[i + 4];
  return o;
}
