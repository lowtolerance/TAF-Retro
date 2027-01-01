// SPDX-License-Identifier: GPL-2.0-or-later
// CHIP-8 and the Atari 2600 and 7800. None of them has a tile map worth sending, so what goes out is what changed on screen.
import { SEE, ScreenTranslator } from '../dos-stream/screen.mjs';
import { colors } from './mini-log.mjs';
import { Hearing, soundSetup } from './mini-sound.mjs';
export class PaintedTranslator extends ScreenTranslator {
  index = new Map(); palette = Array(256).fill(0);
  constructor({ chip, w, h, ...o }) { const s = soundSetup(chip); super({ ...o, width: w, height: h, sound: { ...s, colors } }); this.hearing = new Hearing(chip, s); }
  frame({ want, sound, total }) {
    const { index, palette, setup: { size: [w, h] } } = this, seen = new Set(want);
    // A color that takes the place of one that is gone gets its number, so that a flash is one palette change and not new pixels.
    const taken = new Map();
    if (this.last) for (let i = 0; i < want.length; i++) { const c = want[i], d = this.last[i]; if (c === d || this.seen.has(c) || seen.has(d)) continue; const key = c * 65536 + d; taken.set(key, (taken.get(key) ?? 0) + 1); }
    const given = new Set();
    for (const [key] of [...taken].filter(x => x[1] > 7).sort((a, b) => b[1] - a[1])) {
      const c = Math.floor(key / 65536), d = key % 65536;
      if (given.has(c) || given.has(d)) continue;
      given.add(c).add(d);
      const at = index.get(d), other = index.get(c);
      index.set(c, at); palette[at] = c;
      if (other === undefined) index.delete(d); else { index.set(d, other); palette[other] = d; }
    }
    this.last = want; this.seen = seen;
    const free = () => { const used = new Set(index.values()); for (let i = 0; i < SEE; i++) if (!used.has(i)) return i; return SEE; };
    for (const c of seen) if (!index.has(c)) {
      let at = free();
      if (at >= SEE) for (const [k, i] of index) if (!seen.has(k)) { index.delete(k); at = i; break; }
      if (at >= SEE) throw Error('Too many colors at once');
      index.set(c, at); palette[at] = c;
    }
    // Games on these machines change the background from line to line, so each line gets its own: the main color of the whole
    // picture where the line has it, otherwise the line's own main color. Then what is drawn on top can stay as it was.
    const pixels = want.map(c => index.get(c)), lines = Array(h), most = (from, to, kept) => { const n = new Uint32Array(SEE + 1); for (let i = from; i < to; i++) n[pixels[i]]++; n[kept] *= 1.5; return n.indexOf(n.reduce((a, b) => Math.max(a, b))); };
    this.main = most(0, pixels.length, this.main ?? SEE);
    for (let l = 0, o = 0; l < h; l++, o += w) {
      let p = this.main;
      if (!pixels.subarray(o, o + w).includes(p)) p = most(o, o + w, SEE);
      lines[l] = palette[p];
      for (let i = o; i < o + w; i++) if (pixels[i] === p) pixels[i] = SEE;
    }
    const heard = this.hearing.frame(sound, total);
    return super.frame(pixels, palette, heard.extras, { sound: heard.sound, notes: heard.notes, lines });
  }
}
