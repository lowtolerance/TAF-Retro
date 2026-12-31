// SPDX-License-Identifier: GPL-2.0-or-later
// Genesis and Mega Drive in general engine terms. Runs on the server only.
import { Library, Notes, Recognizer } from './pack.mjs';
import { Translator, Voices, fill } from './translator.mjs';
const FM = 53693175 / 7 / 144, PSG = 53693175 / 15 / 16;
const LOUD = Array.from({ length: 16 }, (_, i) => (i === 15 ? 0 : Math.round(128 * 10 ** (-i / 10))));
const up = v => (v << 1) | (v >> 2), rgb = (n, f) => (f(up(n & 7)) * 17 << 16) | (f(up((n >> 3) & 7)) * 17 << 8) | (f(up((n >> 6) & 7)) * 17);
export const setup = () => ({
  size: [320, 224], page: [32, 32], pages: 10, block: 1, depth: 4, banks: 2048, palette: 64, sprites: 80, sized: true, tables: 12,
  sound: {
    clock: PSG, rate: FM, tick: 4, waves: [[1, 0], [1, ...Array(15).fill(0)].flatMap(v => [v, v])],
    voices: [{ bus: 0 }, { bus: 0 }, { bus: 0 }, { bus: 0, noise: true, bit: 13 }, { bus: 0, wave: 1 }],
    buses: [Array.from({ length: 1000 }, (_, i) => i)], filters: [130 / FM, 0], gain: 16, stereo: true,
  },
  player: { rate: FM, fm: 6, samples: 1, gain: 0.5 },
  // Plain, shadowed and highlighted colors.
  colors: [v => v, v => v >> 1, v => 8 + (v >> 1)].flatMap(f => Array.from({ length: 512 }, (_, n) => rgb(n, f))),
});
export class GenesisTranslator extends Translator {
  vram = new Uint8Array(65536); cram = new Uint8Array(128); vs = new Uint8Array(160);
  constructor(o) { super({ ...o, setup: setup(o) }); }
  frame(ev, sound, want) {
    const segments = [];
    let dirty = true;
    for (const [k, b] of ev) {
      if (k === 'M') { [this.vram, this.cram, this.vs][b[0]].set(b.subarray(4), b[1] | (b[2] << 8)); if (b[0] < 2) dirty = true; }
      else if (b[0] < 224) {
        if (dirty) segments.push({ mem: { v: this.vram.slice(), c: this.cram.slice(), tables: Array.from({ length: 12 }, () => new Int32Array(224)) }, lines: [] });
        dirty = false;
        segments.at(-1).lines.push({ r: b, a: this.vs[0] | (this.vs[1] << 8), b: this.vs[2] | (this.vs[3] << 8) });
      }
    }
    if (!segments.length) segments.push({ mem: { v: this.vram.slice(), c: this.cram.slice(), tables: Array.from({ length: 12 }, () => new Int32Array(224)) }, lines: [] });
    const extras = [], [psg, notes] = this.hear(sound, extras);
    return super.frame(segments, want, psg, extras, notes);
  }
  notes = new Notes(); library = new Library(); streamed = new Recognizer(this.library, (t, f, v, always) => this.notes.send(t, 6, f, v, always));
  tones = new Voices([[0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 13], [0, 0, 1]], 4);
  hear({ ev, fm, psg } = { ev: [], fm: 0, psg: 0 }, extras) {
    const { notes, tones } = this, taps = [];
    notes.send(0, 6, 4, 128); notes.send(0, 6, 5, 128);
    for (const e of ev) {
      if (e.k === 'O') {
        const send = (f, v, always) => notes.send(e.t, e.c, f, v, always);
        send(1, e.alg | (e.fb << 3)); send(2, e.pan);
        e.op.forEach((o, i) => {
          const f = 8 + i * 4, key = (e.on >> i) & 1, speed = o.rate < 2 ? 0 : o.mode === 0 ? -SPEED[o.rate] : SPEED[o.rate], was = this.notes.was.get(e.c * 32 + f + 2);
          send(f, o.step); send(f + 1, o.level);
          if (key || was !== speed) send(f + 3, o.att, true);
          send(f + 2, speed);
        });
        if (e.on) send(0, e.on, true);
      } else if (e.k === 'D') taps.push(e);
      else {
        const v = e.v, tone = i => [v[i * 2], LOUD[v[i * 2 + 1]] * 1025, 0];
        for (let i = 0; i < 3; i++) tones.set(e.t, i, tone(i));
        const step = (v[6] === 3 ? v[4] : 16 << v[6]) * 2, loud = LOUD[v[7]] * 1025;
        tones.set(e.t, 3, [step, v[8] ? loud : 0, 13]); tones.set(e.t, 4, [step, v[8] ? 0 : loud, 1]);
      }
    }
    this.streamed.frame(taps.map(e => [e.t, e.v]), fm);
    extras.push(...this.library.take());
    return [tones.take(psg), notes.take(fm)];
  }
  tile({ v }, n) { return v.subarray(n * 32, n * 32 + 32); }
  pixels(raw) { return Uint8Array.from({ length: 64 }, (_, i) => (i & 1 ? raw[i >> 1] & 15 : raw[i >> 1] >> 4)); }
  // Pages 0 to 3 are plane A, 4 to 7 plane B, 8 and 9 the window.
  cell(mem, page, x, y) {
    const { v, map } = mem, p = page >> 2, m = map[p], at = (m.at + ((((page & 3) / m.cols) | 0) * 32 + y) * m.wide * 2 + (((page & 3) % m.cols) * 32 + x) * 2) & 0xffff, t = (v[at] << 8) | v[at + 1];
    return [t & 2047, ((t >> 13) & 3) | (t & 0x800 ? 16 : 0) | (t & 0x1000 ? 32 : 0) | (t & 0x8000 ? 64 : 0)];
  }
  palette({ mem: { c } }) { return Array.from({ length: 64 }, (_, i) => color(c, i)); }
  parts([, , tile, , size]) { return Array.from({ length: (size & 15) * (size >> 4) }, (_, i) => (tile + i) & 2047); }
  objects({ v, sat, limit }) {
    const out = [];
    for (let i = 0, n = 0; n < limit; n++) {
      const o = sat + i * 8, y = ((v[o] << 8) | v[o + 1]) & 0x3ff, s = v[o + 2], t = (v[o + 4] << 8) | v[o + 5], x = ((v[o + 6] << 8) | v[o + 7]) & 0x1ff, h = (s & 3) + 1, w = ((s >> 2) & 3) + 1;
      out.push(y + h * 8 > 128 && y < 352 ? [x - 128, y - 128, t & 2047, ((t >> 13) & 3) | (t & 0x800 ? 16 : 0) | (t & 0x1000 ? 32 : 0) | (t & 0x8000 ? 64 : 0), w | (h << 4)] : null);
      i = v[o + 3] & 127;
      if (!i || i >= limit) break;
    }
    while (out.length < 80) out.push(null);
    return out;
  }
  lines({ mem }) { return mem.tables.map((t, i) => [i, t]).filter((_, i) => mem.used?.has(i)); }
  spare(mem) { const { map } = mem; if (!map) return []; return [0, 1].flatMap(p => Array.from({ length: map[p].cols * map[p].rows * 1024 }, (_, i) => p * 4096 + i)); }

  ops(segments) {
    const back = [], slots = [[], [], [], [], [], []];
    for (const { mem, lines } of segments) {
      const used = (mem.used = new Set());
      for (const { r, a, b } of lines) {
        const l = r[0], wide = 1 << r[12], cols = Math.min(4, wide >> 5), rows = Math.min(4 / cols, (r[13] + 1) >> 5) || 1;
        fill(back, l, color(mem.c, r[14] & 63));
        if (!r[1]) continue;
        mem.map = [{ at: r[3] << 10, wide, cols, rows }, { at: r[4] << 10, wide, cols, rows }, { at: (r[5] << 10) & (r[2] ? 0xf000 : 0xf800), wide: r[2] ? 64 : 32, cols: 2, rows: 1 }];
        mem.sat = (r[6] << 8) & (r[2] ? 0xfc00 : 0xfe00); mem.limit = r[2] ? 80 : 64;
        const hs = (r[7] << 8) + (l & r[15]) * 4, H = i => -((mem.v[hs + i * 2] << 8) | mem.v[hs + i * 2 + 1]) & (cols * 256 - 1);
        // The window takes over whole lines, or one side of a line.
        const full = l < r[11] !== !!r[9], edge = r[10] * 16, all = full || (r[8] ? edge === 0 : edge >= 320), none = !full && (r[8] ? edge >= 320 : edge === 0), part = !all && !none;
        if (part) { const T = mem.tables, w = r[8] ? [edge, 320] : [0, edge], o = r[8] ? [0, edge] : [edge, 320]; T[4][l] = w[0]; T[5][l] = w[1]; T[8][l] = o[0]; T[9][l] = o[1]; for (const i of [4, 5, 6, 7, 8, 9, 10, 11]) used.add(i); }
        for (const [s, pri] of [[0, 1], [3, 2]]) {
          this.layer(slots[s], mem, l, 4, cols, rows, pri, 1, 0, H(1), (b + l) & (rows * 256 - 1), 1);
          if (!all) this.layer(slots[s + 1], mem, l, 0, cols, rows, pri, 0, part ? 9 : 0, H(0), (a + l) & (rows * 256 - 1), 0);
          if (!none) this.layer(slots[s + 1], mem, l, 8, 2, 1, pri, 0, part ? 5 : 0, 0, l, -1);
          const q = slots[s + 2], p = q.at(-1);
          if (p?.mem === mem && p.op[4] === l) p.op[4]++; else q.push({ op: ['objects', 0, 0, l, l + 1, r[2] ? 20 : 16, r[2] ? 40 : 32, pri - 1, 4, 0], mem });
        }
      }
      // A layer cut into many bands by its scroll becomes one band and a table.
      for (const s of slots) tabled(s, mem, used);
    }
    return [...back, ...slots.flat()];
  }
  layer(list, mem, l, first, cols, rows, pri, tag, mask, x, y, table) {
    const p = list.at(-1);
    if (p?.mem === mem && p.op[5] === l && p.op[8] === first && p.op[9] === cols && p.op[10] === rows && p.op[13] === mask && (p.op[7] + l - p.op[4]) % (rows * 256) === y && (p.op[6] === x || p.xs)) {
      p.op[5]++;
      if (p.op[6] !== x && !p.many) p.many = 1;
      p.at?.push(x);
      return;
    }
    if (p?.mem === mem && table >= 0 && p.op[5] === l && p.op[8] === first && p.op[13] === mask && (p.op[7] + l - p.op[4]) % (rows * 256) === y) { p.op[5]++; p.at.push(x); p.xs = true; return; }
    list.push({ op: ['plane', 0, 0, 16, l, l + 1, x, y, first, cols, rows, pri, tag, mask, 0, 0, 0], mem, at: [x], table });
  }
}
// How far a loudness moves in one step of three samples, for each of 64 rates.
const SPEED = Array.from({ length: 64 }, (_, r) => Math.round(((4 + (r & 3)) / 8) * 2 ** ((r >> 2) - 11) * 4096));
function tabled(list, mem, used) {
  for (const p of list) if (p.mem === mem && p.xs && !p.op[15]) {
    for (let i = 0; i < p.at.length; i++) mem.tables[p.table][p.op[4] + i] = p.at[i];
    p.op[6] = 0; p.op[15] = p.table + 1; used.add(p.table);
  }
}
const color = (c, i) => { const v = c[i * 2] | (c[i * 2 + 1] << 8); return ((v >> 1) & 7) | (((v >> 5) & 7) << 3) | (((v >> 9) & 7) << 6); };
