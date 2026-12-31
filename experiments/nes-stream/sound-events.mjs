// SPDX-License-Identifier: GPL-2.0-or-later
// Sound register writes, plus how late each rhythm tick was. Guessing the lateness makes the sound drift.
const FH = 14915 * 24;
// Both sides predict the chip's rhythm ticks. Only the few cycles of lateness are sent.
class Rhythm {
  fh = FH;
  now = 0;
  fc = 0;
  irq = 1;
  to(t) {
    this.fh -= (t - this.now) * 48;
    this.now = t;
  }
  next() {
    return this.now + Math.max(0, Math.ceil(this.fh / 48));
  }
  tick(t) {
    this.to(t);
    if (this.fc === 3 && this.irq & 2) this.fh += FH;
    this.fc = (this.fc + 1) & 3;
    this.fh += FH;
  }
  control(t, v) {
    this.to(t);
    this.irq = v >> 6;
    this.fc = v & 128 ? 1 : 0;
    this.fh = FH;
  }
  end(t) {
    this.to(t);
    this.now = 0;
  }
}
const put = (o, n) => {
  while (n > 127) {
    o.push((n & 127) | 128);
    n >>= 7;
  }
  o.push(n);
};
export class SoundWriter {
  r = new Rhythm();
  frame({ ev, dmc, total }) {
    const w = ev.filter(e => e[1] !== 32),
      k = ev.filter(e => e[1] === 32),
      o = [total - 29772, w.length],
      late = [];
    let last = 0;
    for (const [t] of w) {
      put(o, t - last);
      last = t;
    }
    for (const e of w) o.push(e[1]);
    for (const e of w) o.push(e[2]);
    put(o, dmc.length);
    o.push(...dmc);
    let j = 0;
    for (const e of ev) {
      if (e[1] === 32) {
        const d = e[0] - this.r.next();
        if (d < 0 || d > 4095) throw Error('tick ' + d);
        if (d < 14) late.push(d);
        else late.push(14, d & 15, (d >> 4) & 15, d >> 8);
        this.r.tick(e[0]);
      } else if (e[1] === 23) this.r.control(e[0], e[2]);
    }
    if (this.r.next() <= total) late.push(15);
    this.r.end(total);
    if (late.length & 1) late.push(0);
    for (let i = 0; i < late.length; i += 2) o.push(late[i] | (late[i + 1] << 4));
    return o;
  }
}
export class SoundReader {
  r = new Rhythm();
  frame(b) {
    let i = 0;
    const get = () => {
      let n = 0,
        s = 0,
        c;
      do {
        c = b[i++];
        n |= (c & 127) << s;
        s += 7;
      } while (c & 128);
      return n;
    };
    const total = b[i++] + 29772,
      n = b[i++],
      t = [];
    let last = 0;
    for (let j = 0; j < n; j++) t.push((last += get()));
    const w = t.map((t, j) => [t, b[i + j], b[i + n + j]]);
    i += 2 * n;
    const m = get(),
      dmc = [...b.subarray(i, i + m)];
    i += m;
    let half = 0,
      cur;
    const nib = () => (half++ & 1 ? cur >> 4 : (cur = b[i++]) & 15);
    const ev = [];
    let j = 0,
      held;
    // Merge in time order. A write at the same cycle comes first.
    let skip = false;
    for (;;) {
      const p = this.r.next();
      if (!skip && held === undefined && p <= total) {
        let d = nib();
        if (d === 14) d = nib() | (nib() << 4) | (nib() << 8);
        else if (d === 15) d = -1;
        if (d < 0) skip = true;
        else held = p + d;
      }
      if (j < n && (held === undefined || w[j][0] <= held)) {
        ev.push(w[j]);
        if (w[j][1] === 23) {
          this.r.control(w[j][0], w[j][2]);
          held = undefined;
          skip = false;
        }
        j++;
      } else if (held !== undefined) {
        ev.push([held, 32, 0]);
        this.r.tick(held);
        held = undefined;
      } else break;
    }
    this.r.end(total);
    return { ev, dmc, total, used: i };
  }
}
