// A pixel surface for TAF, from TAF-DOOM, changed to take 16-bit pixels: 5 bits red, 6 green, 5 blue.
//
// A cell holds one character and two colors. Each cell's pixels are sorted into two groups, and it
// gets the block character and the two average colors that fit them best. Cells that already look
// right are left alone, so the screen's diff sends only what a viewer could notice.
//
// Old consoles hide sprites on every other frame to show more of them, and count on a slow screen to
// blend the two. A terminal that shows every second frame would lose them, so draw() can blend.
import { rgb, isRGB } from '@lowtolerance/taf/term/screen';

const QUADRANTS = [...' ▘▝▀▖▌▞▛▗▚▐▜▄▙▟█'];
const SEXTANTS = Array.from({ length: 64 }, (_, k) => k === 0 ? ' ' : k === 63 ? '█' : k === 21 ? '▌' : k === 42 ? '▐' :
  String.fromCodePoint(0x1fb00 + k - 1 - (k > 21) - (k > 42)));
// across and down: parts in a cell. Bit 0 is the top left part, then across, then down.
const SHAPES = {
  half: { across: 1, down: 2, chars: [' ', '▀', '▄', '█'] },
  quadrant: { across: 2, down: 2, chars: QUADRANTS },
  sextant: { across: 2, down: 3, chars: SEXTANTS },
};
export const BLOCKS = Object.keys(SHAPES);

/** How much detail to give up for speed. tolerance: color error a cell may keep. step: color rounding. */
export const QUALITY = [
  { tolerance: 0, step: 1 }, { tolerance: 7, step: 4 }, { tolerance: 13, step: 8 }, { tolerance: 22, step: 12 }, { tolerance: 34, step: 20 },
];

// ---- classic terminals: 16 colors, 8 backgrounds, and shading with ░▒▓ ----
const VGA = [[0, 0, 0], [170, 0, 0], [0, 170, 0], [170, 85, 0], [0, 0, 170], [170, 0, 170], [0, 170, 170], [170, 170, 170],
  [85, 85, 85], [255, 85, 85], [85, 255, 85], [255, 255, 85], [85, 85, 255], [255, 85, 255], [85, 255, 255], [255, 255, 255]];
const apart = (r, g, b, c) => 3 * (r - c[0]) ** 2 + 5 * (g - c[1]) ** 2 + 2 * (b - c[2]) ** 2;
let classic;
function classicTable() { // 4096 colors -> the closest character and color pair
  if (classic) return classic;
  const mixes = [];
  for (let bg = 0; bg < 8; bg++) for (let fg = 0; fg < 16; fg++) for (const [ch, part] of [['█', 1], ['▓', 0.7], ['▒', 0.45], ['░', 0.22]]) {
    if (part === 1 ? bg : fg === bg) continue;
    const spread = part === 1 ? 0 : apart(...VGA[fg], VGA[bg]) * 0.035; // prefer colors that blend
    mixes.push({ ch, fg, bg, c: VGA[fg].map((v, i) => Math.sqrt(v * v * part + VGA[bg][i] ** 2 * (1 - part))), spread });
  }
  const pick = (list, r, g, b) => { let best, least = Infinity; for (const m of list) { const e = apart(r, g, b, m.c) + m.spread; if (e < least) { least = e; best = m; } } return best; };
  const solid = VGA.map((c, i) => ({ fg: i, c, spread: 0 }));
  classic = Array.from({ length: 4096 }, (_, i) => {
    const c = [i >> 8, i >> 4 & 15, i & 15].map(v => v * 17);
    return { mix: pick(mixes, ...c), any: pick(solid, ...c).fg, dark: pick(solid.slice(0, 8), ...c).fg };
  });
  return classic;
}

// At most 32 KiB per surface: one CHIP-8 frame pair. Larger pictures
// go directly to the sampler. Cores routinely overwrite the same buffers.
const SAMPLE_BYTES = 32 * 1024;
function equalPixels(a, b) {
  if (!a || !b) return !a && !b;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}
function remember(pixels, copy) {
  if (copy?.length !== pixels.length) return pixels.slice();
  copy.set(pixels);
  return copy;
}

export class PixelSurface {
  #source;
  #key; #xs; #ys; #n = 0; #r; #g; #b; #mask; #fg; #bg; #five = new Float32Array(32); #six = new Float32Array(64); #gamma;

  /** Work everything out again on the next draw. */
  reset() { this.#key = ''; this.#source = undefined; }

  #layout(crop, sw, sh, shape, classic) {
    const { x, y, w, h } = crop, key = [x, y, w, h, sw, sh, shape.chars.length, classic].join();
    if (key === this.#key) return;
    this.#key = key;
    this.#source = undefined;
    const edges = (n, from, of) => Int32Array.from({ length: n + 1 }, (_, i) => from + Math.round(i * of / n));
    this.#xs = edges(sw * shape.across, x, w); this.#ys = edges(sh * shape.down, y, h);
    this.#n = sw * sh;
    const parts = this.#n * shape.across * shape.down;
    this.#r = new Float32Array(parts); this.#g = new Float32Array(parts); this.#b = new Float32Array(parts);
    this.#mask = new Int16Array(this.#n).fill(-1); this.#fg = new Int32Array(this.#n); this.#bg = new Int32Array(this.#n);
  }

  // Reuse only the linear-light samples. Always apply the current quality
  // and repaint the target, which can be another screen or behind a menu.
  #sameSource(pixels, before, pitch, width, height) {
    if (!(pixels instanceof Uint16Array) || (before && !(before instanceof Uint16Array)) ||
        pixels.byteLength + (before?.byteLength ?? 0) > SAMPLE_BYTES) {
      this.#source = undefined;
      return false;
    }
    const old = this.#source;
    if (old && old.pitch === pitch && old.width === width && old.height === height &&
        equalPixels(pixels, old.pixels) && equalPixels(before, old.before)) return true;
    this.#source = { pitch, width, height, pixels: remember(pixels, old?.pixels),
      before: before && remember(before, old?.before) };
    return false;
  }

  // Average each part's pixels as light, so dark scenes keep their glow.
  #sample(pixels, before, w, across, sw, sh, down) {
    const xs = this.#xs, ys = this.#ys, L5 = this.#five, L6 = this.#six, R = this.#r, G = this.#g, B = this.#b;
    const cols = sw * across, size = across * down;
    for (let j = 0; j < sh * down; j++) {
      const y0 = ys[j], y1 = Math.max(ys[j + 1], y0 + 1), cy = Math.floor(j / down) * sw, pj = (j % down) * across;
      for (let i = 0; i < cols; i++) {
        const x0 = xs[i], x1 = Math.max(xs[i + 1], x0 + 1);
        let r = 0, g = 0, b = 0;
        for (let y = y0; y < y1; y++) for (let at = y * w + x0, end = y * w + x1; at < end; at++) {
          const c = pixels[at]; r += L5[c >> 11]; g += L6[c >> 5 & 63]; b += L5[c & 31];
          if (before) { const c = before[at]; r += L5[c >> 11]; g += L6[c >> 5 & 63]; b += L5[c & 31]; }
        }
        const n = (y1 - y0) * (x1 - x0) * (before ? 2 : 1), to = (cy + (across === 2 ? i >> 1 : i)) * size + pj + (across === 2 ? i & 1 : 0);
        R[to] = Math.sqrt(r / n); G[to] = Math.sqrt(g / n); B[to] = Math.sqrt(b / n);
      }
    }
  }

  /**
   * picture: { pixels, pitch, width, height }. before: the frame before it, to blend in.
   * crop: the part of the picture to show, { x, y, w, h }.
   * at: the cells to fill, { x, y, w, h }. Returns how many cells changed.
   */
  draw(screen, { pixels, pitch, width, height, before = null, crop = { x: 0, y: 0, w: width, h: height } }, at, { blocks = 'quadrant', classic = false, quality = 1, gamma = 1 } = {}) {
    const shape = SHAPES[classic ? 'half' : blocks] ?? SHAPES.quadrant, { across, down, chars } = shape, size = across * down;
    this.#layout(crop, at.w, at.h, shape, classic);
    if (gamma !== this.#gamma) {
      this.#gamma = gamma;
      this.#source = undefined;
      for (let i = 0; i < 32; i++) this.#five[i] = (255 * (i / 31) ** (1 / gamma)) ** 2;
      for (let i = 0; i < 64; i++) this.#six[i] = (255 * (i / 63) ** (1 / gamma)) ** 2;
    }
    if (!this.#sameSource(pixels, before, pitch, width, height))
      this.#sample(pixels, before, pitch, across, at.w, at.h, down);
    if (classic) return this.#classic(screen, at);
    const R = this.#r, G = this.#g, B = this.#b, M = this.#mask, F = this.#fg, K = this.#bg;
    const { tolerance, step } = QUALITY[Math.max(0, Math.min(QUALITY.length - 1, quality))];
    const keep = 3 * tolerance * tolerance, flat = 40 + keep;
    const round = v => Math.min(255, Math.round(v / step) * step);
    const near = (a, b) => ((a >> 16 & 255) - (b >> 16 & 255)) ** 2 + ((a >> 8 & 255) - (b >> 8 & 255)) ** 2 + ((a & 255) - (b & 255)) ** 2 <= keep;
    const full = (1 << size) - 1;
    let changed = 0, lastF = rgb(0, 0, 0), lastK = lastF; // the colors a terminal is already using
    for (let n = 0; n < this.#n; n++) {
      const p = n * size;
      // A solid tile must not inherit a nearby shade from the previous
      // cell (even across rows), or from a sprite in the previous frame.
      let solid = true;
      for (let i = 1; i < size; i++) {
        if (R[p+i] !== R[p] || G[p+i] !== G[p] || B[p+i] !== B[p]) { solid = false; break; }
      }
      if (solid) {
        const bg = rgb(Math.round(R[p]), Math.round(G[p]), Math.round(B[p]));
        if (M[n] !== 0 || K[n] !== bg) changed++;
        M[n] = 0; F[n] = lastF; K[n] = lastK = bg;
        screen.set(at.x + n % at.w, at.y + Math.floor(n / at.w), ' ', lastF, bg);
        continue;
      }
      if (keep && M[n] >= 0) { // does what is on screen still pass?
        const m = M[n], f = F[n], k = K[n];
        let ok = true;
        for (let i = 0; i < size && ok; i++) {
          const c = m >> i & 1 ? f : k;
          ok = (R[p + i] - (c >> 16 & 255)) ** 2 + (G[p + i] - (c >> 8 & 255)) ** 2 + (B[p + i] - (c & 255)) ** 2 <= keep;
        }
        if (ok) { screen.set(at.x + n % at.w, at.y + Math.floor(n / at.w), chars[m], m ? f : lastF, k); if (m) lastF = f; lastK = k; continue; }
      }
      // Start from the two parts that differ most, then sort the rest by which they are closer to.
      let a = 0, b = 0, far = -1;
      for (let i = 0; i < size; i++) for (let j = i + 1; j < size; j++) {
        const d = (R[p + i] - R[p + j]) ** 2 + (G[p + i] - G[p + j]) ** 2 + (B[p + i] - B[p + j]) ** 2;
        if (d > far) { far = d; a = i; b = j; }
      }
      let mask = 0;
      let r0 = 0, g0 = 0, b0 = 0, n0 = 0, r1 = 0, g1 = 0, b1 = 0, n1 = 0;
      for (let i = 0; i < size; i++) {
        const r = R[p + i], g = G[p + i], u = B[p + i];
        const first = far <= flat || (r - R[p + a]) ** 2 + (g - G[p + a]) ** 2 + (u - B[p + a]) ** 2 > (r - R[p + b]) ** 2 + (g - G[p + b]) ** 2 + (u - B[p + b]) ** 2;
        if (first) { r0 += r; g0 += g; b0 += u; n0++; } else { r1 += r; g1 += g; b1 += u; n1++; mask |= 1 << i; }
      }
      let bg = rgb(round(r0 / n0), round(g0 / n0), round(b0 / n0)), fg = n1 ? rgb(round(r1 / n1), round(g1 / n1), round(b1 / n1)) : bg;
      if (fg === bg) mask = 0;
      if (keep) { // repeat the colors in use where nobody could tell: most of a frame's bytes are color changes
        if (mask && !near(bg, lastK) && !near(fg, lastF) && (near(bg, lastF) || near(fg, lastK))) { [bg, fg] = [fg, bg]; mask ^= full; }
        if (near(bg, lastK)) bg = lastK;
        if (!mask || near(fg, lastF)) fg = lastF;
      }
      lastF = fg; lastK = bg;
      if (M[n] !== mask || F[n] !== fg || K[n] !== bg) { M[n] = mask; F[n] = fg; K[n] = bg; changed++; }
      screen.set(at.x + n % at.w, at.y + Math.floor(n / at.w), chars[mask], fg, bg);
    }
    return changed;
  }

  #classic(screen, at) {
    const table = classicTable(), R = this.#r, G = this.#g, B = this.#b;
    const look = (r, g, b) => table[Math.min(15, Math.round(r / 17)) << 8 | Math.min(15, Math.round(g / 17)) << 4 | Math.min(15, Math.round(b / 17))];
    for (let n = 0; n < this.#n; n++) {
      const t = 2 * n, u = t + 1, x = at.x + n % at.w, y = at.y + Math.floor(n / at.w);
      const gap = apart(R[t], G[t], B[t], [R[u], G[u], B[u]]);
      const { mix } = look((R[t] + R[u]) / 2, (G[t] + G[u]) / 2, (B[t] + B[u]) / 2);
      if (gap > 9000) { // the halves differ enough to be worth two solid colors
        const a = look(R[t], G[t], B[t]), b = look(R[u], G[u], B[u]);
        const up = apart(R[t], G[t], B[t], VGA[a.any]) + apart(R[u], G[u], B[u], VGA[b.dark]);
        const over = apart(R[t], G[t], B[t], VGA[a.dark]) + apart(R[u], G[u], B[u], VGA[b.any]);
        const blend = apart(R[t], G[t], B[t], mix.c) + apart(R[u], G[u], B[u], mix.c);
        if (Math.min(up, over) < blend) { screen.set(x, y, up <= over ? '▀' : '▄', up <= over ? a.any : b.any, up <= over ? b.dark : a.dark); continue; }
      }
      screen.set(x, y, mix.ch, mix.fg, mix.bg);
    }
    return this.#n;
  }
}

/** Darken cells already on the screen, to put text over a picture. */
export function dim(screen, x, y, w, h, by = 0.35) {
  const shade = c => isRGB(c) ? rgb((c >> 16 & 255) * by, (c >> 8 & 255) * by, (c & 255) * by) : c > 7 ? 8 : 0;
  for (let j = Math.max(0, y); j < Math.min(screen.rows, y + h); j++) for (let i = Math.max(0, x); i < Math.min(screen.cols, x + w); i++) {
    const { ch, fg, bg } = screen.get(i, j);
    screen.set(i, j, ch, shade(fg), shade(bg));
  }
}
