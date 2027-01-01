// The host projects candidates to judge coverage. The wire carries object
// vertices and a homogeneous transform, never projected substitute geometry.
import {Geometry,geoMatrix} from '@lowtolerance/rbi';
import {crc32} from 'node:zlib';
import {screenMatrix,point,Slots} from './retained.mjs';
import {project} from './project.mjs';

const gamma=c=>Math.floor(Math.sqrt((c&31)*32));
const lit=Uint16Array.from({length:32768},(_,c)=>gamma(c)|gamma(c>>5)<<5|gamma(c>>10)<<10);
const permutations=[[0,1,2],[0,2,1],[1,0,2],[1,2,0],[2,0,1],[2,1,0]];
// Attach a decoded material only if all three projected corners agree. The
// RDP supplies texels, never vertices or matrices. Clipped faces may lack a match.
function materials(primitives,scale,offset){
  const bins=new Map();
  for(const p of primitives.slice(0,256)){
    const v=project(p)?.vertices;
    if(!v)continue;
    const points=[0,7,14].map(i=>[v[i]/16+.5,(v[i+1]/16-offset+(scale===1?.5:1))*scale]);
    const key=cell(points);
    if(!bins.has(key))bins.set(key,[]);
    if(bins.get(key).length<12)bins.get(key).push({p,points});
  }
  return bins;
}
function cell([a,b,c]){
  return Math.floor((a[0]+b[0]+c[0])/24)+128*Math.floor((a[1]+b[1]+c[1])/24);
}
function material(bins,points){
  const key=cell(points);
  let hit,best=5;
  for(const delta of [0,-1,1,-128,128,-129,129,127,-127]){
    const bin=bins.get(key+delta);
    if(!bin)continue;
    for(const row of bin)for(const order of permutations){
      let error=0;
      for(let i=0;i<3&&error<best;i++){
        const [x,y]=row.points[order[i]];
        error+=(x-points[i][0])**2+(y-points[i][1])**2;
      }
      if(error<best){hit=row.p;best=error;}
    }
  }
  return hit;
}
const wrap=(n,w)=>((n%w)+w)%w;
function probes(d,points,p,s,want,gammaOn,force){
  const [a,b,c]=points,dx=b[0]-a[0],dy=b[1]-a[1],ex=c[0]-a[0],ey=c[1]-a[1];
  const det=dx*ey-dy*ex,area=Math.abs(det)/2;
  if(area<6)return;
  // Flat draws fit one visible color. This is a prediction of the shaded
  // result. The full authoritative surface is always compared afterwards.
  const palette=new Map();
  let n=0,was=0,texScore=0,best=0,color=0;
  const uv=p?d.vertices.map(v=>[Math.round(v[3]*d.texture.s)-p.sl*8+16,
    Math.round(v[4]*d.texture.t)-p.tl*8+16]):null;
  const steps=area>=512?10:5;
  for(let u=0;u<steps;u++)for(let t=0;t<steps-u;t++){
    const x=Math.floor(a[0]+(dx*(u+1/3)+ex*(t+1/3))/steps);
    const y=Math.floor(a[1]+(dy*(u+1/3)+ey*(t+1/3))/steps);
    if(x<0||x>=320||y<0||y>=240)continue;
    const j=((x+.5-a[0])*ey-(y+.5-a[1])*ex)/det;
    const k=((y+.5-a[1])*dx-(x+.5-a[0])*dy)/det;
    const i=1-j-k;
    if(i<0||j<0||k<0)continue;
    const pos=y*s.w+x,need=want[pos],same=+(need===s.b[pos]);
    n++;was+=same;
    const v=(palette.get(need)??0)+1;
    palette.set(need,v);
    if(v>best){best=v;color=need;}
    if(uv){
      const l=i*a[3],m=j*b[3],r=k*c[3],q=(l+m+r)*32;
      const tx=wrap(Math.floor((uv[0][0]*l+uv[1][0]*m+uv[2][0]*r)/q),p.w);
      const ty=wrap(Math.floor((uv[0][1]*l+uv[1][1]*m+uv[2][1]*r)/q),p.h);
      const src=p.texture[ty*p.w+tx],index=src&32767;
      if(src&32768)texScore+=+((gammaOn?lit[index]:index)===need)-same;
    }
  }
  if(n<3 || was===n)return;
  const textured=uv && (texScore>=best-was || (force && texScore>0));
  const score=area*(textured?texScore:best-was)/n;
  if(!force && score<20)return;
  return {color,score,texture:textured?p:null,uv:textured?uv:null};
}

export class ObjectDraw {
  gpu=new Geometry();
  objects=new Slots(256);
  textures=new Slots(128);
  matrices=new Slots(256);
  trial(scene,primitives,s,want,height,gammaOn,force=false){
    const scale=height?240/height:1,offset=scene.offset;
    const bins=materials(primitives,scale,offset);
    const transforms=new Map(),options=[];
    let matched=0;
    const draws=scene.draws;
    for(let i=0;i<Math.min(draws.length,1024);i++){
      const d=draws[i];
      let transform=transforms.get(d.matrix);
      if(!transform||transform.view!==d.viewport){
        const matrix=screenMatrix(d,scale,offset);
        if(!matrix)continue;
        transform={matrix,view:d.viewport};
        transforms.set(d.matrix,transform);
      }
      const points=d.vertices.map(v=>point(transform.matrix,v));
      if(points.some(p=>!p||p[0]<-1||p[0]>321||p[1]<-1||p[1]>241||p[2]<0||p[2]>65535))continue;
      const [a,b,c]=points;
      const cost=(Math.ceil(Math.max(a[0],b[0],c[0]))-Math.floor(Math.min(a[0],b[0],c[0])))*
        (Math.ceil(Math.max(a[1],b[1],c[1]))-Math.floor(Math.min(a[1],b[1],c[1])));
      if(cost<12||cost>8192)continue;
      const p=d.texture.enabled && !(d.geometryMode&0x40000)?material(bins,points):null;
      if(p)matched++;
      const fit=probes(d,points,p,s,want,gammaOn,force);
      if(fit)options.push({i,d,transform,cost,...fit});
    }
    options.sort((a,b)=>b.score-a.score);
    const selected=[];
    let budget=16384,texels=0;
    for(const opt of options){
      if(opt.cost>budget)continue;
      if(opt.texture){
        const count=opt.texture.w*opt.texture.h;
        if(texels+count>8192)continue;
        texels+=count;
      }
      selected.push(opt);budget-=opt.cost;
      if(selected.length>=(force?12:4))break;
    }
    if(!selected.length)return;
    const objects=new Slots(256,this.objects),textures=new Slots(128,this.textures);
    const matrices=new Slots(256,this.matrices),gpu=new Geometry(this.gpu);
    const commands=[],applied=new Map();
    const defined=new Set();
    let hits=0,priorHits=0,textureHits=0,uploads=0,textured=0,matrixUpdates=0,matrixReuse=0;
    for(const {d,transform,color,texture:p,uv} of selected.sort((a,b)=>a.i-b.i)){
      const {xyz,key}=d.object;
      const obj=objects.claim(uv?key+'|'+uv.join(','):key);
      if(obj.hit){
        hits++;
        if(!defined.has(obj.id))priorHits++;
      }
      else {
        defined.add(obj.id);
        const vertices=uv?d.vertices.flatMap((v,j)=>[v[0],v[1],v[2],...uv[j]]):xyz;
        commands.push([uv?4:0,obj.id,3,1,...vertices,0,1,2]);
      }
      let instance=applied.get(transform);
      if(instance===undefined){
        // A stable display-list site is a delta hint only. Always difference
        // against the matrix that was last sent in this exact slot.
        instance=matrices.claim(d.pc).id;
        for(const [t,id] of applied)if(id===instance)applied.delete(t);
        const delta=geoMatrix(instance,transform.matrix,gpu.matrices[instance]);
        if(delta){commands.push(delta);matrixUpdates++;}
        else matrixReuse++;
        gpu.matrices[instance]=transform.matrix;
        applied.set(transform,instance);
      }else matrixReuse++;
      if(!p){commands.push([2,obj.id,instance,color,3]);continue;}
      textured++;
      const data=gammaOn?p.texture.map(c=>lit[c&32767]|(c&32768)):p.texture;
      const tex=textures.claim([p.w,p.h,crc32(data)].join(','));
      const prev=gpu.textures[tex.id];
      if(tex.hit&&prev&&data.every((v,i)=>v===prev.data[i]))textureHits++;
      else{
        uploads+=data.length;
        commands.push([3,tex.id,p.w,p.h,...data]);
        gpu.textures[tex.id]={data};
      }
      commands.push([5,obj.id,instance,tex.id,15]);
    }
    // Matrix/texture planning above used a fork. Re-execute once from the
    // exact pre-edit receiver state. Discarding a trial never poisons it.
    const shadow=new Geometry(this.gpu),temp={...s,b:s.b.slice()};
    const stats=shadow.run(temp,commands);
    if(!stats.fragments)return;
    return {edit:{k:'geo',at:0,commands},temp,
      stats:{...stats,hits,priorHits,textureHits,uploads,textured,matrixUpdates,matrixReuse,matched},
      commit:()=>{this.gpu=shadow;this.objects=objects;this.textures=textures;this.matrices=matrices;}};
  }
}
