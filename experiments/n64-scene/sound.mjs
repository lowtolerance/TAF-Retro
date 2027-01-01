// SPDX-License-Identifier: GPL-2.0-or-later
// Turns the emulator's sound into Opus pieces of a fiftieth of a second. Needs `npm install opusscript@0.1.1` in this folder or above it.
const RATE = 48000, PIECE = 960, TAPS = 32, PHASES = 256;
// A low pass filter in steps, so any rate becomes 48 kHz without the whistle that plain interpolation adds.
const FILTER = Array.from({ length: PHASES + 1 }, (_, p) => { const f = Float32Array.from({ length: TAPS }, (_, i) => { const x = i - TAPS / 2 + 1 - p / PHASES, w = x / (TAPS / 2); return Math.abs(w) >= 1 ? 0 : (x === 0 ? 1 : Math.sin(Math.PI * x * 0.94) / (Math.PI * x * 0.94)) * 0.94 * (0.5 + 0.5 * Math.cos(Math.PI * w)); }), sum = f.reduce((a, b) => a + b); return f.map(v => v / sum); });
export class Sound {
  static async open(bits = 32000) { const { default: Opus } = await import('opusscript'); const o = new Opus(RATE, 2, Opus.Application.AUDIO); o.setBitrate(bits); return new Sound(o); }
  constructor(opus) { this.opus = opus; this.old = [new Float32Array(TAPS), new Float32Array(TAPS)]; this.at = 0; this.out = new Int16Array(PIECE * 2); this.n = 0; }
  // Interleaved stereo in, finished pieces out.
  push(pcm, rate) {
    const n = pcm.length >> 1, pieces = [], step = rate / RATE, side = this.old.map((old, s) => { const v = new Float32Array(old.length + n); v.set(old); for (let i = 0; i < n; i++) v[old.length + i] = pcm[i * 2 + s]; return v; }), size = side[0].length;
    for (; this.at + TAPS <= size; this.at += step) {
      const i = Math.floor(this.at), f = FILTER[Math.round((this.at - i) * PHASES)];
      for (let s = 0; s < 2; s++) { let sum = 0; const v = side[s]; for (let k = 0; k < TAPS; k++) sum += v[i + k] * f[k]; this.out[this.n * 2 + s] = Math.max(-32768, Math.min(32767, Math.round(sum))); }
      if (++this.n === PIECE) { pieces.push(this.opus.encode(Buffer.from(this.out.buffer), PIECE)); this.n = 0; }
    }
    const used = Math.min(Math.floor(this.at), size); this.old = side.map(v => v.slice(used)); this.at -= used; return pieces;
  }
  close() { this.opus.delete(); }
}
