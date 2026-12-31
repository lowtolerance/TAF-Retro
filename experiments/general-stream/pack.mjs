// SPDX-License-Identifier: GPL-2.0-or-later
// Server side sound helpers: pack a recording into four-bit blocks, and follow a changing loudness with as few events as possible.
/** 16-bit samples to nine-byte blocks. Tries every predictor and shift, and keeps the closest. */
export function pack(pcm, history = [0, 0]) {
  const out = new Uint8Array(Math.ceil(pcm.length / 16) * 9), trial = new Uint8Array(9);
  for (let b = 0; b * 16 < pcm.length; b++) {
    let best = Infinity, keep;
    for (let filter = 0; filter < 4; filter++) for (let shift = 0; shift < 13; shift++) {
      trial.fill(0); trial[0] = (shift << 4) | (filter << 2);
      let [p1, p2] = history, err = 0;
      for (let k = 0; k < 16 && err < best; k++) {
        const want = (pcm[b * 16 + k] ?? 0) / 2, guess = filter === 1 ? (p1 * 15) / 16 : filter === 2 ? (p1 * 61) / 32 - (p2 * 15) / 16 : filter === 3 ? (p1 * 115) / 64 - (p2 * 13) / 16 : 0, size = (1 << shift) / 2;
        const n = Math.max(-8, Math.min(7, Math.round((want - guess) / size))), v = Math.max(-16384, Math.min(16383, guess + n * size));
        trial[1 + (k >> 1)] |= (n & 15) << (k & 1 ? 0 : 4); err += (v - want) ** 2; p2 = p1; p1 = v;
      }
      if (err < best) { best = err; keep = [trial.slice(), [p1, p2]]; }
    }
    out.set(keep[0], b * 9); history = keep[1];
  }
  return { data: out, history };
}
/** Sends an event only when the client's own guess has drifted too far from the real loudness. */
export class Follower {
  level = 0; slide = 0; at = 0;
  constructor(send) { this.send = send; }
  static step(level, slide) { const v = level + (Math.abs(slide) < 1000 ? slide / 262144 : (level * (slide - Math.sign(slide) * 1000)) / 1048576); return v < 0 ? 0 : v > 1 ? 1 : v; }
  /** real(t) is the loudness at sample t of this frame, from 0 to 1. */
  frame(real, total) {
    for (let t = 0; t < total; t++) {
      const want = real(t);
      this.level = Follower.step(this.level, this.slide);
      const off = Math.abs(this.level - want);
      if (off <= want * 0.08 + 0.006 && !(want === 0 && this.level > 0)) continue;
      // Look ahead in this frame and pick the straight or the curved slide that stays closest.
      const far = Math.min(total - 1, t + 400), end = real(far), n = far - t, options = [0];
      if (n > 24) { const s = Math.round(((end - want) / n) * 262144); if (s) options.push(Math.max(-999, Math.min(999, s))); if (want > 0 && end > 0) { const g = Math.round(Math.log(end / want) / n * 1048576); if (g) options.push(g + Math.sign(g) * 1000); } }
      let best = Infinity, pick = 0;
      for (const o of options) { let v = want, e = 0; for (let k = 1; k <= n; k += 1) { v = Follower.step(v, o); if (!(k & 15)) e = Math.max(e, Math.abs(v - real(t + k)) / (real(t + k) + 0.05)); } if (e < best * 0.9) { best = e; pick = o; } }
      this.level = Math.round(want * 256) / 256; if (want > 0 && !this.level) this.level = 1 / 256;
      this.send(t, 2, Math.round(this.level * 256));
      if (pick !== this.slide) this.send(t, 3, (this.slide = pick));
      if (!this.level) { this.slide && this.send(t, 3, (this.slide = 0)); }
    }
  }
}
/** Remembers recordings, sends each one once, and spreads long ones over several frames. */
export class Library {
  known = new Map(); waiting = []; next = 0;
  /** encode, when given, takes 960 samples of a recording at a time. Recordings given as pcm go out that way. */
  constructor(room = 60, encode) { this.room = room; this.encode = encode; }
  id(key, make) {
    let at = this.known.get(key);
    if (at === undefined) { at = this.next++; this.known.set(key, at); const { data, pcm, loop = -1 } = make(); this.waiting.push({ at, data, pcm, loop, sent: 0 }); }
    else { const i = this.waiting.findIndex(w => w.at === at); if (i > 0) this.waiting.unshift(...this.waiting.splice(i, 1)); } // Wanted now, so it goes first
    return at + 1;
  }
  /** This one is playing now, so it goes first and does not wait for spare room. */
  want(at) { this.hot = at; const i = this.waiting.findIndex(w => w.at === at); if (i > 0) this.waiting.unshift(...this.waiting.splice(i, 1)); }
  // One piece is a fiftieth of a second, longer than a frame, so a recording that is playing stays ahead at one piece a frame.
  clip(w) {
    const LATE = 312, piece = new Int16Array(960), from = w.sent * 960; for (let i = 0; i < 960; i++) piece[i] = w.pcm[from + i] ?? 0;
    const e = { k: 'clip', at: w.at, from: w.sent, size: w.pcm.length, skip: w.sent ? 0 : LATE, data: this.encode(piece) }; w.sent++; w.done = w.sent * 960 >= w.pcm.length + LATE; return e;
  }
  take() {
    const out = [];
    for (let left = Math.ceil(this.room / 9) * 9 || (this.hot === this.waiting[0]?.at ? 1 : 0); this.waiting.length && left > 0; ) {
      const w = this.waiting[0]; if (w.pcm) { const e = this.clip(w); out.push(e); left -= e.data.length; if (w.done) this.waiting.shift(); continue; }
      const n = Math.min(left, w.data.length - w.sent);
      out.push({ k: 'sample', at: w.at, from: w.sent, size: w.data.length, loop: w.loop, data: w.data.subarray(w.sent, w.sent + n) });
      w.sent += n; left -= n; if (w.sent >= w.data.length) this.waiting.shift();
    }
    return out;
  }
}
/** Voice events for the player. Values that did not change are dropped. */
export class Notes {
  events = []; was = new Map();
  send(t, voice, field, value, always) { const c = voice * 32 + field; if (!always && this.was.get(c) === value) return; this.was.set(c, value); this.events.push([t, c, value]); }
  take(total) { const e = this.events.map((x, i) => [Math.min(total, Math.max(0, x[0])), i, x]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).map(([t, , [, c, v]]) => [t, c, v]); this.events = []; return { total, events: e }; }
}

/**
 * Recognizes recordings that a game streams one value at a time. The first hearing is only learned and sent on ahead.
 * From then on the client is just told which recording to play and from where.
 */
export class Recognizer {
  sounds = []; index = new Map(); tail = []; take = null; playing = null; last = -1e9; now = 0;
  constructor(library, send, grid = 5) { this.library = library; this.send = send; this.grid = grid; }
  /** values: [time in this frame, 0 to 255]. total: length of the frame. */
  frame(values, total) {
    const { grid } = this;
    for (const [t, v] of values) {
      const at = this.now + t, gap = at - this.last;
      this.last = at;
      if (gap > 400) this.stop(t, true);
      const p = this.playing;
      if (p && p.s.v[p.i + 1] === v) {
        p.i++;
        // Correct the client only when it has drifted by more than a couple of milliseconds.
        const guess = p.from + ((at - p.at) * p.step) / 4096;
        if (Math.abs(guess - p.s.pos[p.i]) > 24) this.start(t, p.s, p.i, at, true);
        continue;
      }
      this.tail.push(v); if (this.tail.length > 8) this.tail.shift();
      const hit = this.tail.length === 8 && this.index.get(this.tail.join());
      if (hit) { this.learn(8); this.start(t, hit[0], hit[1], at); continue; }
      if (p) this.stop(t);
      const r = (this.take ??= { v: [], pos: [], end: 0 });
      r.end += r.v.length ? (gap > 40 ? 1 : Math.max(1, Math.round(gap / grid))) : 0; r.v.push(v); r.pos.push(r.end);
      if (r.v.length > 40000) this.learn(0);
    }
    this.now += total;
    if (this.now - this.last > 600) this.stop(total, true);
  }
  start(t, s, i, at, seek) {
    // How fast this really runs, pauses included.
    const step = Math.round(4096 / this.grid * 0.93), was = this.playing;
    if (!seek || !was) this.send(t, 0, s.id, true);
    this.send(t, 1, step); this.send(t, 2, 256); this.send(t, 7, s.pos[i], true);
    this.playing = { s, i, from: s.pos[i], at, step }; this.tail = [];
  }
  stop(t, quiet) { if (this.playing) { this.send(t, 0, 0, true); this.playing = null; } if (quiet) { this.learn(0); this.tail = []; } }
  learn(drop) {
    const r = this.take; this.take = null;
    if (!r) return;
    if (drop) { r.v.length = Math.max(0, r.v.length - drop + 1); r.pos.length = r.v.length; }
    if (r.v.length < 64) return;
    const pcm = new Int16Array(r.pos.at(-1) + 1); let i = 0;
    for (let k = 0; k < pcm.length; k++) { while (i + 1 < r.pos.length && r.pos[i + 1] <= k) i++; pcm[k] = (r.v[i] - 128) * 64; }
    r.id = this.library.id('heard ' + this.sounds.length, () => pack(pcm)); this.sounds.push(r);
    for (let k = 7; k < r.v.length; k++) { const key = r.v.slice(k - 7, k + 1).join(); if (!this.index.has(key)) this.index.set(key, [r, k]); }
  }
}

/** For sound a program mixes by itself: compress whatever is left over. encode takes 20 ms of samples at 48,000 a second. */
export class Stream {
  waiting = []; quiet = 1e9;
  constructor(encode, sides = 1) { this.encode = encode; this.sides = sides; }
  /** samples: this frame, interleaved when there are two sides. Returns edits. Silence costs nothing. */
  take(samples) {
    const out = [], n = 960 * this.sides;
    for (const v of samples) this.waiting.push(v);
    while (this.waiting.length >= n) {
      const piece = this.waiting.splice(0, n);
      this.quiet = piece.some(v => Math.abs(v - piece[0]) > 8) ? 0 : this.quiet + 1;
      // A few silent pieces go out so that the sound can die away.
      if (this.quiet < 4 && this.encode) out.push({ k: 'stream', data: this.encode(Int16Array.from(piece)) });
    }
    return out;
  }
}
/** Averages a signal that holds each value until the next one down to a slower rate. cut removes a steady offset. */
export class Resampler {
  at = 0; sum = 0; low = 0;
  constructor(from, to, cut = 0) { this.per = from / to; this.cut = cut / to; }
  run(values) {
    const out = [];
    for (const v of values) {
      let left = 1;
      while (this.at + left >= this.per) { const d = this.per - this.at; this.sum += v * d; left -= d; const x = this.sum / this.per; this.low += (x - this.low) * this.cut; out.push(x - this.low); this.sum = 0; this.at = 0; }
      this.sum += v * left; this.at += left;
    }
    return out;
  }
}
