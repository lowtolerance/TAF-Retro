import {choose} from './candidates.mjs';
import {Mesh, MODULATE, TEXTURE,TINT} from '@lowtolerance/rbi';
import {crc32} from 'node:zlib';
const edge=n=>(n<<4>>4)/65536;
const y=n=>(n<<18>>18)*.25;
const clamp=(n,min,max)=>Math.max(min,Math.min(max,Math.round(n)));
function coeff(a,idx,c) {
  const j=idx+(c>>1), shift=c&1?0:16;
  return (((a[j]>>>shift)<<16)|(a[j+4]>>>shift&65535))/65536;
}
// XH and the interpolants start on the integer scanline containing YH.
// X coordinates have 28 signed bits, but their slopes have 30.
export function triangleEdges(a,i=0) {
  const top=y(a[i+1]),mid=y(a[i+1]>>>16),end=y(a[i]);
  if(top>mid || mid>end || top===end)return;
  const x=edge(a[i+4]),slope=(a[i+5]<<2>>2)/65536, row=Math.floor(top);
  return {top,mid,end,x,slope,row,topX:x+slope*(top-row),
    midX:edge(a[i+2]),endX:x+slope*(end-row)};
}
// Convert RDP's split fixed-point screen gradients to three generic vertices.
// The rasterizer does the perspective divide. Texture alphas use cutout here.
export function project(p) {
  const a=p.args,op=a[0]>>>24&63;
  const edges=triangleEdges(a);
  if(!edges)return;
  const {top,mid,end,x,slope,row,topX,midX,endX}=edges;
  const corners=[[topX,top],[midX,mid],[endX,end]];
  const area=Math.abs((midX-topX)*(end-top)-(endX-topX)*(mid-top))/2;
  if(area<6 || area>40000 || corners.some(([x,y])=>x<-1||x>321||y<-1||y>241))return;
  const cost=(2+Math.ceil(Math.max(topX,midX,endX)-Math.min(topX,midX,endX)))*(2+Math.ceil(end-top));
  const base=op&4?24:8, vertices=[];
  for(const [px,py] of corners){
    const dy=py-row, dx=px-x-slope*dy;
    const value=(i,c)=>coeff(a,i,c)+dx*coeff(a,i+2,c)+dy*coeff(a,i+8,c);
    const q=p.flags&1?value(base,2):32768;
    if(q<=0)return;
    const s=value(base,0)*32768/q-p.sl*8, t=value(base,1)*32768/q-p.tl*8;
    const z=op&1?((a[base+16]|0)+dx*(a[base+17]|0)+dy*(a[base+18]|0))/32768:0;
    const tint=op&4?(clamp(value(8,0),0,255)<<16 | clamp(value(8,1),0,255)<<8 |
      clamp(value(8,2),0,255)):p.primitive;
    vertices.push(Math.round(px*16),Math.round(py*16),clamp(z,0,65535),
      clamp(s,-8388608,8388608),clamp(t,-8388608,8388608),clamp(q,1,16777215),tint);
  }
  return {vertices,cost};
}
export class Projector {
  gpu=new Mesh();
  slots=new Map();
  cursor=0;
  trial(surface,primitives,origin,limit=4096,displayHeight=240,offset=0,want,gamma=false) {
    const commands=[], slots=new Map(this.slots), locked=new Set(), pending=new Map();
    let cursor=this.cursor, hits=0, reused=0, budget=limit, count=0;
    const gpu=new Mesh(this.gpu);
    const sy=displayHeight?Math.round(4096*240/displayHeight):4096;
    // Texture gradients are anchored on integer RDP samples. MESH1
    // samples pixel centers. Approximate the extra half-row from flooring
    // the host resample when the native height differs from 240.
    const ox=want?2048:0,oy=want?(sy===4096?2048:sy):0;
    if(gpu.matrix[3]!==ox || gpu.matrix[5]!==sy || gpu.matrix[7]!==oy-offset*sy)
      commands.push([1,4096,0,0,ox,0,sy,0,oy-offset*sy,0,0,4096,0]);
    const candidates=want?choose(primitives,project,surface,want,origin,limit,sy/4096,offset,gamma):
      primitives.filter(p=>p.address===origin).map(p=>({p,face:project(p)}));
    for(const {p,face,eq:material} of candidates){
      if(!face||face.cost>budget)continue;
      const {vertices}=face;
      let tex=-1;
      if(material!==TINT){
        const key=p.w+','+p.h+','+crc32(p.texture);
        tex=slots.get(key);
        if(tex===undefined || !p.texture.every((v,i)=>v===(pending.get(tex) ?? gpu.textures[tex]?.data)?.[i])){
          if(tex===undefined) {
            do {tex=cursor++%128;} while(locked.has(tex));
            for(const [k,id] of slots)if(id===tex)slots.delete(k);
          } else if(locked.has(tex))continue;
          slots.set(key,tex);
          pending.set(tex,p.texture);
          commands.push([0,tex,p.w,p.h,...p.texture]);
        } else hits++;
        locked.add(tex);
      }
      const slot=count++, old=gpu.geometry[slot];
      const tx=vertices[0],ty=vertices[1];
      const delta=[2,slot,0];
      for(let j=0;j<21;j++){
        const value=vertices[j]-(j%7===0?tx:j%7===1?ty:0);
        if(!old || old[j]!==value){
          delta[2]|=1<<j;
          delta.push(value-(old?.[j]??0));
        }
      }
      if(delta[2])commands.push(delta);
      else reused++;
      const eq=material??(vertices[6]===0xffffff && vertices[13]===0xffffff && vertices[20]===0xffffff?TEXTURE:MODULATE);
      commands.push([3,slot,tex,eq,p.primitive,255,p.fog,0,0,(p.flags>>1)|12,tx,Math.round(ty*sy/4096),0]);
      budget-=face.cost;
      if(count>=8 || budget<16)break;
    }
    if(!count)return;
    const temp={...surface,b:surface.b.slice()};
    const stats=gpu.run(temp,commands);
    if(!stats.fragments)return;
    return {temp,edit:{k:'mesh',at:0,commands},stats:{...stats,hits,reused},
      commit:()=>{this.gpu=gpu;this.slots=slots;this.cursor=cursor;}};
  }
}
