// SPDX-License-Identifier: GPL-2.0-or-later
// Plays TAF-SCI's songs on the FM voices, using the instrument bank that every SCI0 game brings along (patch 3).
// Give it the song events TAF-SCI already reports. It returns register writes for Fm in dos-sound.mjs.
const SLOTS = [0, 1, 2, 8, 9, 10, 16, 17, 18];
/** One 28-byte instrument to the registers it fills: two operators of 13 numbers each, then two waveforms. */
export function instrument(b) {
  const op = k => { const [ksl, mult, , attack, level, hold, decay, release, quiet, tremolo, vibrato, fast] = b.subarray(k * 13), wave = b[26 + k]; return { look: (tremolo << 7) | (vibrato << 6) | (hold << 5) | (fast << 4) | mult, loud: (ksl << 6) | quiet, rise: (attack << 4) | decay, fall: (level << 4) | release, wave }; };
  return { a: op(0), b: op(1), feedback: b[2], both: b[12] ? 0 : 1 };
}
export class SciAdlib {
  writes = []; voices = Array.from({ length: 18 }, () => ({ note: -1, channel: -1, since: 0, program: -1 })); clock = 0;
  channels = Array.from({ length: 16 }, () => ({ program: 0, volume: 127, bend: 0, hold: 0 }));
  constructor(patch) { this.bank = Array.from({ length: 96 }, (_, i) => instrument(patch.subarray(i * 28 + (i > 47 ? 2 : 0), i * 28 + 28 + (i > 47 ? 2 : 0)))); this.put(1, 32); this.put(0x105, 1); }
  put(r, v) { this.writes.push([r, v]); }
  take() { const w = this.writes; this.writes = []; return w; }
  /** play: does the song's header give this channel to the AdLib card? */
  event(status, a, b, play = true) {
    const c = status & 15, ch = this.channels[c], kind = status >> 4;
    if (kind === 12) ch.program = a;
    else if (kind === 14) { ch.bend = (((b << 7) | a) - 8192) / 4096; for (const [i, v] of this.voices.entries()) if (v.channel === c && v.note >= 0) this.pitch(i, true); }
    else if (kind === 11) { if (a === 7) { ch.volume = b; for (const [i, v] of this.voices.entries()) if (v.channel === c && v.note >= 0) this.loud(i); } else if (a === 64) { ch.hold = b; if (!b) this.voices.forEach((v, i) => { if (v.channel === c && v.held) this.off(i); }); } else if (a === 123) this.voices.forEach((v, i) => { if (v.channel === c) this.off(i); }); }
    else if (kind === 8 || (kind === 9 && !b)) { const i = this.voices.findIndex(v => v.channel === c && v.note === a && !v.held); if (i >= 0) { if (ch.hold) this.voices[i].held = true; else this.off(i); } }
    else if (kind === 9 && play) {
      // The voice that has been quiet longest, or the oldest note.
      const old = this.voices.findIndex(v => v.channel === c && v.note === a), i = old >= 0 ? old : this.voices.map((v, i) => [v.note >= 0 ? 1 : 0, v.since, i]).sort((x, y) => x[0] - y[0] || x[1] - y[1])[0][2], v = this.voices[i];
      if (v.note >= 0) this.off(i);
      Object.assign(v, { note: a, channel: c, since: ++this.clock, held: false });
      this.shape(i, ch.program); this.pitch(i, true);
    }
  }
  at(i) { return { bank: i > 8 ? 256 : 0, k: i % 9, s: SLOTS[i % 9] }; }
  off(i) { const v = this.voices[i]; if (v.note < 0) return; this.pitch(i, false); v.note = -1; v.held = false; v.since = ++this.clock; }
  shape(i, program) {
    const { bank, k, s } = this.at(i), p = this.bank[program] ?? this.bank[0], v = this.voices[i];
    this.loud(i);
    if (v.program === program) return;
    v.program = program; this.put(bank + 0xc0 + k, 0x30 | (p.feedback << 1) | p.both);
    for (const [q, o] of [[p.a, s], [p.b, s + 3]]) { this.put(bank + 0x20 + o, q.look); this.put(bank + 0x60 + o, q.rise); this.put(bank + 0x80 + o, q.fall); this.put(bank + 0xe0 + o, q.wave); }
  }
  loud(i) {
    const { bank, s } = this.at(i), v = this.voices[i], ch = this.channels[v.channel], p = this.bank[ch.program] ?? this.bank[0], less = Math.min(63, Math.round(-26.7 * Math.log10(Math.max(1, ch.volume) / 127))); // The original driver plays every note equally hard.
    const down = q => (q.loud & 192) | Math.min(63, (q.loud & 63) + less);
    this.put(bank + 0x40 + s, p.both ? down(p.a) : p.a.loud); this.put(bank + 0x43 + s, down(p.b));
  }
  pitch(i, on) {
    const { bank, k } = this.at(i), v = this.voices[i], hz = 440 * 2 ** ((v.note - 69 + this.channels[v.channel].bend) / 12);
    let block = 0, f = (hz * 2 ** 20) / 49716; while (f > 1023 && block < 7) { f /= 2; block++; }
    f = Math.min(1023, Math.round(f)); this.put(bank + 0xa0 + k, f & 255); this.put(bank + 0xb0 + k, (on ? 32 : 0) | (block << 2) | (f >> 8));
  }
}
/** The song TAF-SCI is playing right now, and which of its channels are meant for AdLib. */
export function forAdlib(songs, channel) {
  const s = [...songs.songs.values()].filter(x => x.playing).sort((a, b) => b.priority - a.priority || b.order - a.order)[0];
  return !!s && !!(s.data[2 + channel * 2] & 4);
}
