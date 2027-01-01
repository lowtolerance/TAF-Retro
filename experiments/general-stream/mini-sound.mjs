// SPDX-License-Identifier: GPL-2.0-or-later
// Sound for the simple consoles. Each chip is a few voices that step through short waveforms, plus sometimes a recording fed by hand.
import { Library, Notes, Recognizer } from './pack.mjs';
import { Voices } from './translator.mjs';
const square = [1, 0], thin = n => [1, ...Array(n - 1).fill(0)], Z80 = 3579545, line = n => [Array.from({ length: n }, (_, i) => i)];
const voices = (n, noise = []) => Array.from({ length: n }, (_, i) => (noise.includes(i) ? { bus: 0, noise: true, bit: 13 } : { bus: 0, wave: i }));

// The Atari chip's sixteen sounds, made by running its small shift registers once around.
const lfsr = (size, tap, length) => { const out = []; let x = (1 << size) - 1; for (let i = 0; i < length; i++) { const b = (x ^ (x >> tap)) & 1; out.push(x & 1); x = (x >> 1) | (b << (size - 1)); } return out; };
const P4 = lfsr(4, 1, 15), P5 = lfsr(5, 2, 31), P9 = lfsr(9, 4, 511), slow = i => i % 31 === 0 || i % 31 === 18;
const tia = Array.from({ length: 16 }, (_, c) => {
  if (c === 0 || c === 11) return [1];
  if (c === 8) return P9;
  const out = [], n = c & 4 ? (c & 2 ? 62 : 2) : c & 8 ? 31 : c & 2 ? 465 : 15; let at = 0, v = 0;
  for (let i = 0; i < n; i++) { if (!(c & 2) || (c & 1 ? P5[i % 31] : slow(i))) v = c & 4 ? 1 - v : c & 8 ? P5[i % 31] : P4[at++ % 15]; out.push(v); }
  return out;
});
// The WonderSwan's hiss has eight settings. Seven of them repeat soon enough to be waveforms.
const swan = [14, 10, 13, 4, 8, 6, 9, 11].map((tap, i) => { if (!i) return [0]; const out = [], seen = new Map(); let x = 0; while (!seen.has(x)) { seen.set(x, out.length); x = ((x << 1) | ((1 ^ (x >> 7) ^ (x >> tap)) & 1)) & 0x7fff; out.push((x & 1) * 15); } return out.slice(seen.get(x)); });

const psg = (clock, n, gain) => ({ clock, waves: [square, thin(n)], voices: [{ bus: 0 }, { bus: 0 }, { bus: 0 }, { bus: 0, noise: true, bit: 13 }, { bus: 0, wave: 1 }], buses: line(4096), gain });
const chips = {
  chip8: { clock: 2822400, waves: [Array(128).fill(0)], voices: voices(1), buses: line(1024), gain: 10000 / 512 },
  sms: { ...psg(Z80, 16, 7.8), dac: 1 }, ngp: { ...psg(3072000, 15, 15), dac: 1 },
  pce: { clock: 7159090 , waves: Array.from({ length: 6 }, () => Array(32).fill(0)), voices: voices(8, [6, 7]).map((v, i) => ({ ...v, bus: i > 5 ? 1 : 0 })), buses: [...line(52000), Array.from({ length: 2048 }, (_, i) => i * 8)], gain: 1.33, dac: 1.33 },
  ws: { clock: 3072000, waves: [...Array.from({ length: 8 }, () => Array(32).fill(0)), ...swan], voices: voices(6, [4]), buses: line(6000), gain: 17, dac: 1 },
  vcs: { clock: 1193191, waves: [...tia, ...Array.from({ length: 4 }, () => [1, 0])], voices: [{ bus: 0 }, { bus: 0 }, ...voices(8, [4, 5, 6, 7])], buses: line(256), gain: 1020 },
  a78: { clock: 1193191, waves: [...tia, ...Array.from({ length: 4 }, () => [1, 0])], voices: [{ bus: 0 }, { bus: 0 }, ...voices(8, [4, 5, 6, 7])], buses: line(256), gain: 510 },
};
/** What the client is told once. rate: samples a second. */
export const soundSetup = (chip, { rate = 48000 } = {}) => {
  const { dac, ...c } = chips[chip];
  return { sound: { tick: 16, stereo: true, filters: [130 / rate, 0], rate, ...c }, player: dac ? { rate, fm: 0, samples: 2, gain: dac } : undefined };
};
export class Hearing {
  constructor(chip, setup) {
    const { sound, player } = setup; this.setup = sound;
    this.voices = new Voices(sound.voices.map(v => [0, 0, v.noise ? v.bit : v.wave ?? 0]), sound.tick);
    if (!player) return;
    this.rate = player.rate; this.notes = new Notes(); this.library = new Library();
    this.sides = [0, 1].map(s => new Recognizer(this.library, (t, f, v, always) => this.notes.send(t, s, f, v, always)));
  }
  /** Returns the packet's sound, notes and extra edits. */
  frame(events, total) {
    const { voices, setup } = this, extras = [], last = new Map(), taps = [[], []];
    for (const e of events) {
      const t = Math.min(e.t, total);
      if (e.k === 'V') voices.set(t, e.voice, [e.step, Math.min(1023, e.left) + Math.min(1023, e.right) * 1024, e.shape]);
      else if (e.k === 'R') voices.restart(t, e.voice, 0);
      else if (e.k === 'W') last.set(e.at, [...e.data]);
      else taps[e.side].push([(t / setup.clock) * (this.rate ?? 0), e.v]);
    }
    for (const [at, data] of last) extras.push({ k: 'wave', at, data });
    const out = { sound: voices.take(total), extras };
    if (this.notes) {
      const n = (total / setup.clock) * this.rate;
      this.sides.forEach((s, i) => s.frame(taps[i], n)); extras.push(...this.library.take()); out.notes = this.notes.take(Math.round(n));
    }
    return out;
  }
}
