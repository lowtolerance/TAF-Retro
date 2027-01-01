import {Mesh, MODULATE, TEXTURE} from '@lowtolerance/rbi';
import {crc32} from 'node:zlib';
const edge=n=>(n<<4>>4)/65536;
const y=n=>(n<<18>>18)*.25;
const clamp=(n,min,max)=>Math.max(min,Math.min(max,Math.round(n)));
function coeff(a,idx,c) {
  const j=idx+(c>>1), shift=c&1?0:16;
  return (((a[j]>>>shift)<<16)|(a[j+4]>>>shift&65535))/65536;
}
// Convert RDP's split fixed-point screen gradients to three generic vertices.
// The rasterizer does the perspective divide. Texture alphas use cutout here.
export function project(p) {
  const a=p.args,op=a[0]>>>24&63;
  const top=y(a[1]),mid=y(a[1]>>>16),end=y(a[0]);
  if(top>mid || mid>end || top===end)return;
  const x=edge(a[4]),slope=edge(a[5]);
  const corners=[[x,top],[edge(a[2]),mid],[x+slope*(end-Math.floor(top)),end]];
  const [u,v,w]=corners;
  const area=Math.abs((v[0]-x)*(end-top)-(w[0]-x)*(mid-top))/2;
  if(area<6 || area>4096 || corners.some(([x,y])=>x<0||x>320||y<0||y>240))return;
  const cost=(2+Math.ceil(Math.max(x,v[0],w[0])-Math.min(x,v[0],w[0])))*(2+Math.ceil(end-top));
  const base=op&4?24:8, vertices=[];
  for(const [px,py] of corners){
    const dy=py-Math.floor(top), dx=px-x-slope*dy;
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
  trial(surface,primitives,origin,limit=4096,displayHeight=240,offset=0) {
    const commands=[], slots=new Map(this.slots), locked=new Set(), pending=new Map();
    let cursor=this.cursor, hits=0, reused=0, budget=limit, count=0;
    const gpu=new Mesh(this.gpu);
    const sy=displayHeight?Math.round(4096*240/displayHeight):4096;
    if(gpu.matrix[5]!==sy || gpu.matrix[7]!==-offset*sy)
      commands.push([1,4096,0,0,0,0,sy,0,-offset*sy,0,0,4096,0]);
    // Later primitives are less likely to be covered. Prefer samples with
    // perspective and depth over early sky layers; preserve draw order.
    const ordered=primitives.filter(p=>(p.flags&6) && (p.flags&1));
    for(const p of ordered.length?ordered:primitives){
      if(p.address!==origin)continue;
      const face=project(p);
      if(!face || face.cost>budget)continue;
      const {vertices}=face;
      const key=p.w+','+p.h+','+crc32(p.texture);
      let tex=slots.get(key);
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
      const eq=vertices[6]===0xffffff && vertices[13]===0xffffff && vertices[20]===0xffffff?TEXTURE:MODULATE;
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
