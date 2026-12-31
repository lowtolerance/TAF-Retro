// SPDX-License-Identifier: GPL-2.0-or-later
// NES in general engine terms. Runs on the server only.
import { SoundChip } from '../nes-stream/sound-chip.mjs';
import { Translator, Voices, band, fill } from './translator.mjs';
export const setup = ({ colors, tick = 16 }) => ({
  size: [256, 240], page: [32, 30], pages: 2, block: 2, depth: 2, banks: 512, palette: 32, sprites: 64, colors,
  sound: {
    clock: 19687500 / 11, rate: 48000, tick,
    waves: [[1, 0, 0, 0, 0, 0, 0, 0], [1, 1, 0, 0, 0, 0, 0, 0], [1, 1, 1, 1, 0, 0, 0, 0], [1, 1, 1, 1, 1, 1, 0, 0], Array.from({ length: 32 }, (_, i) => 3 * (i & 16 ? i & 15 : 15 - (i & 15))), [1]],
    voices: [{ bus: 0 }, { bus: 0 }, { bus: 1, wave: 4 }, { bus: 1, noise: true, reg: 0x4000, bit: 13 }, { bus: 1, wave: 5 }],
    buses: [Array.from({ length: 31 }, (_, n) => (n ? (1024 * 95.52) / (8128 / n + 100) : 0)), Array.from({ length: 203 }, (_, n) => (n ? (1024 * 163.67) / (24329 / n + 100) : 0))],
    filters: [94 / 48000, 24 / 48000], gain: -36,
  },
});
const NOISE = [4, 8, 16, 32, 64, 96, 128, 160, 202, 254, 380, 508, 762, 1016, 2034, 4068];

// The sound chip runs here. After each change, note what every voice is now doing.
class Listener extends SoundChip {
  constructor(tick) { super(150); this.given = true; this.voices = new Voices([[0, 0, 0], [0, 0, 0], [0, 0, 4], [0, 0, 13], [0, 0, 5]], tick); this.reset = [false, false]; }
  note() {
    const { p, env, voices: o, now: t } = this;
    for (let x = 0; x < 2; x++) {
      const f = this.f[x], s = p[x * 4 + 1], E = env[x], on = f >= 8 && f <= 0x7ff && this.len[x] && (s & 8 || !(((f >> (s & 7)) + f) & 0x800));
      o.set(t, x, [(f + 1) * 2, on ? (E.m & 1 ? E.s : E.v) : 0, p[x * 4] >> 6]);
      if (this.reset[x]) { o.restart(t, x, 7); this.reset[x] = false; }
    }
    const per = (p[10] | ((p[11] & 7) << 8)) + 1, sings = this.len[2] && this.tc && per > 4, E = env[2];
    // The triangle stops where it is instead of going quiet.
    o.set(t, 2, [sings ? per : 0, sings || o.was[2][1] ? 1 : 0, 4]);
    o.set(t, 3, [NOISE[p[14] & 15], this.len[3] ? (E.m & 1 ? E.s : E.v) * 2 : 0, p[14] & 128 ? 8 : 13]);
    o.set(t, 4, [0, this.dac, 5]);
  }
  write(r, v) { super.write(r, v); if (r < 8 && (r & 3) === 3) this.reset[r >> 2] = true; }
  to(t) { this.note(); super.to(t); }
  rest() { super.rest(); if (this.voices && this.dac !== this.voices.was[4][1]) this.note(); }
}

export class NesTranslator extends Translator {
  chr = new Uint8Array(8192); nt = new Uint8Array(2048); pal = new Uint8Array(32); oam = new Uint8Array(256); map = [0, 0, 1, 1]; sc = 0;
  constructor(o) { super({ ...o, setup: setup(o) }); this.chip = new Listener(this.setup.sound.tick); }

  frame(ev, sound, want) {
    const out = [], state = () => ({ chr: this.chr.slice(), nt: this.nt.slice(), oam: this.oam.slice(), base: this.pal.slice(), pages: this.map.reduce((n, p, i) => n | (p << (i * 4)), 0) });
    let dirty = true;
    for (const [k, b] of ev) {
      if (k === 77) { [this.nt, this.pal, this.oam, this.chr][b[0]].set(b.subarray(4, 4 + b[3]), b[1] | (b[2] << 8)); dirty = true; }
      else if (k === 78) { this.map = [...b]; dirty = true; }
      else if (k === 66 && !b[1]) {
        if (dirty) out.push({ mem: state(), lines: [] });
        dirty = false;
        out.at(-1).lines.push({ l: b[0], v: b[3] | (b[4] << 8), x: b[5], c: b[6], m: b[7], s: this.sc });
      } else if (k === 83) this.sc = b[1];
    }
    if (!out.length) out.push({ mem: state(), lines: [], blank: true });
    this.chip.frame(sound.ev, sound.total);
    return super.frame(out, want, this.chip.voices.take(sound.total));
  }

  tile({ chr }, n) { return chr.subarray(n * 16, n * 16 + 16); }
  pixels(raw) { return Uint8Array.from({ length: 64 }, (_, i) => { const y = i >> 3, x = 7 - (i & 7); return ((raw[y] >> x) & 1) | (((raw[y + 8] >> x) & 1) << 1); }); }
  cell({ nt }, page, x, y) { return [nt[page * 1024 + y * 32 + x], (nt[page * 1024 + 960 + (y >> 2) * 8 + (x >> 2)] >> ((x & 2) + (y & 2) * 2)) & 3]; }
  palette({ mem, lines }) { return Array.from({ length: 32 }, (_, i) => shade(mem.base[i & 3 ? i : 0], lines[0]?.m ?? 0)); }
  objects({ oam }, tall) {
    return Array.from({ length: 64 }, (_, i) => {
      const [y, t, a, x] = oam.subarray(i * 4, i * 4 + 4);
      return y < 239 ? [x, y + 1, tall === 2 ? ((t & 1) << 8) + (t & 254) : t, (a & 3) | (a & 64 ? 16 : 0) | (a & 128 ? 32 : 0) | (a & 32 ? 64 : 0)] : null;
    });
  }
  ops(segments) {
    const tiles = [], sprites = [], edge = [];
    for (const { mem, lines, blank } of segments) {
      if (blank) tiles.push({ op: ['fill', 0, 240, 128] });
      for (const { l, v, x, c, m, s } of lines) {
        if (m & 8) {
          band(tiles, 'tiles', l, [c & 16 ? 256 : 0, 0, m & 2 ? 0 : 8, mem.pages], [((v >> 10) & 1) * 256 + (v & 31) * 8 + x, (((v >> 11) & 1) * 240 + ((v >> 5) & 31) * 8 + ((v >> 12) & 7)) % 480], 480, mem);
          if (!(m & 2)) fill(edge, l, shade(mem.base[0], m));
        } else fill(tiles, l, shade(mem.base[0], m));
        if (m & 16 && l) band(sprites, 'sprites', l, [!(s & 32) && s & 8 ? 256 : 0, 16, s & 32 ? 2 : 1, 8, m & 4 ? 0 : 8], null, 0, mem);
      }
    }
    return [...edge, ...tiles, ...sprites];
  }
}
// The color the TV shows, in the form the emulator writes it: gray mode and the three tint switches applied.
const shade = (c, m) => { const e = m >> 5; return (c & (m & 0x18 && m & 1 ? 0x30 : 0xff) & (e === 7 || !e ? 0x3f : 0xff)) | (e === 7 ? 0xc0 : e ? 0x40 : 0x80); };
