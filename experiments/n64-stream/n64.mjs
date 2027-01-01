// Host-side prediction only. The final RGBA5551 scanout is authoritative.
import { Encoder, ShapeCoder, Shapes, quantize, repaint } from '@lowtolerance/rbi';
import { Out } from '@lowtolerance/rbi/wire';

const expand = x => (x << 3) | (x >> 2);
const rgb = p => (expand(p & 31) << 16) | (expand(p >> 5 & 31) << 8) | expand(p >> 10);
const pack = p => (p >>> 11) | ((p >>> 1) & 992) | ((p & 62) << 9);
const sign14 = x => x << 18 >> 18;
const edge = x => (x << 4 >> 4) / 65536;
const power = n => 2 ** Math.ceil(Math.log2(n));

// Reconstruct screen vertices from the two short edges and the long edge.
// Coverage, depth, blending, textures and the combiner remain emulator work.
function triangle(words, i, op, color) {
  const top = sign14(words[i+1]) / 4, mid = sign14(words[i+1] >>> 16) / 4;
  const end = sign14(words[i]) / 4;
  if (end <= top || mid < top || end < mid) return;
  const x = edge(words[i+4]), slope = edge(words[i+5]);
  const xy = [x, top, edge(words[i+2]), mid, x + slope * (end - Math.floor(top)), end].map(Math.round);
  if (xy.some(v => v < -1024 || v > 1023)) return;
  const l = [3], rest = [];
  if (op & 4) {
    l.push(...Array(12).fill(0), 1);
    // Shade coefficients split the upper and lower halves of RGBA across words.
    for (let v = 0; v < 6; v += 2) {
      const dy = xy[v+1] - Math.floor(top), dx = xy[v] - x - slope * dy;
      for (let c = 0; c < 3; c++) {
        const coeff = offset => {
          const j = i + 8 + offset + (c >> 1), shift = c & 1 ? 0 : 16;
          return (((words[j] >>> shift) << 16) | ((words[j+4] >>> shift) & 65535)) / 65536;
        };
        rest.push(Math.max(0, Math.min(255, Math.round(coeff(0) + dx * coeff(2) + dy * coeff(8)))));
      }
    }
  } else rest.push(color >>> 24, color >>> 16 & 255, color >>> 8 & 255);
  return { l, rest, xy };
}

function predict(words, state, width, height, origin) {
  const shapes = [];
  let skipped = 0, budget = 16 * width * height;
  for (let i = 0; i < words.length;) {
    const a = words[i], b = words[i+1], op = a >>> 24 & 63;
    const tri = op >= 8 && op <= 15;
    const n = tri ? 8 + (op & 4 ? 16 : 0) + (op & 2 ? 16 : 0) + (op & 1 ? 4 : 0)
      : op === 36 || op === 37 ? 4 : 2;
    if (i + n > words.length) throw RangeError('Truncated RDP command at word ' + i);
    if (op === 63) {
      state.address = b & 0x3ffffff;
      state.compatible = (a >>> 19 & 31) === 2 && (a & 1023) + 1 === width;
    } else if (op === 55) state.fill = b;
    else if (op === 58) state.primitive = b;
    else if (op === 47) state.cycle = a >>> 20 & 3;
    else if (op === 45) state.clip = [a >>> 14 & 1023, a >>> 2 & 1023, b >>> 14 & 1023, b >>> 2 & 1023];
    else if (tri || op === 54) {
      const [left, top, right, bottom] = state.clip;
      let shape;
      if (state.compatible && state.address === origin && shapes.length < 4096 && budget > 0) {
        if (tri) shape = triangle(words, i, op, state.primitive);
        else if (state.cycle === 3 && (state.fill >>> 16) === (state.fill & 65535)) {
          const x = Math.max(left, b >>> 14 & 1023), y = Math.max(top, b >>> 2 & 1023);
          const w = Math.min(width, right, (a >>> 14 & 1023) + 1) - x;
          const h = Math.min(height, bottom, (a >>> 2 & 1023) + 1) - y;
          if (w > 0 && h > 0) shape = { l: [0], rest: [pack(state.fill & 65535)], xy: [x,y,w,h] };
        }
      }
      if (shape) {
        const [x,y,u,v,s,t] = shape.xy;
        budget -= tri ? (1 + Math.max(x,u,s) - Math.min(x,u,s)) * (1 + Math.max(y,v,t) - Math.min(y,v,t)) : u*v;
        shapes.push(shape);
      } else skipped++;
    } else if (op === 36 || op === 37) skipped++;
    i += n;
  }
  return { shapes, skipped };
}

export class N64Stream {
  constructor(width = 320, height = 240) {
    if (![width, height].every(n => Number.isInteger(n) && n > 0 && n <= 1024)) throw RangeError('Bad dimensions');
    const w = power(width), h = power(height);
    this.setup = { size: [width,height], surfaces: [[w,h]], colors: Array.from({ length: 32768 }, (_,i) => rgb(i)) };
    this.surface = { w, h, b: new Uint16Array(w*h) };
    this.state = { clip: [0,0,width,height], primitive: 0, fill: 0 };
    this.encoder = new Encoder();
    this.coder = new ShapeCoder();
    this.list = quantize([['sheet',0,-1,0,height,0,0,256,0,0,256,1,-1,0,0,0]], 1, width, height);
  }

  frame({ words = new Uint32Array(), origin = 0, pixels }) {
    const [width,height] = this.setup.size;
    if (!(words instanceof Uint32Array) || words.length > 1048576 ||
        !(pixels instanceof Uint16Array) || pixels.length !== width * height ||
        !Number.isInteger(origin) || origin < 0 || origin > 0x3ffffff) throw RangeError('Bad RDP frame');
    const state = { ...this.state };
    const { shapes, skipped } = predict(words, state, width, height, origin);
    const s = this.surface, want = new Uint16Array(s.b.length);
    for (let y = 0, i = 0; y < height; y++)
      for (let x = 0; x < width; x++) want[y*s.w+x] = pack(pixels[i++]);

    const encode = (edits, commit = false) => this.encoder.frame({ groups: [edits.filter(Boolean)], list: this.list }, commit);
    const direct = [repaint([s], 0, want, 0, height)];
    const baseline = encode(direct).length;
    let selected = direct, mismatches = null;
    if (shapes.length && direct[0]) {
      // Trial runs must not advance either side's dictionary if paint wins.
      const coder = Object.assign(new ShapeCoder(), structuredClone(this.coder));
      const out = new Out(), list = coder.write(out, shapes);
      const temp = { ...s, b: s.b.slice() };
      new Shapes(temp).draw(list);
      mismatches = 0;
      for (let i = 0; i < want.length; i++) if (temp.b[i] !== want[i]) mismatches++;
      // Include padding in repairs: a triangle can extend outside the viewport.
      const candidate = [{ k: 'shapes', at: 0, bytes: out.b }, repaint([temp], 0, want)];
      if (encode(candidate).length < baseline) {
        selected = candidate;
        this.coder = coder;
      }
    }
    const packet = encode(selected, true);
    s.b = want;
    this.state = state;
    return { packet, baseline, predicted: shapes.length, skipped, mismatches, usedShapes: selected !== direct };
  }
}
