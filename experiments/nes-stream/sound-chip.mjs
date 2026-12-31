// SPDX-License-Identifier: GPL-2.0-or-later
const W1 = [
    0, 11, 23, 34, 45, 56, 67, 77, 87, 97, 107, 116, 125, 134, 143, 152, 160, 169, 177, 185, 193, 200, 208, 215, 222, 230, 237,
    243, 250, 257, 263, 270,
  ],
  W2 = [
    0, 6, 13, 20, 27, 33, 40, 46, 53, 59, 66, 72, 78, 85, 91, 97, 103, 109, 115, 121, 127, 133, 138, 144, 150, 156, 161, 167, 172,
    178, 183, 189, 194, 200, 205, 210, 216, 221, 226, 231, 236, 241, 246, 251, 256, 261, 266, 271, 276, 280, 285, 290, 295, 299,
    304, 309, 313, 318, 322, 327, 331, 335, 340, 344, 349, 353, 357, 361, 366, 370, 374, 378, 382, 386, 390, 394, 398, 402, 406,
    410, 414, 418, 422, 426, 430, 433, 437, 441, 445, 448, 452, 456, 459, 463, 467, 470, 474, 477, 481, 484, 488, 491, 495, 498,
    501, 505, 508, 511, 515, 518, 521, 525, 528, 531, 534, 537, 541, 544, 547, 550, 553, 556, 559, 562, 565, 568, 571, 574, 577,
    580, 583, 586, 589, 592, 595, 598, 600, 603, 606, 609, 612, 614, 617, 620, 623, 625, 628, 631, 633, 636, 639, 641, 644, 647,
    649, 652, 654, 657, 659, 662, 664, 667, 669, 672, 674, 677, 679, 682, 684, 686, 689, 691, 694, 696, 698, 701, 703, 705, 708,
    710, 712, 714, 717, 719, 721, 723, 726, 728, 730, 732, 734, 737, 739, 741, 743, 745, 747, 749, 751, 754, 756, 758, 760,
  ];
// NES sound chip, NTSC, 48 kHz. Follows the mixing steps of FCEUmm's default quality, so the two can be compared sample by sample.
const LEN = [
    10, 254, 20, 2, 40, 4, 80, 6, 160, 8, 60, 10, 14, 12, 26, 14, 12, 16, 24, 18, 48, 20, 96, 22, 192, 24, 72, 26, 16, 28, 32, 30,
  ],
  NOISE = [4, 8, 16, 32, 64, 96, 128, 160, 202, 254, 380, 508, 762, 1016, 2034, 4068],
  DMC = [428, 380, 340, 320, 286, 254, 226, 214, 190, 160, 142, 128, 106, 84, 72, 54],
  DUTY = [1, 2, 4, 6];
const RATE = 48000,
  INC = Math.floor((131072 * 19687500) / (11 * 16 * RATE)),
  TS = Math.floor(Math.floor((19687500 * 65536) / 11) / (RATE * 16)),
  FH = 14915 * 24,
  M1 = Math.floor((94 << 16) / RATE),
  M2 = Math.floor((24 << 16) / RATE),
  VM = Math.floor(Math.floor(((256 << 16) * 3) / 4) / 100) * 2;
const steps = (a, i) => (!i ? -1 : a <= 0 ? 1 : Math.floor((a - 1) / i) + 1),
  fl = x => Math.floor(x / 65536);
export class SoundChip {
  constructor(volume = 256) {
    Object.assign(this, {
      volume,
      p: new Uint8Array(32),
      wave: new Float64Array(2600),
      sq: [Math.floor((2048 * 131072) / INC), Math.floor((2048 * 131072) / INC)],
      duty: [0, 0],
      swOn: [0, 0],
      f: [0, 0],
      swC: [0, 0],
      swR: [0, 0],
      len: [0, 0, 0, 0],
      env: [0, 1, 2].map(() => ({ s: 0, m: 0, c: 0, v: 0, r: 0 })),
      en: 0,
      tc: 0,
      tm: 0,
      ts: 0,
      tout: 0,
      ta: 0,
      na: 0,
      reg: 0x4000,
      fc: 0,
      fh: FH,
      irq: 1,
      off: 0,
      bc: [0, 0],
      now: 0,
      a1: 0,
      a2: 0,
      dac: 0,
      dacc: 1,
      dper: 428,
      dbit: 0,
      dadr: 0,
      dsz: 0,
      left: 0,
      dsh: 0,
      dma: -1,
      play: false,
      dfmt: 0,
      data: [],
    });
  }
  add(v, n, x) {
    while (n > 0) {
      const c = Math.min(16 - (v & 15), n);
      this.wave[v >> 4] += x * c;
      v += c;
      n -= c;
    }
  }
  end() {
    return Math.floor(((this.now + this.off) * 65536) / TS);
  }
  squares() {
    let v = this.bc[0];
    const e = this.end();
    if (e <= v) return;
    this.bc[0] = e;
    const t = [],
      inc = [],
      fr = [];
    for (let x = 0; x < 2; x++) {
      const f = this.f[x],
        s = this.p[x * 4 + 1],
        E = this.env[x];
      const ok = f >= 8 && f <= 0x7ff && this.len[x] && (s & 8 || !(((f >> (s & 7)) + f) & 0x800));
      inc[x] = ok ? INC : 0;
      const a = ok ? (E.m & 1 ? E.s : E.v) : 0,
        d = DUTY[this.p[x * 4] >> 6];
      t[x] = y => (y < d ? a : 0);
      fr[x] = (f + 1) * 2 * 131072;
    }
    const mix = () => W1[t[0](this.duty[0]) + t[1](this.duty[1])];
    let o = mix();
    if (!inc[0] && !inc[1]) return;
    while (v < e) {
      let n = e - v;
      for (let x = 0; x < 2; x++) {
        const k = steps(this.sq[x], inc[x]);
        if (k >= 0 && k < n) n = k;
      }
      this.add(v, n, o);
      v += n;
      for (let x = 0; x < 2; x++) this.sq[x] -= n * inc[x];
      for (let x = 0; x < 2; x++)
        if (this.sq[x] <= 0) {
          do {
            this.sq[x] += fr[x];
            this.duty[x] = (this.duty[x] + 1) & 7;
          } while (this.sq[x] <= 0);
          o = mix();
        }
    }
  }
  rest() {
    let v = this.bc[1];
    const e = this.end();
    if (e <= v) return;
    this.bc[1] = e;
    const per = (this.p[10] | ((this.p[11] & 7) << 8)) + 1,
      E = this.env[2];
    const it = this.len[2] && this.tc && per > 4 ? INC : 0,
      ni = this.len[3] ? INC : 0,
      amp = ni ? (E.m & 1 ? E.s : E.v) * 2 : 0,
      sh = this.p[14] & 128 ? 8 : 13;
    let no = (this.reg >> 14) & 1 ? 0 : amp;
    const mix = () => W2[Math.min(202, this.tout + no + this.dac)];
    let o = mix();
    while (v < e) {
      let n = e - v,
        k = steps(this.ta, it);
      if (k >= 0 && k < n) n = k;
      k = steps(this.na, ni);
      if (k >= 0 && k < n) n = k;
      this.add(v, n, o);
      v += n;
      this.ta -= n * it;
      this.na -= n * ni;
      if (it && this.ta <= 0) {
        do {
          this.ta += per * 131072;
          this.ts = (this.ts + 1) & 31;
        } while (this.ta <= 0);
        this.tout = ((this.ts & 15) ^ (this.ts & 16 ? 0 : 15)) * 3;
        o = mix();
      }
      if (ni && this.na <= 0) {
        do {
          this.na += NOISE[this.p[14] & 15] * 131072;
          const r = this.reg;
          this.reg = ((r << 1) + (((r >> sh) ^ (r >> 14)) & 1)) & 0x7fff;
        } while (this.na <= 0);
        no = (this.reg >> 14) & 1 ? 0 : amp;
        o = mix();
      }
    }
  }
  sequence() {
    if (this.fc === 3 && this.irq & 2) this.fh += FH;
    const p = this.p,
      len = this.len;
    this.squares();
    this.rest();
    if (!(this.fc & 1)) {
      if (!(p[8] & 128) && len[2]) len[2]--;
      if (!(p[12] & 32) && len[3]) len[3]--;
      for (let x = 0; x < 2; x++) {
        const s = p[x * 4 + 1];
        if (!(p[x * 4] & 32) && len[x]) len[x]--;
        if (this.swC[x] > 0) this.swC[x]--;
        if (this.swC[x] <= 0) {
          const n = s & 7;
          if (this.swOn[x] && n && this.f[x] >= 8) {
            const m = this.f[x] >> n;
            if (s & 8) this.f[x] -= m + (x ^ 1);
            else if (m + this.f[x] < 0x800) this.f[x] += m;
          }
          this.swC[x] = ((s >> 4) & 7) + 1;
        }
        if (this.swR[x]) {
          this.swC[x] = ((s >> 4) & 7) + 1;
          this.swR[x] = 0;
        }
      }
    }
    if (this.tm) this.tc = p[8] & 127;
    else if (this.tc) this.tc--;
    if (!(p[8] & 128)) this.tm = 0;
    for (const E of this.env) {
      if (E.r) {
        E.v = 15;
        E.c = E.s + 1;
        E.r = 0;
        continue;
      }
      if (E.c > 0) E.c--;
      if (!E.c) {
        E.c = E.s + 1;
        if (E.v || E.m & 2) E.v = (E.v - 1) & 15;
      }
    }
    this.fc = (this.fc + 1) & 3;
  }
  hook(c) {
    this.fh -= c * 48;
    if (!this.given && this.fh <= 0) {
      this.sequence();
      this.fh += FH;
    }
    const dma = () => {
      if (this.left && this.dma < 0) {
        this.dma = this.data.shift() ?? 0;
        if (!--this.left && this.dfmt & 64) this.left = (this.dsz << 4) + 1;
      }
    };
    dma();
    this.dacc -= c;
    while (this.dacc <= 0) {
      if (this.play) {
        this.rest();
        const v = this.dac + ((this.dsh & 1) << 2) - 2;
        if (v >= 0 && v < 128) this.dac = v;
      }
      this.dacc += this.dper;
      this.dbit = (this.dbit + 1) & 7;
      this.dsh >>= 1;
      if (!this.dbit) {
        this.play = this.dma >= 0;
        if (this.play) {
          this.dsh = this.dma;
          this.dma = -1;
        }
      }
    }
  }
  to(t) {
    for (;;) {
      if (this.left && this.dma < 0) this.hook(0);
      let n = this.given ? 1e9 : Math.max(0, Math.ceil(this.fh / 48));
      if (this.left || this.dma >= 0 || this.play) n = Math.min(n, Math.max(0, this.dacc));
      const s = Math.min(n, t - this.now);
      if (this.now + s >= t && s < n) {
        this.now = t;
        this.fh -= s * 48;
        this.dacc -= s;
        return;
      }
      this.now += s;
      this.hook(s);
      if (this.now >= t) return;
    }
  }
  write(r, v) {
    const { p, len, env } = this,
      x = (r >> 2) & 1;
    if (r < 8) {
      this.squares();
      const k = r & 3;
      if (!k) {
        env[x].m = (v >> 4) & 3;
        env[x].s = v & 15;
      } else if (k === 1) {
        this.swR[x] = 1;
        this.swOn[x] = v & 128;
      } else if (k === 2) this.f[x] = (this.f[x] & 0xff00) | v;
      else {
        if ((this.en >> x) & 1) len[x] = LEN[v >> 3];
        this.f[x] = (this.f[x] & 255) | ((v & 7) << 8);
        this.duty[x] = 7;
        env[x].r = 1;
      }
      p[r] = v;
    } else if (r < 16) {
      if (r !== 8 && r !== 9 && r !== 13) this.rest();
      if (r === 11) {
        if (this.en & 4) len[2] = LEN[v >> 3];
        this.tm = 1;
      }
      if (r === 12) {
        env[2].m = (v >> 4) & 3;
        env[2].s = v & 15;
      }
      if (r === 15) {
        if (this.en & 8) len[3] = LEN[v >> 3];
        env[2].r = 1;
      }
      p[r] = v;
    } else if (r === 16) {
      this.rest();
      this.dper = DMC[v & 15];
      this.dfmt = v;
    } else if (r === 17) {
      this.rest();
      this.dac = v & 127;
    } else if (r === 18) this.dadr = v;
    else if (r === 19) this.dsz = v;
    else if (r === 21) {
      this.squares();
      this.rest();
      for (let i = 0; i < 4; i++) if (!((v >> i) & 1)) len[i] = 0;
      if (v & 16) {
        if (!this.left) this.left = (this.dsz << 4) + 1;
      } else this.left = 0;
      this.en = v & 31;
    } else if (r === 23) {
      this.fc = 0;
      this.irq = v >> 6;
      if (v & 128) this.sequence();
      this.fh = FH;
    }
  }
  // One frame of [cycle, register, value] and its length in cycles.
  frame(ev, total) {
    for (const [t, r, v] of ev) {
      this.to(t);
      if (r === 32) {
        if (this.given) {
          this.sequence();
          this.fh += FH;
        }
      } else this.write(r, v);
    }
    this.to(total);
    if (!total) return new Int16Array(0);
    this.squares();
    this.rest();
    const e = this.end(),
      n = e >> 4,
      out = new Int16Array(n),
      w = this.wave;
    for (let i = 0; i < n; i++) {
      const q = w[i] * VM;
      w[i] = 0;
      this.a1 += fl((q - this.a1) * M1 + 32768);
      this.a2 += fl((q - this.a1 - this.a2) * M2 + 32768);
      out[i] = Math.max(-32768, Math.min(32767, Math.floor(((this.a1 - q + this.a2) * this.volume + 8388608) / 16777216)));
    }
    if (e & 15 && n) w[0] = w[n];
    w[n] = 0;
    this.bc = [e & 15, e & 15];
    this.off = Math.floor((TS * (e & 15)) / 65536);
    this.now = 0;
    return out;
  }
}
