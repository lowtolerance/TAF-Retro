// SPDX-License-Identifier: GPL-2.0-or-later
// A PC's sound in general engine terms: AdLib FM, the speaker, and anything a program mixes for a Sound Blaster. Runs on the server only.
import { Notes, Stream } from '../general-stream/pack.mjs';
import { Voices } from '../general-stream/translator.mjs';
const RATE = 48000, CHIP = 49716, PIT = 1193182;
export const soundSetup = () => ({
  sound: { clock: PIT, rate: RATE, tick: 24, stereo: true, waves: [[0, 1]], voices: [{ bus: 0 }], buses: [Array.from({ length: 1024 }, (_, i) => i)], filters: [130 / RATE, 0], gain: 10 },
  // Nine voices of two operators, or eighteen on the later chip. Tremolo is 1 or 4.8 decibels deep, vibrato 7 or 14 cents.
  player: { rate: RATE, fm: 18, gain: 0.75, most: 32768, tremolo: [3.7, 10.7, 51, 0], vibrato: [6.1, 0.00405] },
  stream: { sides: 1, gain: 1, wait: 480 },
});
const KSL = [0, 32, 40, 45, 48, 51, 53, 55, 56, 58, 59, 60, 61, 62, 63, 64], CUT = [8, 1, 2, 0], TIMES = [0.5, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 10, 12, 12, 15, 15];
const SLOT = [0, 1, 2, 3, 4, 5, -1, -1, 6, 7, 8, 9, 10, 11, -1, -1, 12, 13, 14, 15, 16, 17];
const OFF = 0, ATTACK = 1, DECAY = 2, SUSTAIN = 3, RELEASE = 4;

/**
 * Turns register writes into notes. A volume curve is sent as its few straight or curved pieces, when each one starts,
 * so a held note costs nothing.
 */
export class Fm {
  regs = new Uint8Array(512); notes = new Notes();
  ops = Array.from({ length: 36 }, () => ({ stage: OFF, att: 1023, speed: 0, since: 0 }));
  keys = new Uint8Array(18); now = 0;
  constructor() { for (let v = 0; v < 18; v++) this.notes.send(0, v, 2, 3); }
  // events: [sample, register, value]. total: samples in this frame.
  frame(events, total) {
    for (const [t, r, v] of events) { this.#until(this.now + t); this.#write(this.now + t, r, v); }
    this.#until(this.now + total); this.now += total;
    return this.notes.take(total);
  }
  #send(t, channel, field, value, always) { this.notes.send(t - this.now, channel, field, value, always); }
  // Move every volume curve on to time t, sending each turning point when it comes.
  #until(t) {
    this.ops.forEach((o, i) => {
      for (;;) {
        const end = this.#ends(o); if (end > t) break;
        const at = Math.max(o.since, end);
        if (o.stage === ATTACK) { o.att = 0; this.#stage(at, i, DECAY); }
        else if (o.stage === DECAY) { o.att = this.#floor(i); this.#stage(at, i, SUSTAIN); }
        else { o.att = 1023; this.#stage(at, i, OFF); }
      }
    });
  }
  #ends(o) {
    if (!o.speed) return Infinity;
    if (o.stage === ATTACK) return o.since + (Math.log(1 / (o.att + 1)) / o.speed) * 196608;
    if (o.stage === DECAY) return o.since + ((o.floor - o.att) / o.speed) * 12288;
    return o.since + ((1023 - o.att) / o.speed) * 12288;
  }
  #level(o, t) {
    const n = t - o.since;
    return !o.speed ? o.att : o.speed < 0 ? Math.max(0, (o.att + 1) * Math.exp((o.speed * n) / 196608) - 1) : Math.min(1023, o.att + (o.speed * n) / 12288);
  }
  #place(i) { const bank = i >= 18 ? 256 : 0, s = SLOT.indexOf(i % 18), channel = ((i % 18) / 6 | 0) * 3 + (i % 3) + (bank ? 9 : 0); return { bank, s, channel, second: (i % 6) >= 3 ? 1 : 0 }; }
  #floor(i) { const { bank, s } = this.#place(i), d = this.regs[bank + 0x80 + s] >> 4; return (d === 15 ? 31 : d) * 32; }
  #rate(i, four) {
    if (!four) return 0;
    const { bank, s, channel } = this.#place(i), c = channel % 9, hi = this.regs[bank + 0xb0 + c], f = this.regs[bank + 0xa0 + c] | ((hi & 3) << 8), key = ((hi >> 2) & 7) * 2 + ((f >> (this.regs[8] & 64 ? 8 : 9)) & 1);
    return Math.min(63, four * 4 + (this.regs[bank + 0x20 + s] & 16 ? key : key >> 2));
  }
  #stage(t, i, stage) {
    const o = this.ops[i], { bank, s, channel, second } = this.#place(i), ad = this.regs[bank + 0x60 + s], sr = this.regs[bank + 0x80 + s], hold = this.regs[bank + 0x20 + s] & 32;
    const r = this.#rate(i, stage === ATTACK ? ad >> 4 : stage === DECAY ? ad & 15 : stage === SUSTAIN ? (hold ? 0 : sr & 15) : stage === RELEASE ? sr & 15 : 0);
    const step = r ? ((4 + (r & 3)) * 2 ** (r >> 2) / 32768) * (CHIP / RATE) : 0;
    if (stage === ATTACK && r >= 60) { o.att = 0; o.since = t; return this.#stage(t, i, DECAY); }
    o.stage = stage; o.since = t; o.floor = this.#floor(i);
    o.speed = stage === ATTACK ? -Math.round((step / 8) * 196608) : Math.round(step * 2 * 12288);
    const field = 8 + second * 4;
    this.#send(t, channel, field + 3, Math.round(o.att), true); this.#send(t, channel, field + 2, o.speed);
  }
  #pitch(t, c, bank) {
    const channel = c + (bank ? 9 : 0), hi = this.regs[bank + 0xb0 + c], f = this.regs[bank + 0xa0 + c] | ((hi & 3) << 8), block = (hi >> 2) & 7;
    for (let k = 0; k < 2; k++) {
      const s = ((c / 3) | 0) * 8 + (c % 3) + k * 3, look = this.regs[bank + 0x20 + s], tl = this.regs[bank + 0x40 + s], field = 8 + k * 4;
      const steep = Math.max(0, (KSL[f >> 6] << 2) - ((8 - block) << 5)) >> CUT[tl >> 6];
      this.#send(t, channel, field, Math.round(((f * 2 ** block) / 2 ** 20) * TIMES[look & 15] * (CHIP / RATE) * 1048576));
      this.#send(t, channel, field + 1, ((tl & 63) * 4 + (tl >> 6 ? steep : 0)) * 2);
      const deep = this.regs[0xbd], wave = this.regs[1] & 32 || this.regs[0x105] & 1 ? this.regs[bank + 0xe0 + s] & 3 : 0;
      this.#send(t, channel, 24 + k, wave | (look & 128 ? (deep & 128 ? 8 : 4) : 0) | (look & 64 ? (deep & 64 ? 32 : 16) : 0));
    }
    const con = this.regs[bank + 0xc0 + c]; this.#send(t, channel, 1, (con & 1 ? 7 : 4) | (((con >> 1) & 7) << 3));
    if (this.regs[0x105] & 1) this.#send(t, channel, 2, (con >> 4) & 3);
  }
  #write(t, r, v) {
    const bank = r & 256, low = r & 255, was = this.regs[r]; this.regs[r] = v;
    const kind = low >> 5, c = low & 15;
    if (low >= 0xa0 && low < 0xc9 && c < 9 && low !== 0xbd) {
      this.#pitch(t, c, bank);
      if ((low & 0xf0) !== 0xb0 || !((was ^ v) & 32)) return;
      const channel = c + (bank ? 9 : 0), pair = [0, 3].map(k => ((c / 3) | 0) * 6 + (c % 3) + k + (bank ? 18 : 0));
      if (v & 32) this.#send(t, channel, 0, 3, true);
      for (const i of pair) { const o = this.ops[i]; o.att = this.#level(o, t); this.#stage(t, i, v & 32 ? ATTACK : RELEASE); }
    } else if ((kind >= 1 && kind <= 4) || kind === 7) {
      const i = SLOT[low & 31]; if (i === undefined || i < 0) return;
      const n = i + (bank ? 18 : 0), { channel } = this.#place(n), o = this.ops[n];
      this.#pitch(t, channel % 9, bank);
      // A changed curve takes effect at once.
      if ((kind === 1 || kind === 3 || kind === 4) && was !== v && o.stage !== OFF) { o.att = this.#level(o, t); this.#stage(t, n, o.stage === DECAY && o.att >= this.#floor(n) ? SUSTAIN : o.stage); }
    } else if (low === 0xbd || low === 1 || low === 8) for (let k = 0; k < 9; k++) this.#pitch(t, k, bank);
  }
}

/** Everything together. Give it one frame of a sound log and it returns what to send. */
export class DosSound {
  fm = new Fm(); voices = new Voices([[0, 0, 0]], 24); clocks = 0; speaker = { on: 0, mode: 3, count: 65536 };
  constructor({ encode }) { this.stream = new Stream(encode); }
  /** fm: [sample, register, value]. speaker: [sample, 0, gate] or [sample, 1, count, mode]. pcm: what the program mixed, both sides. */
  frame({ total, fm = [], speaker = [], pcm }) {
    const per = PIT / RATE, p = this.speaker;
    for (const [t, kind, a, b] of speaker) {
      if (kind === 0) p.on = a === 3; else { p.count = a || 65536; p.mode = b; }
      const plays = p.on && (p.mode === 3 || p.mode === 2) && p.count > 80;
      this.voices.set(t * per, 0, [Math.max(1, p.count >> 1), plays ? 1023 * 1025 : 0, 0]);
    }
    this.clocks += total * per; const whole = Math.round(this.clocks); this.clocks -= whole;
    const extras = [];
    if (pcm) { const one = new Int16Array(total); for (let i = 0; i < total; i++) one[i] = (pcm[i * 2] + pcm[i * 2 + 1]) >> 1; extras.push(...this.stream.take(one)); }
    return { sound: this.voices.take(whole), notes: this.fm.frame(fm, total), extras };
  }
}
