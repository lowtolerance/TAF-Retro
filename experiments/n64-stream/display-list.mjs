// Host-only F3DEX command inspection. The input is the emulator's word-swapped
// RDRAM as native Uint32s. All addresses inside this module are byte addresses.
// No command, pointer, or game memory is intended for transmission to clients.
const identity = () => [1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1];
const hi = w => w >> 16, lo = w => w << 16 >> 16;
const channel = (rgb,c) => rgb >> (16-8*c) & 255;
const transposeIndex = i => (i&3)*4 + (i>>2);

function matrixAt(words, p) {
  // N64 Mtx is stored for row vectors, with the integer and fractional halves
  // in separate 32-byte blocks. Transpose once for M * [x,y,z,1].
  const m = new Array(16);
  for(let i=0;i<8;i++) {
    const a=words[(p>>2)+i], b=words[(p>>2)+8+i];
    m[transposeIndex(i*2)] = hi(a)+(b>>>16)/65536;
    m[transposeIndex(i*2+1)] = lo(a)+(b&65535)/65536;
  }
  return m;
}
function multiply(a,b) {
  const out = new Array(16);
  for(let r=0;r<16;r+=4)for(let c=0;c<4;c++)
    out[r+c] = a[r]*b[c]+a[r+1]*b[4+c]+a[r+2]*b[8+c]+a[r+3]*b[12+c];
  return out;
}
function clip(v) {
  const {matrix:m,vertex:[x,y,z]}=v;
  return [0,4,8,12].map(r=>m[r]*x+m[r+1]*y+m[r+2]*z+m[r+3]);
}
function outside(v) {
  // CULLDL uses the four side planes and the eye plane. Per-primitive
  // depth clipping is separate from deciding whether to exit a display list.
  const [x,y,,w]=clip(v);
  return (x < -w) | (x > w)<<1 | (y < -w)<<2 | (y > w)<<3 |
    (w<0.01)<<4;
}
function lightVertex(normal, lights, n, model) {
  const base=lights[n]?.rgb ?? 0;
  const rgb=[channel(base,0),channel(base,1),channel(base,2)];
  const x=normal>>24, y=normal<<8>>24, z=normal<<16>>24;
  for(let i=0;i<n;i++) {
    const l=lights[i];
    if(!l)continue;
    const {dx,dy,dz}=l;
    const u=model[0]*dx+model[4]*dy+model[8]*dz;
    const v=model[1]*dx+model[5]*dy+model[9]*dz;
    const w=model[2]*dx+model[6]*dy+model[10]*dz;
    const dot=(x*u+y*v+z*w)/(127*(Math.hypot(u,v,w)||1));
    if(dot>0)for(let c=0;c<3;c++)rgb[c]+=dot*channel(l.rgb,c);
  }
  return rgb.reduce((color,c)=>(color<<8)|Math.min(255,Math.round(c)),0);
}

const F3DEX = {mtx:1,mem:3,vtx:4,dl:6,ucode:0xaf,branch:0xb0,tri2:0xb1,
  modify:0xb2,half:0xb4,quad:0xb5,end:0xb8,texture:0xbb,word:0xbc,
  pop:0xbd,cull:0xbe,tri1:0xbf};
const F3DEX2 = {vtx:1,modify:2,cull:3,branch:4,tri1:5,tri2:6,quad:7,
  texture:0xd7,pop:0xd8,mtx:0xda,word:0xdb,mem:0xdc,ucode:0xdd,
  dl:0xde,end:0xdf,half:0xe1};

/**
 * Parse one graphics task, stopping at the root ENDDL or a resource limit.
 * options.pages is an optional Set of resident 4 KiB page indices in a sparse
 * snapshot with physical offsets preserved. stats.pages lists all pages read.
 *
 * Vertices are [x,y,z,s,t,RGB888] in object space with Q5 texture coordinates.
 * Matrix is row-major for column vectors. For clip coordinates X,Y,Z,W:
 * screen = [tx+sx*X/W, ty-sy*Y/W, tz+sz*Z/W] (depth normalized to 0..1).
 * viewport = [sx,sy,sz,tx,ty,tz]. Draws retain the transform at vertex load.
 * mixed=true indicates the triangle did not have a shared object space and
 * has been expressed in a local basis instead of the original coordinates.
 * The output is geometry before triangle clipping, backface culling or RDP
 * materials. Directional lighting is approximate. Texture generation and
 * custom microcodes are not emulated.
 */
export function parseDisplayList(words, root, options={}) {
  if(!(words instanceof Uint32Array) || words.byteLength>0x800000 ||
      !Number.isSafeInteger(root) || root<0 || root>0xffffffff || root%8)
    throw RangeError('Invalid RDRAM or task address');
  const {ucode='F3DEX', pages, maxCommands=65536, maxDraws=16384}=options;
  const ext=ucode==='F3DEX2', op=ext?F3DEX2:F3DEX;
  if((!ext && ucode!=='F3DEX') || (pages && !(pages instanceof Set)) ||
      !Number.isInteger(maxCommands) || maxCommands<1 || maxCommands>262144 ||
      !Number.isInteger(maxDraws) || maxDraws<1 || maxDraws>65536)
    throw RangeError('Invalid display-list options');

  const draws=[], touched=new Set(), missing=new Set();
  const stats={commands:0,opcodes:{},calls:0,branches:0,maxDepth:0,matrices:0,
    vertices:0,triangles:0,invalid:0,skipped:0,mixed:0,culled:0,lit:0,stop:null};
  const stack=[], matrices=[], segments=new Uint32Array(16), cache=new Array(32), lights=[];
  const resolve = addr => (segments[addr>>>24&15]+(addr&0xffffff)) & 0x7fffff;
  let pc=root&0x7fffff, half=0, geometryMode=0, colorAddress=0, primitive=0xffffff;
  let model=identity(), projection=identity(), combined=identity(), numLights=0;
  let viewport=[160,120,511/1024,160,120,511/1024];
  let texture={enabled:false,tile:0,s:1,t:1};
  function available(p,n) {
    if((p&3) || p+n>words.byteLength) { stats.stop='bounds'; return false; }
    for(let i=p>>>12;i<=(p+n-1)>>>12;i++){
      touched.add(i);
      if(pages && !pages.has(i))missing.add(i);
    }
    if(missing.size) { stats.stop='missing page'; return false; }
    return true;
  }
  function finish() {
    if(stack.length)pc=stack.pop();
    else stats.stop='end';
  }
  function loadVertices(a,b) {
    const count=ext?a>>>12&255:a>>>10&63;
    const first=ext?(a>>>1&127)-count:a>>>17&127;
    if(!count || first<0 || first+count>cache.length) {
      stats.invalid++;
      return;
    }
    const p=resolve(b);
    if(!available(p,16*count))return;
    combined ??= multiply(projection,model);
    if(!combined.every(Number.isFinite)) { stats.stop='matrix overflow'; return; }
    for(let i=0;i<count;i++) {
      const j=(p>>2)+4*i, xy=words[j], z=hi(words[j+1]), st=words[j+2], rgba=words[j+3];
      let rgb=rgba>>>8;
      if(geometryMode&0x20000){
        rgb=lightVertex(rgba,lights,numLights,model);
        stats.lit++;
      }
      cache[first+i]={matrix:combined,viewport,vertex:[hi(xy),lo(xy),z,hi(st),lo(st),rgb]};
    }
    stats.vertices+=count;
  }
  function modify(i,where,b) {
    const old=cache[i];
    if(!old) { stats.invalid++; return; }
    const vertex=old.vertex.slice();
    if(where===0x10)vertex[5]=b>>>8;
    else if(where===0x14) {
      vertex[3]=Math.round(hi(b)/texture.s);
      vertex[4]=Math.round(lo(b)/texture.t);
    } else {
      // Screen-space overrides no longer describe the original object point.
      cache[i]=undefined;
      stats.skipped++;
      return;
    }
    cache[i]={...old,vertex};
  }
  function emit(i,j,k) {
    if(draws.length>=maxDraws) { stats.stop='draw limit'; return; }
    stats.triangles++;
    const a=cache[i], b=cache[j], c=cache[k];
    if(!a || !b || !c) { stats.invalid++; return; }
    if(a.viewport!==b.viewport || a.viewport!==c.viewport) { stats.skipped++; return; }
    let matrix=a.matrix, vertices=[a.vertex,b.vertex,c.vertex];
    const mixed=matrix!==b.matrix || matrix!==c.matrix;
    if(mixed) {
      // A triangle may span several VTX loads with different transforms.
      // Use a local basis of three points preserving all four clip components.
      const u=clip(a), v=clip(b), w=clip(c);
      matrix=[];
      for(let r=0;r<4;r++)matrix.push(v[r]-u[r],w[r]-u[r],0,u[r]);
      vertices=vertices.map((p,n)=>[+(n===1),+(n===2),0,p[3],p[4],p[5]]);
      stats.mixed++;
    }
    draws.push({pc:pc-8,indices:[i,j,k],matrix,vertices,mixed,viewport:a.viewport,
      geometryMode,colorAddress,primitive,texture});
  }
  const triangle=w=>emit(w>>>17&127,w>>>9&127,w>>>1&127);
  while(!stats.stop && stats.commands<maxCommands) {
    if(!available(pc,8))break;
    const a=words[pc>>2], b=words[(pc>>2)+1], cmd=a>>>24;
    const key=cmd.toString(16).padStart(2,'0');
    stats.opcodes[key]=(stats.opcodes[key]??0)+1;
    pc+=8;
    stats.commands++;
    if(cmd===op.end)finish();
    else if(cmd===op.dl) {
      const mode=a>>>16&255;
      if(mode===0) {
        if(stack.length>=17) { stats.stop='call depth'; break; }
        stack.push(pc);
        stats.maxDepth=Math.max(stack.length,stats.maxDepth);
        stats.calls++;
      } else if(mode===1)stats.branches++;
      else { stats.invalid++; continue; }
      pc=resolve(b)&~7;
    } else if(cmd===op.mtx) {
      const p=resolve(b)&~7, flags=ext?(a&255)^1:a>>>16&255;
      if(!ext && (a&65535)!==64) { stats.invalid++; continue; }
      if(!available(p,64))break;
      const m=matrixAt(words,p);
      if(flags&(ext?4:1))projection=flags&2?m:multiply(projection,m);
      else {
        if(flags&(ext?1:4)){
          if(matrices.length>=17) { stats.stop='matrix depth'; break; }
          matrices.push(model);
        }
        model=flags&2?m:multiply(model,m);
      }
      combined=null;
      stats.matrices++;
    } else if(cmd===op.pop) {
      const n=ext?b>>>6:1;
      if((!ext && b!==0) || !n || n>matrices.length) { stats.invalid++; continue; }
      model=matrices[matrices.length-n];
      matrices.length-=n;
      combined=null;
    } else if(cmd===op.word) {
      const kind=ext?a>>>16&255:a&255, offset=ext?a&65535:a>>>8&65535;
      if(kind===6)segments[offset>>>2&15]=b&0xffffff;
      else if(kind===2)numLights=Math.min(7,Math.max(0,ext?Math.floor(b/24):((b-0x80000000)>>5)-1));
      else if(kind===10) {
        const i=Math.floor(offset/(ext?24:32));
        if(i<8)lights[i]={dx:0,dy:0,dz:0,...lights[i],rgb:b>>>8};
      } else if(kind===12 && !ext)modify(Math.floor(offset/40),offset%40,b);
      else if(kind===0 && offset<64 && !(offset&3)) {
        combined=(combined??multiply(projection,model)).slice();
        for(let i=0;i<2;i++) {
          const j=transposeIndex(((offset&31)>>1)+i);
          const fixed=Math.trunc(combined[j]*65536), half=i?lo(b):hi(b);
          combined[j]=offset<32?half+(fixed&65535)/65536:(fixed>>16)+(half&65535)/65536;
        }
      }
    } else if(cmd===op.mem) {
      const p=resolve(b)&~7, kind=ext?a&255:a>>>16&255;
      if(kind===(ext?8:0x80)) {
        if(!available(p,16))break;
        const i=p>>2, s=words[i], t=words[i+2];
        viewport=[hi(s)/4,lo(s)/4,hi(words[i+1])/1024,hi(t)/4,lo(t)/4,hi(words[i+3])/1024];
      } else if(kind===(ext?14:0x9e)) {
        if(!available(p,64))break;
        combined=matrixAt(words,p);
        pc+=ext?8:24;
      } else {
        const i=ext?(kind===10?Math.floor((a>>>8&255)/3)-2:-1):(kind-0x86)/2;
        if(i>=0 && i<8 && Number.isInteger(i)) {
          if(!available(p,12))break;
          const d=words[(p>>2)+2];
          lights[i]={rgb:words[p>>2]>>>8,dx:d>>24,dy:d<<8>>24,dz:d<<16>>24};
        }
      }
    } else if(cmd===op.vtx)loadVertices(a,b);
    else if(cmd===op.modify)modify(a>>>1&32767,a>>>16&255,b);
    else if(cmd===op.tri1)triangle(ext?a:b);
    else if(cmd===op.tri2 || (ext && cmd===op.quad)) { triangle(a); triangle(b); }
    else if(cmd===op.quad) {
      const i=b>>>25, j=b>>>17&127, k=b>>>9&127, l=b>>>1&127;
      emit(i,j,k); emit(i,k,l);
    } else if(cmd===op.texture) {
      const enabled=!!(a&(ext?254:255));
      texture=enabled?{enabled,tile:a>>>8&7,s:(b>>>16)/65536||1,t:(b&65535)/65536||1}
        :{...texture,enabled};
    } else if(cmd===op.half)half=b;
    else if(cmd===op.branch) {
      const v=cache[a>>>1&2047];
      if(!v) { stats.invalid++; continue; }
      const [,,z,w]=clip(v);
      const depth=(v.viewport[5]+v.viewport[2]*z/Math.max(w,1/65536))*67108864;
      if(Math.max(0,depth)<(b|0)) { pc=resolve(half)&~7; stats.branches++; }
    } else if(cmd===op.cull) {
      const i=a>>>1&32767, j=b>>>1&32767;
      if(Math.max(i,j)>=32) { stats.invalid++; continue; }
      let common=31;
      for(let n=Math.min(i,j);n<=Math.max(i,j) && common;n++)
        common&=cache[n]?outside(cache[n]):0;
      if(common) { stats.culled++; finish(); }
    } else if(cmd===op.ucode)stats.stop='microcode change';
    else if(!ext && cmd===0xb6)geometryMode=(geometryMode&~b)>>>0;
    else if(!ext && cmd===0xb7)geometryMode=(geometryMode|b)>>>0;
    else if(ext && cmd===0xd9)geometryMode=((geometryMode&a&0xffffff)|b)>>>0;
    else if(cmd===0xff)colorAddress=resolve(b);
    else if(cmd===0xfa)primitive=b>>>8;
  }
  stats.stop ??= 'command limit';
  stats.pages=Array.from(touched);
  stats.missingPages=Array.from(missing);
  stats.draws=draws.length;
  return {draws,stats};
}
