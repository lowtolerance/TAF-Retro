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

// An integer grid of source/destination overlaps. Rounded boundaries make
// a one-pixel stroke alternate between thick, thin and invisible as it moves.
// Upscaling uses the nearest source pixel (never sample beyond a crop).
function spans(n, from, length) {
  const start = new Int32Array(n), end = new Int32Array(n);
  const left = new Int32Array(n), right = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    const a = i * length, b = a + length;
    if (n >= length) {
      start[i] = from + Math.floor((a + length / 2) / n);
      end[i] = start[i] + 1;
      left[i] = right[i] = 1;
    } else {
      start[i] = from + Math.floor(a / n);
      end[i] = from + Math.ceil(b / n);
      left[i] = n - a % n;
      right[i] = b % n || n;
    }
  }
  return { start, end, left, right, whole: n, weight: n >= length ? 1 : length };
}

// Give thin light marks on dark fields and thin dark marks on light fields
// the same edge contrast. RMS of the complement is the dark counterpart
// of the light average. Uniform samples are unchanged.
function resolvePart(sum, squares, count) {
  const mean = sum / count, power = squares / count;
  const light = Math.sqrt(power);
  const dark = 255 - Math.sqrt(Math.max(0, 65025 - 510 * mean + power));
  return mean + 0.35 * (light + dark - 2 * mean);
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
    this.#xs = spans(sw * shape.across, x, w); this.#ys = spans(sh * shape.down, y, h);
    this.#n = sw * sh;
    const parts = this.#n * shape.across * shape.down;
    this.#r = new Float32Array(parts); this.#g = new Float32Array(parts); this.#b = new Float32Array(parts);
    this.#mask = new Int16Array(this.#n).fill(-1); this.#fg = new Int32Array(this.#n); this.#bg = new Int32Array(this.#n);
  }

  // Reuse only the sampled colors. Always apply the current quality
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

  // Average spatial coverage in display space. Squaring a bright field
  // before the average washes out fine dark outlines and small lettering.
  // Keep linear-light blending between frames for blinking console sprites.
  #sample(pixels, before, w, across, sw, sh, down) {
    const xs = this.#xs, ys = this.#ys, L5 = this.#five, L6 = this.#six, R = this.#r, G = this.#g, B = this.#b;
    const cols = sw * across, size = across * down, area = xs.weight * ys.weight;
    for (let j = 0; j < sh * down; j++) {
      const y0 = ys.start[j], y1 = ys.end[j], cy = Math.floor(j / down) * sw, pj = (j % down) * across;
      for (let i = 0; i < cols; i++) {
        const x0 = xs.start[i], x1 = xs.end[i];
        let r = 0, g = 0, b = 0, pr = 0, pg = 0, pb = 0;
        for (let y = y0; y < y1; y++) {
          const dy = y === y0 ? ys.left[j] : y === y1 - 1 ? ys.right[j] : ys.whole;
          for (let x = x0; x < x1; x++) {
            const weight = dy * (x === x0 ? xs.left[i] : x === x1 - 1 ? xs.right[i] : xs.whole);
            const at = y * w + x, c = pixels[at];
            let cr = L5[c >> 11], cg = L6[c >> 5 & 63], cb = L5[c & 31];
            if (before && before[at] !== c) {
              const prev = before[at];
              cr = Math.sqrt((cr * cr + L5[prev >> 11] ** 2) / 2);
              cg = Math.sqrt((cg * cg + L6[prev >> 5 & 63] ** 2) / 2);
              cb = Math.sqrt((cb * cb + L5[prev & 31] ** 2) / 2);
            }
            r += weight * cr; g += weight * cg; b += weight * cb;
            pr += weight * cr * cr; pg += weight * cg * cg; pb += weight * cb * cb;
          }
        }
        const to = (cy + (across === 2 ? i >> 1 : i)) * size + pj + (across === 2 ? i & 1 : 0);
        R[to] = resolvePart(r, pr, area);
        G[to] = resolvePart(g, pg, area);
        B[to] = resolvePart(b, pb, area);
      }
    }
  }

  /**
   * picture: { pixels, pitch, width, height }. before: the frame before it, to blend in.
   * crop: the part of the picture to show, { x, y, w, h }.
   * at: the cells to fill, { x, y, w, h }. Returns how many cells changed.
   */
  draw(screen, { pixels, pitch, width, height, before = null, crop = { x: 0, y: 0, w: width, h: height } }, at, { blocks = 'quadrant', classic = false, quality = 1, gamma = 1 } = {}) {
    const shape = SHAPES[classic ? 'quadrant' : blocks] ?? SHAPES.quadrant, { across, down, chars } = shape, size = across * down;
    this.#layout(crop, at.w, at.h, shape, classic);
    if (gamma !== this.#gamma) {
      this.#gamma = gamma;
      this.#source = undefined;
      for (let i = 0; i < 32; i++) this.#five[i] = 255 * (i / 31) ** (1 / gamma);
      for (let i = 0; i < 64; i++) this.#six[i] = 255 * (i / 63) ** (1 / gamma);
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
    // CP437 has no quadrant glyphs, but has both horizontal and vertical
    // splits. Score both against a shaded cell with the same VGA limits.
    for (let n = 0; n < this.#n; n++) {
      const p = 4 * n, x = at.x + n % at.w, y = at.y + Math.floor(n / at.w);
      const r = (R[p] + R[p+1] + R[p+2] + R[p+3]) / 4;
      const g = (G[p] + G[p+1] + G[p+2] + G[p+3]) / 4;
      const b = (B[p] + B[p+1] + B[p+2] + B[p+3]) / 4;
      const { mix } = look(r, g, b);
      let { ch, fg, bg } = mix, saving = 0;
      for (const side of [1, 2]) {
        const r0 = (R[p] + R[p+side]) / 2, g0 = (G[p] + G[p+side]) / 2, b0 = (B[p] + B[p+side]) / 2;
        const r1 = 2*r-r0, g1 = 2*g-g0, b1 = 2*b-b0;
        if (3*(r1-r0)**2 + 5*(g1-g0)**2 + 2*(b1-b0)**2 <= 9000) continue;
        const a = look(r0, g0, b0), c = look(r1, g1, b1);
        const front = apart(r0,g0,b0,VGA[a.any]) + apart(r1,g1,b1,VGA[c.dark]);
        const back = apart(r0,g0,b0,VGA[a.dark]) + apart(r1,g1,b1,VGA[c.any]);
        // Within-half variance cancels in the comparison to the same mix.
        const gain = apart(r0,g0,b0,mix.c) + apart(r1,g1,b1,mix.c) - Math.min(front, back);
        if (gain <= saving) continue;
        saving = gain;
        ch = side === 1 ? (front <= back ? '▀' : '▄') : (front <= back ? '▌' : '▐');
        fg = front <= back ? a.any : c.any;
        bg = front <= back ? c.dark : a.dark;
      }
      screen.set(x, y, ch, fg, bg);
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
