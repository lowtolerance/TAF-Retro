import { Scene } from './scene.mjs';
import { ObjectDraw } from './object-draw.mjs';
import { TextureCache } from './textures.mjs';
import { spans } from './spans.mjs';
// Host-side prediction only. The final RGBA5551 scanout is authoritative.
import { Encoder, encodeRgb15, ShapeCoder, Shapes, quantize, repaint } from '@lowtolerance/rbi';
import { Projector, triangleEdges } from './project.mjs';
import { DmaVoices, SampleBank } from './audio.mjs';
import { Out } from '@lowtolerance/rbi/wire';

const expand = x => (x << 3) | (x >> 2);
const rgb = p => (expand(p & 31) << 16) | (expand(p >> 5 & 31) << 8) | expand(p >> 10);
const pack = p => (p >>> 11) | ((p >>> 1) & 992) | ((p & 62) << 9);
const power = n => 2 ** Math.ceil(Math.log2(n));

// Reconstruct screen vertices from the two short edges and the long edge.
// Coverage, depth, blending, textures and the combiner remain emulator work.
function triangle(words, i, op, color) {
  const edges = triangleEdges(words, i);
  if (!edges) return;
  const { top, mid, end, x, slope, row, topX, midX, endX } = edges;
  const corners = [topX, top, midX, mid, endX, end];
  const xy = corners.map(Math.round);
  if (xy.some(v => v < -1024 || v > 1023)) return;
  const l = [3], rest = [];
  if (op & 4) {
    l.push(...Array(12).fill(0), 1);
    // Shade coefficients split the upper and lower halves of RGBA across words.
    for (let v = 0; v < 6; v += 2) {
      const dy = corners[v+1] - row, dx = corners[v] - x - slope * dy;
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
  const shapes = [], draws = [];
  const modes = { perspective:0, depth:0, combine:0, rectangles:0, loads:0 };
  state.tiles = [...(state.tiles ?? [])];
  state.tmem = new Map(state.tmem);
  function region(tile, x,y,r,b,signature) {
    if (!state.compatible || state.address!==origin || draws.length>=2048) return;
    x=Math.max(0,x); y=Math.max(0,y);
    const w=Math.min(r,width)-x, h=Math.min(b,height)-y;
    if (w<=0 || h<=0 || w*h<16 || w*h>16384) return;
    const desc=state.tiles[tile];
    const key=[state.tmem.get(desc?.base),desc?.id,state.combine,signature,w,h].join('/');
    draws.push({key,x,y,w,h});
  }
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
    else if (op === 47) {
      state.cycle = a >>> 20 & 3;
      state.perspective = !!(a & 0x80000);
      state.depth = !!(b & 0x30);
    } else if (op === 60) {
      state.combine = a + ':' + b;
      modes.combine++;
    } else if (op === 61) state.texture = b & 0x3ffffff;
    else if (op === 53) state.tiles[b>>>24&7] = {base:a&511,id:a+':'+b};
    else if (op === 51 || op === 52 || op === 48) {
      const tile=state.tiles[b>>>24&7];
      if (tile) state.tmem.set(tile.base,[state.texture,a,b].join(':'));
      modes.loads++;
    }
    else if (op === 45) state.clip = [a >>> 14 & 1023, a >>> 2 & 1023, b >>> 14 & 1023, b >>> 2 & 1023];
    else if (tri || op === 54) {
      const [left, top, right, bottom] = state.clip;
      if (tri && (op&2) && state.perspective) modes.perspective++;
      if (tri && (op&1) && state.depth) modes.depth++;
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
        // Angrylion has already done the perspective divide, depth test
        // and color combine. Try reusing the resolved projected region.
        if (tri && (op&2)) {
          const base=i+8+(op&4 ? 16 : 0);
          region(a>>>16&7,Math.min(x,u,s),Math.min(y,v,t),Math.max(x,u,s),Math.max(y,v,t),
            [u-x,v-y,s-x,t-y,words[base],words[base+1]].join(':'));
        }
        shapes.push(shape);
      } else skipped++;
    } else if (op === 36 || op === 37) {
      const extra=state.cycle>=2 ? 1 : 0;
      region(b>>>24&7,b>>>14&1023,b>>>2&1023,(a>>>14&1023)+extra,(a>>>2&1023)+extra,
        [op,words[i+2],words[i+3]].join(':'));
      modes.rectangles++;
    }
    i += n;
  }
  return { shapes, skipped, draws, modes };
}

export class N64Stream {
  constructor(width = 320, height = 240, { rate, live = false, mesh=false, rgb15=false, geo=false, forceGeo=false, stereo=false, profile=false, measure=true } = {}) {
    if (![width, height].every(n => Number.isInteger(n) && n > 0 && n <= 1024)) throw RangeError('Bad dimensions');
    const w = power(width), h = power(height);
    this.setup = { size: [width,height], surfaces: [[w,h]], colors: Array.from({ length: 32768 }, (_,i) => rgb(i)) };
    this.surface = { w, h, b: new Uint16Array(w*h) };
    this.state = { clip: [0,0,width,height], primitive: 0, fill: 0 };
    if (rgb15 && w*h<=262144) this.setup.rgb15=1;
    if(geo && width===320 && height===240){
      this.setup.geo=1;
      this.scene=new Scene();
      this.geometry=new ObjectDraw();
      this.forceGeo=forceGeo;
    }
    this.measure=measure;
    if (mesh) {
      this.setup.mesh=1;
      this.projector=new Projector();
      this.profile=profile;
    }
    if (rate) {
      this.setup.player = { rate, samples:stereo?2:1 };
      if(stereo)this.dmaBank=new DmaVoices();
      else this.bank = new SampleBank();
    }
    this.textures = new TextureCache();
    this.live = live;
    this.encoder = new Encoder();
    this.coder = new ShapeCoder();
    this.list = quantize([['sheet',0,-1,0,height,0,0,256,0,0,256,1,-1,0,0,0]], 1, width, height);
  }

  frame({ words = new Uint32Array(), origin = 0, pixels, primitives=[], displayHeight=240, offset=0, gamma=false, tasks, display=0, dma, stereo, pcm = new Int16Array() }) {
    const [width,height] = this.setup.size;
    if (!(words instanceof Uint32Array) || words.length > 1048576 ||
        !(pixels instanceof Uint16Array) || pixels.length !== width * height ||
        !Number.isInteger(origin) || origin < 0 || origin > 0x3ffffff) throw RangeError('Bad RDP frame');
    const state = { ...this.state };
    const { shapes, skipped, draws, modes } = predict(words, state, width, height, origin);
    const s = this.surface, want = new Uint16Array(s.b.length);
    for (let y = 0, i = 0; y < height; y++)
      for (let x = 0; x < width; x++) want[y*s.w+x] = pack(pixels[i++]);

    const scene=this.scene?.frame(tasks,display);
    const sound = this.dmaBank?.frame(stereo,dma) ?? this.bank?.frame(pcm);
    // Each alternative is compressed once. Rejecting it cannot change
    // either the sound history or the next packet's compression dictionary.
    const prepared = new Map();
    const encode = (edits, commit = false) => {
      if (!prepared.has(edits)) prepared.set(edits, this.encoder.prepare({
        notes:sound?.notes, groups:[edits.filter(Boolean).concat(sound?.edits ?? [])], list:this.list
      }));
      const trial=prepared.get(edits);
      return commit ? trial.commit() : trial.packet;
    };
    const direct = [this.live ? spans(s,want) : repaint([s], 0, want, 0, height)];
    const trial = shapes.length && direct[0] && (!this.live || (shapes.length <= 256 && direct[0].colors.length > 128));
    let baseline = trial || !this.live ? encode(direct).length : null;
    let selected = direct, mismatches = null;
    if (trial) {
      // Trial runs must not advance either side's dictionary if paint wins.
      const coder = Object.assign(new ShapeCoder(), structuredClone(this.coder));
      const out = new Out(), list = coder.write(out, shapes);
      const temp = { ...s, b: s.b.slice() };
      new Shapes(temp).draw(list);
      mismatches = 0;
      for (let i = 0; i < want.length; i++) if (temp.b[i] !== want[i]) mismatches++;
      // Include padding in repairs: a triangle can extend outside the viewport.
      const candidate = [{ k: 'shapes', at: 0, bytes: out.b }, this.live ? spans(temp,want) : repaint([temp], 0, want)];
      if (encode(candidate).length < baseline) {
        selected = candidate;
        this.coder = coder;
      }
    }
    let copies=0;
    const cached=this.textures.resolve(draws,s,want);
    if (cached.edit.copies.length && selected===direct) {
      const candidate=[cached.edit,spans({b:cached.b},want)];
      baseline ??= encode(direct).length;
      if (encode(candidate).length < baseline) {
        copies=cached.edit.copies.length;
        selected=candidate;
      }
    }
    // RGB15 starts at the last committed surface, including its padding.
    // Reject trials against the same prior dictionary, including audio.
    let rgb15Bytes=0;
    if (this.setup.rgb15 && !this.profile && selected===direct &&
        direct[0] && direct[0].colors.length>=256) {
      const data=encodeRgb15(s.b,want,s.w,s.h);
      const candidate=[{k:'rgb15',at:0,data}];
      baseline ??= encode(direct).length;
      if (encode(candidate).length<baseline) {
        selected=candidate;
        rgb15Bytes=data.length;
      }
    }
    let meshStats,trialMesh=false;
    if(this.projector && selected===direct && direct[0] && primitives.length) {
      const proposal=this.projector.trial(s,primitives,primitives[0].address,65536,displayHeight,offset,want,gamma);
      if(proposal){
        trialMesh=true;
        const {edit,temp,stats}=proposal;
        const correction=spans(temp,want);
        const candidate=[edit,correction];
        // In live profiling mode avoid compressing each frame three times.
        // In adaptive mode, skip expensive trials with no reduction in literals.
        const price=this.profile ? this.measure :
          !this.live || (correction?.colors.length??0)+16<direct[0].colors.length;
        if(price)baseline ??= encode(direct).length;
        const bytes=price ? encode(candidate).length : null;
        // Profiling deliberately sends some losing trials to qualify real client
        // rendering. The normal path only sends a trial if it saves bytes.
        if(this.profile || (price && bytes<baseline)) {
          let contributed=0;
          for(let i=0;i<want.length;i++)
            if(s.b[i]!==want[i] && temp.b[i]===want[i])contributed++;
          meshStats={...stats,contributed,extraBytes:price?bytes-baseline:0,priced:Number(price),
            repairPixels:correction?.colors.length??0, wins:Number(price && bytes<baseline)};
          selected=candidate;
          proposal.commit();
        }
      }
    }
    let geoStats,geoTrial=false;
    if(scene?.draws && direct[0] && (selected===direct || rgb15Bytes)){
      const proposal=this.geometry.trial(scene,primitives,s,want,displayHeight,gamma,this.forceGeo);
      if(proposal){
        geoTrial=true;
        const {edit,temp,stats}=proposal;
        const repair=rgb15Bytes?{k:'rgb15',at:0,data:encodeRgb15(temp.b,want,s.w,s.h)}:spans(temp,want);
        const candidate=[edit,repair];
        const price=!this.forceGeo||this.measure;
        if(price)baseline ??= encode(direct).length;
        const difference=price?encode(candidate).length-encode(selected).length:0;
        if(this.forceGeo||difference<0){
          let contributed=0,damaged=0;
          for(let i=0;i<want.length;i++){
            if(s.b[i]!==want[i] && temp.b[i]===want[i])contributed++;
            if(s.b[i]===want[i] && temp.b[i]!==want[i])damaged++;
          }
          if(rgb15Bytes)rgb15Bytes=repair.data.length;
          geoStats={...stats,contributed,damaged,priced:+price,wins:+(difference<0),extraBytes:difference};
          selected=candidate;
          proposal.commit();
        }
      }
    }
    const packet = encode(selected, true);
    s.b = want;
    this.state = state;
    const rawPaint=selected.reduce((n,e)=>n+(e?.colors?.byteLength??0),0);
    const rawMesh=selected[0]?.k==='mesh'?selected[0].commands.reduce((n,c)=>n+4*c.length,0):0;
    return { packet, taskStats:scene?.stats,geoStats,geoTrial,rgb15Bytes, meshStats, trialMesh, rawPaint, rawMesh, audioEvents:sound?.notes.events.length??0, baseline: baseline ?? packet.length, predicted: shapes.length, skipped, mismatches, usedShapes: selected[0]?.k === "shapes", copies, modes };
  }
}
