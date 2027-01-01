// SPDX-License-Identifier: GPL-2.0-or-later
// Any program that paints its own screen: VGA, EGA, or an interpreter's picture. Runs on the server only.
export const setup = ({ width, height, planes = 1, sound }) => ({
  size: [width, height], page: [1, 1], pages: 1, block: 1, depth: 4, banks: 1, sprites: 0, palette: 256, surfaces: Array.from({ length: planes }, () => [width, height]),
  // Six bits a channel, as in the VGA palette.
  colors: Int32Array.from({ length: 262144 }, (_, c) => { const up = v => (v << 2) | (v >> 4); return (up(c >> 12) << 16) | (up((c >> 6) & 63) << 8) | up(c & 63); }),
  ...sound,
});
const S = 256;
export const SEE = 255;
export class ScreenTranslator {
  stats = { frames: 0, patched: 0, pixels: 0, worst: 0, split: 0 };
  /** memory: { pitch, length } when the program scrolls by moving through video memory. Otherwise the screen itself is the surface. */
  constructor({ Engine, Encoder, quantize, repaint, follow, memory, ...o }) {
    this.setup = setup(o); this.memory = memory;
    if (memory) this.setup.surfaces = [[memory.pitch, Math.ceil(memory.length / memory.pitch)]];
    this.view = new Engine(this.setup); this.view.raw = true; this.encoder = new Encoder({ depth: 4 }); this.repaint = repaint; this.follow = follow; this.quantize = quantize;
    if (memory) this.kept = new Uint16Array(this.view.surfaces[0].b.length);
  }
  /** lines: a background color for each line, shown wherever a pixel is SEE. */
  /** pixels: one color number each. palette: 256 numbers of 18 bits. vga: where the screen starts in memory. extras and sound travel along. */
  frame(pixels, palette, extras = [], { sound, notes, vga, lines } = {}) {
    const { view } = this, [w, h] = this.setup.size, group = [...extras], colors = [];
    palette.forEach((v, i) => { if (v === view.palette[i]) return; const p = colors.at(-1); if (p && i - (p.at + p.data.length) < 2) { while (p.at + p.data.length <= i) p.data.push(palette[p.at + p.data.length]); } else colors.push({ k: 'palette', at: i, data: [v] }); });
    group.push(...colors);
    let list;
    const layer = (y0, y1, at, wrap) => ['sheet', 0, 0, y0, y1, (at % (this.memory?.pitch ?? w)) * S, Math.floor(at / (this.memory?.pitch ?? w)) * S, S, 0, 0, S, wrap, lines ? SEE : -1, 0, 0, 0];
    if (this.memory && vga) {
      this.kept.set(vga.memory);
      const split = Math.min(h, vga.split);
      list = [layer(0, split, vga.start, this.memory.length)]; if (split < h) list.push(layer(split, h, 0, this.memory.length));
    } else list = [layer(0, h, 0, 0)];
    if (lines) { const back = []; lines.forEach((c, l) => { const p = back.at(-1); if (p?.[3] === c) p[2]++; else back.push(['fill', l, l + 1, c]); }); list.unshift(...back); }
    let e = this.repaint(view.surfaces, 0, this.memory ? this.kept : pixels);
    // With a plain background, whole things can be followed as they move, and squares do for what is left. Send whatever is smallest.
    if (e && lines && this.follow) {
      const f = this.follow(view.surfaces, 0, pixels, SEE), size = x => this.encoder.frame({ groups: [[x]] }, false).length;
      if (f.copies.length) { let least = size(e); for (const x of [f, this.repaint(view.surfaces, 0, pixels, 0, h, f.copies)]) { const n = size(x); if (n < least) { least = n; e = x; } } }
    }
    if (e) group.push(e);
    list = this.quantize(list, 1, w, h);
    view.draw([group], list);
    const color = i => (lines && pixels[i] === SEE ? lines[(i / w) | 0] : palette[pixels[i]]), patches = [], { b } = view.g, s = this.stats; let bad = 0;
    for (let i = 0; i < pixels.length; i++) if (b[i] !== view.colors[color(i)]) { bad++; const c = color(i), p = patches.at(-1); if (p && i - (p[0] + p[1].length) < 3) { while (p[0] + p[1].length <= i) p[1].push(color(p[0] + p[1].length)); } else patches.push([i, [c]]); }
    s.frames++; s.pixels += bad; s.worst = Math.max(s.worst, bad); if (bad) s.patched++;
    return this.encoder.frame({ groups: [group], list, patches, sound, notes });
  }
}
/**
 * Where v86 keeps the picture, for TAF-DOS. v86 cuts the screen into layers of one long picture as wide as the scroll area.
 * Call this with the layers of the frame just captured. Returns null when the program does not scroll through memory.
 */
export function memoryOf(vga, layers) {
  const pitch = vga.virtual_width, first = layers?.find(l => l.screen_y === 0);
  if (!first || vga.svga_enabled || pitch <= vga.screen_width) return null;
  const next = layers.find(l => l.screen_y > 0 && l.screen_y !== first.screen_y);
  return { memory: vga.pixel_buffer, length: vga.pixel_buffer.length, pitch, start: first.buffer_y * pitch - first.screen_x, split: next ? next.screen_y : 65535 };
}
