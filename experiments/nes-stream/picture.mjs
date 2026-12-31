// SPDX-License-Identifier: GPL-2.0-or-later
// The NES picture chip as a list of changes, and a renderer that follows FCEUmm line by line.
// Standard scroll steps, the same on both sides.
const nextTile = v => ((v & 31) === 31 ? v ^ 0x41f : v + 1);
const nextLine = v => {
  if ((v & 0x7000) !== 0x7000) return v + 0x1000;
  v &= 0xfff;
  const y = v & 0x3e0;
  return y === 0x3a0 ? (v ^ 0x800) & ~0x3e0 : y === 0x3e0 ? v & ~0x3e0 : v + 32;
};
const eq = (a, b) => a.v === b.v && a.x === b.x && a.c === b.c && a.m === b.m;
export class PictureWriter {
  s = { v: 0, x: 0, c: 0, m: 0 };
  frame(ev) {
    const o = ev.length ? [] : [7];
    let run = 0;
    const flush = () => {
      while (run) {
        const n = Math.min(run, 240);
        o.push(1, n);
        run -= n;
      }
    };
    // Join pieces of a line that were only split because the CPU looked at the chip.
    const e = [];
    for (const [k, b] of ev) {
      const p = e.at(-1);
      if (k === 66) {
        const q = { k, l: b[0], f: b[1], t: b[2], v: b[3] | (b[4] << 8), x: b[5], c: b[6] & 0x10, m: b[7] };
        if (p?.k === 66 && p.l === q.l && p.t === q.f && p.x === q.x && p.c === q.c && p.m === q.m) {
          let v = p.v;
          if (q.m & 0x18) for (let i = p.f; i < p.t; i++) v = nextTile(v);
          if (v === q.v) {
            p.t = q.t;
            continue;
          }
        }
        e.push(q);
      } else e.push({ k, b });
    }
    let line = 0;
    const set = n => {
      flush();
      const s = this.s,
        w = (n.v !== s.v) | ((n.x !== s.x) << 1) | ((n.c !== s.c) << 2) | ((n.m !== s.m) << 3);
      o.push(2, w);
      if (w & 1) o.push(n.v & 255, n.v >> 8);
      if (w & 2) o.push(n.x);
      if (w & 4) o.push(n.c);
      if (w & 8) o.push(n.m);
      this.s = { v: n.v, x: n.x, c: n.c, m: n.m };
    };
    for (let i = 0; i < e.length; i++) {
      const a = e[i];
      if (a.k === 77) {
        flush();
        o.push(3, a.b[0], ...a.b.subarray(1));
        continue;
      }
      if (a.k === 78) {
        flush();
        o.push(4, ...a.b);
        continue;
      }
      if (a.k === 66 && a.f === 0 && a.t === 34 && a.l === line) {
        // A plain line: background, compose, fetch sprites, draw sprites, with nothing in between.
        const r = a.m & 0x18,
          want = [67, ...(r ? [83] : []), ...(a.m & 0x10 ? [82] : [])],
          got = want.map((_, j) => e[i + 1 + j]);
        if (got.every((g, j) => g?.k === want[j]) && got[0].b[1] === a.m && (!r || (got[1].b[1] & 0x10) === a.c)) {
          const sc = r ? got[1].b[1] & 0x28 : this.sc;
          const n = { v: a.v, x: a.x, c: a.c, m: a.m };
          if (!eq(n, this.s)) set(n);
          if (sc !== this.sc) {
            flush();
            o.push(6, sc ?? 0);
            this.sc = sc;
          }
          run++;
          line++;
          i += want.length;
          if (r) this.s.v = (nextLine(this.s.v) & ~0x41f) | (this.s.v & 0x41f);
          continue;
        }
      }
      // Anything unusual is spelled out.
      flush();
      if (a.k === 66) {
        o.push(5, 66, a.l, a.f, a.t, a.v & 255, a.v >> 8, a.x, a.c, a.m);
      } else {
        o.push(5, a.k, ...a.b);
        if (a.k === 67) line = a.b[0] + 1;
      }
    }
    flush();
    o.push(0);
    return o;
  }
}
// The receiver: video memory and a line renderer. No CPU, no game, no emulator.
export class PictureChip {
  nt = new Uint8Array(2048);
  pal = new Uint8Array(32);
  oam = new Uint8Array(256);
  chr = new Uint8Array(8192);
  map = [0, 0, 1, 1];
  out = new Uint8Array(61440);
  line = new Uint8Array(300);
  spr = new Uint8Array(272);
  s = { v: 0, x: 0, c: 0, m: 0 };
  sc = 0;
  n = [];
  spork = false;
  run(o) {
    let i = 0,
      line = 0;
    this.spork = false;
    this.n = [];
    const s = this.s;
    for (let k; (k = o[i++]);) {
      if (k === 1)
        for (let n = o[i++]; n--; line++) {
          const r = s.m & 0x18;
          this.bg(line, 0, 34, s.v, s.x, s.c, s.m);
          this.compose(line, s.m);
          if (r) this.fetch(line, this.sc);
          if (s.m & 0x10) this.sprites();
          if (r) s.v = (nextLine(s.v) & ~0x41f) | (s.v & 0x41f);
        }
      else if (k === 2) {
        const w = o[i++];
        if (w & 1) {
          s.v = o[i] | (o[i + 1] << 8);
          i += 2;
        }
        if (w & 2) s.x = o[i++];
        if (w & 4) s.c = o[i++];
        if (w & 8) s.m = o[i++];
      } else if (k === 3) {
        const m = [this.nt, this.pal, this.oam, this.chr][o[i]],
          at = o[i + 1] | (o[i + 2] << 8),
          n = o[i + 3];
        m.set(o.subarray(i + 4, i + 4 + n), at);
        i += 4 + n;
      } else if (k === 4) {
        this.map = [...o.subarray(i, i + 4)];
        i += 4;
      } else if (k === 6) this.sc = o[i++];
      else if (k === 7) this.out.fill(128);
      else if (k === 5) {
        const t = o[i++];
        if (t === 66) {
          this.bg(o[i], o[i + 1], o[i + 2], o[i + 3] | (o[i + 4] << 8), o[i + 5], o[i + 6], o[i + 7]);
          i += 8;
        } else if (t === 67) {
          line = o[i] + 1;
          this.compose(o[i], o[i + 1]);
          i += 2;
        } else if (t === 83) {
          this.fetch(o[i], o[i + 1]);
          i += 2;
        } else this.sprites();
      }
    }
    return i;
  }
  bg(l, f, t, v, x, c, m) {
    const { line, pal, nt, chr, map } = this;
    if (!f) {
      line.fill(255);
      this.p = 0;
    }
    if (!(m & 0x18)) {
      line.fill(pal[0] | 64, this.p, this.p + (t - f) * 8);
      this.p += (t - f) * 8;
      return;
    }
    const back = (c & 0x10) << 8,
      fy = (v >> 12) & 7;
    for (let q = f; q < t; q++) {
      if (q >= 2) {
        for (let j = 0; j < 8; j++) {
          const b = 15 - x - j,
            k = j + x < 8 ? this.at & 3 : (this.at >> 2) & 3,
            p = ((this.lo >> b) & 1) | (((this.hi >> b) & 1) << 1);
          line[this.p + j] = pal[k * 4 + p] | (p ? 0 : 64);
        }
        this.p += 8;
      }
      const n = map[(v >> 10) & 3] * 1024,
        a = back + (nt[n + (v & 0x3ff)] << 4) + fy,
        z = v & 31,
        cc = (nt[n + 0x3c0 + (z >> 2) + ((v & 0x380) >> 4)] >> ((z & 2) + ((v & 0x40) >> 4))) & 3;
      this.at = ((this.at >> 2) & 3) | (cc << 2);
      this.lo = ((this.lo << 8) | chr[a]) & 0xffff;
      this.hi = ((this.hi << 8) | chr[a + 8]) & 0xffff;
      v = nextTile(v);
    }
    if (f <= 2 && t > 2 && !(m & 2)) line.fill(pal[0] | 64, 0, 8);
    if (!(m & 8)) line.fill(pal[0] | 64, Math.max(0, f - 2) * 8, (t - 2) * 8);
  }
  fetch(l, c) {
    const H = c & 0x20 ? 16 : 8,
      big = H === 16,
      off = !big && c & 8 ? 0x1000 : 0;
    this.n = [];
    for (let i = 0; i < 256 && this.n.length < 8; i += 4) {
      const o = this.oam;
      let t = l - o[i];
      if (t < 0 || t >= H) continue;
      if (o[i + 2] & 0x80) t = H - 1 - t;
      const no = o[i + 1],
        a = big ? ((no & 1) << 12) + ((no & 0xfe) << 4) + t + (t & 8) : (no << 4) + off + t;
      this.n.push([this.chr[a], this.chr[a + 8], o[i + 2], o[i + 3]]);
    }
  }
  sprites() {
    this.spork = false;
    if (!this.n.length) return;
    this.spr.fill(128);
    for (let i = this.n.length - 1; i >= 0; i--) {
      const [a, b, k, x] = this.n[i];
      for (let j = 0; j < 8; j++) {
        const s = k & 0x40 ? j : 7 - j,
          p = ((a >> s) & 1) | (((b >> s) & 1) << 1);
        if (p) this.spr[x + j] = this.pal[16 + (k & 3) * 4 + p] | (k & 0x20 ? 64 : 0);
      }
    }
    this.spork = true;
  }
  compose(l, m) {
    const { line, spr, out } = this;
    if (m & 0x10 && this.spork) {
      this.spork = false;
      for (let i = m & 4 ? 0 : 8; i < 256; i++) {
        const t = spr[i];
        if (!(t & 128) && (!(t & 64) || line[i] & 64)) line[i] = t;
      }
    }
    const e = m >> 5,
      and = (m & 0x18 && m & 1 ? 0x30 : 0xff) & (e === 7 || !e ? 0x3f : 0xff),
      or = e === 7 ? 0xc0 : e ? 0x40 : 0x80;
    for (let i = 0; i < 256; i++) out[l * 256 + i] = (line[i] & and) | or;
  }
}
