// SPDX-License-Identifier: GPL-2.0-or-later
// Game Boy and Game Boy Color in general engine terms. Runs on the server only.
import { Translator, Voices, band, fill } from './translator.mjs';

// The two noise patterns. The short one repeats every 127 steps, so it is simply a waveform.
let r = 0x7f;
const SHORT = Array.from({ length: 127 }, () => { const v = ~r & 1; r = (r >> 1) | (((r ^ (r >> 1)) & 1) << 6); return v; });
const duty = n => Array.from({ length: 8 }, (_, i) => (0x7ee18180 >>> (n * 8 + i)) & 1);
export const setup = ({ rate = 48000, tick = 16, full = true } = {}) => ({
  size: [160, 144], page: [32, 32], pages: 2, block: 1, depth: 2, banks: 1024, palette: 64, sprites: 40, opaque: true,
  colors: Array.from({ length: 65536 }, (_, c) => (((c >> 11) * 527 + 23) >> 6 << 16) | ((((c >> 5) & 63) * 259 + 33) >> 6 << 8) | (((c & 31) * 527 + 23) >> 6)),
  sound: {
    clock: 2097152, rate, tick, stereo: full, waves: [duty(0), duty(1), duty(2), duty(3), SHORT, [0]],
    voices: [{ bus: 0 }, { bus: 0 }, { bus: 0, wave: 5 }, { bus: 0, noise: true, bit: 13 }, { bus: 0, wave: 4 }],
    buses: [Array.from({ length: 1024 }, (_, i) => i)], filters: [130 / rate, 0], gain: full ? 48 : 24,
  },
});

export class GameBoyTranslator extends Translator {
  vram = new Uint8Array(16384); oam = new Uint8Array(160); colors = new Uint8Array(128); waves = new Map();
  constructor({ full = true, ...o }) { super({ ...o, setup: setup({ ...o, full }) }); this.full = full; this.voices = new Voices([[0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 13], [0, 0, 4]], this.setup.sound.tick); this.voices.was[2][2] = 5; }

  frame(ev, sound, want) {
    const segments = [], drawn = new Set();
    let dirty = true, line;
    const state = () => ({ vram: this.vram.slice(), oam: this.oam.slice(), colors: new Uint16Array(this.colors.slice().buffer) });
    for (const [k, b] of ev) {
      if (k === 'M') { [this.vram, this.oam, this.colors][b[0]].set(b.subarray(4), b[1] | (b[2] << 8)); dirty = true; }
      else if (k === 'L') {
        if (dirty) segments.push({ mem: state(), lines: [] });
        dirty = false; drawn.add(b[0]);
        segments.at(-1).lines.push((line = { l: b[0], c: b[1], x: b[2], y: b[3], wx: b[4], row: b[5], color: b[6] }));
      } else if (line?.l === b[0]) { line.wx = b[1]; line.row = b[2]; }
    }
    if (!segments.length) segments.push({ mem: state(), lines: [] });
    // The screen was off for these lines.
    segments[0].blank = Array.from({ length: 144 }, (_, l) => l).filter(l => !drawn.has(l) && want.subarray(l * 160, l * 160 + 160).every(c => c === want[l * 160])).map(l => [l, want[l * 160]]);
    const extras = [], heard = this.#sound(sound, extras);
    return super.frame(segments, want, heard, extras);
  }

  // Tile numbers: 0 to 255 count from the bottom of tile memory, 256 to 511 are the signed kind. 512 more for the second bank.
  tile({ vram }, n) { const t = n & 255, at = (n >> 9) * 8192 + (n & 256 && t < 128 ? 256 + t : t) * 16; return vram.subarray(at, at + 16); }
  pixels(raw) { return Uint8Array.from({ length: 64 }, (_, i) => { const y = i >> 3, x = 7 - (i & 7); return ((raw[y * 2] >> x) & 1) | (((raw[y * 2 + 1] >> x) & 1) << 1); }); }
  cell({ vram, color }, page, x, y) {
    const at = 0x1800 + page * 1024 + y * 32 + x, a = color ? vram[at + 8192] : 0;
    return [vram[at] + (a & 8 ? 512 : 0), (a & 7) | ((a & 0x60) >> 1) | (a & 128 && color & 1 ? 64 : 0)];
  }
  palette({ mem }) { return [...mem.colors]; }
  objects({ oam, color }, tall) {
    const list = Array.from({ length: 40 }, (_, i) => {
      const [y, x, t, a] = oam.subarray(i * 4, i * 4 + 4);
      if (!y || y >= 160 || y + tall * 8 <= 16) return null;
      return [x - 8, y - 16, (tall === 2 ? t & 254 : t) + (color && a & 8 ? 512 : 0), (color ? a & 7 : (a >> 4) & 1) | ((a & 0x60) >> 1) | (a & 128 && !(color && !(color & 1)) ? 64 : 0)];
    });
    if (color) return list;
    // On the first Game Boy the leftmost sprite wins. Reorder only when that would show.
    const clash = list.some((p, i) => p && list.some((q, j) => j > i && q && q[0] < p[0] && p[0] - q[0] < 8 && Math.abs(p[1] - q[1]) < tall * 8));
    return clash ? list.map((s, i) => [s, i]).sort(([a, i], [b, j]) => (a ? a[0] : 999) - (b ? b[0] : 999) || i - j).map(s => s[0]) : list;
  }

  ops(segments) {
    const back = [], front = [], sprites = [];
    for (const { mem, lines, blank = [] } of segments) {
      for (const [l, c] of blank) fill(back, l, c);
      for (const { l, c, x, y, wx, row, color } of lines) {
        mem.color = color ? 2 | (c & 1) : 0;
        const bank = c & 16 ? 0 : 256, shown = color || c & 1, windowed = shown && row !== 255, left = windowed ? Math.max(0, wx - 7) : 160;
        if (!shown) fill(back, l, mem.colors[0]);
        else if (left) band(back, 'tiles', l, [bank, 0, 0, (c >> 3) & 1 ? 0x1111 : 0], [x, (y + l) & 255], 256, mem);
        if (windowed) band(front, 'tiles', l, [bank, 0, left, (c >> 6) & 1 ? 0x1111 : 0], [(519 - wx) % 512, row], 256, mem);
        if (c & 2) band(sprites, 'sprites', l, [0, 32, c & 4 ? 2 : 1, 10, 0], null, 0, mem);
      }
    }
    return [...back, ...front, ...sprites];
  }

  #sound({ ev, total }, extras) {
    const v = this.voices;
    for (const e of ev) {
      if (e[0] === 'R') { this.ram = e[1]; continue; }
      const [, voice, at, step, vol, l, r, shape, pos] = e, loud = this.full ? n => n * l + n * r * 1024 : n => n * (l + r);
      if (voice < 2) v.set(at, voice, [step, loud(vol), shape]);
      else if (voice === 3) { v.set(at, 3, [step, shape ? 0 : loud(vol), 13]); v.set(at, 4, [step, shape ? loud(vol) : 0, 4]); }
      else if (this.full && this.ram) {
        // Every waveform the game uses is kept, so a tune that switches between a few sends each one once.
        const shift = shape > 3 ? 4 : shape, wave = Array.from({ length: 32 }, (_, i) => ((this.ram[i >> 1] >> (i & 1 ? 0 : 4)) & 15) >> shift), key = wave.join();
        const on = vol && wave.some(Boolean);
        if (on && !this.waves.has(key)) { const at = 6 + this.waves.size; this.waves.set(key, at); extras.push({ k: 'wave', at, data: wave }); }
        v.set(at, 2, [step, on ? loud(1) : 0, on ? this.waves.get(key) : 5]);
      }
    }
    return v.take(total);
  }
}
