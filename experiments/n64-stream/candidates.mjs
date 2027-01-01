// Rank a bounded set of draws against the visible *change*. Never send or
// retain these probes. Full client-equivalent raster and packet pricing
// remain authoritative after this approximate shortlist.
import {TEXTURE,TINT,MODULATE} from '@lowtolerance/rbi';
const equations=[TEXTURE,TINT,MODULATE,0x403];
const wrap=(v,size)=>((v%size)+size)%size;
const chan=(v,k,i,j,l)=>i*(v[6]>>k&255)+j*(v[13]>>k&255)+l*(v[20]>>k&255);
const mix=(a,b,c)=>Math.round(a*b/31)>>3<<c;
function score(p,face,s,want,scale,offset,gamma){
  const v=face.vertices;
  const x0=v[0]/16,y0=v[1]/16;
  const dx=v[7]/16-x0,dy=v[8]/16-y0,ex=v[14]/16-x0,ey=v[15]/16-y0;
  const det=dx*ey-dy*ex,area=Math.abs(det)/2;
  if(area<12)return;
  const hits=[0,0,0,0];
  const steps=area>1024?14:5;
  let count=0;
  for(let a=0;a<steps;a++)for(let b=0;b<steps-a;b++){
    const u=(a+1/3)/steps,t=(b+1/3)/steps;
    const x=Math.floor(x0+dx*u+ex*t),y=Math.floor((y0+dy*u+ey*t-offset)*scale);
    if(x<0||x>=s.w||y<0||y>=s.h)continue;
    const mx=x-x0,my=(y+.5)/scale+offset-y0-(scale===1?.5:1);
    const j=(mx*ey-my*ex)/det,k=(my*dx-mx*dy)/det,i=1-j-k;
    if(i<0||j<0||k<0)continue;
    const pos=y*s.w+x,color=want[pos],same=+(color===s.b[pos]);
    const m=i*v[5],n=j*v[12],o=k*v[19],q=m+n+o;
    const tx=wrap(Math.floor((m*v[3]+n*v[10]+o*v[17])/(32*q)+.5),p.w);
    const ty=wrap(Math.floor((m*v[4]+n*v[11]+o*v[18])/(32*q)+.5),p.h);
    const tex=p.texture[ty*p.w+tx],r=tex&31,g=tex>>5&31,z=tex>>10&31;
    const R=chan(v,16,i,j,k),G=chan(v,8,i,j,k),B=chan(v,0,i,j,k);
    hits[1]+=+(color===(mix(R,31,0)|mix(G,31,5)|mix(B,31,10)))-same;
    count++;
    if(!(tex&32768))continue;
    hits[0]+=+(color===(gamma?lit[tex&32767]:(tex&32767)))-same;
    hits[2]+=+(color===(mix(R,r,0)|mix(G,g,5)|mix(B,z,10)))-same;
    hits[3]+=+(color===(mix(p.primitive>>16,r,0)|mix(p.primitive>>8&255,g,5)|mix(p.primitive&255,z,10)))-same;
  }
  const best=Math.max(...hits);
  if(best<=0||count<3||best*area/count<16)return;
  return {score:best*area/count,eq:equations[hits.indexOf(best)]};
}
export function choose(primitives,project,s,want,origin,limit,scale,offset,gamma) {
  const options=[];
  for(let index=primitives.length-1;index>=Math.max(0,primitives.length-256);index--){
    const p=primitives[index];
    if(p.address!==origin)continue;
    const face=project(p);
    if(!face||face.cost>limit)continue;
    const match=score(p,face,s,want,scale,offset,gamma);
    if(match)options.push({p,face,index,...match});
  }
  const chosen=[];
  options.sort((a,b)=>b.score-a.score);
  for(const m of options){
    if(m.face.cost>limit)continue;
    chosen.push(m);
    limit-=m.face.cost;
    if(chosen.length===8)break;
  }
  // The nearest sampler uses floor. Move texel centers by half a texel.
  for(const m of chosen){
    const v=m.face.vertices;
    for(let i=0;i<21;i+=7){
      v[i+3]=Math.min(8388608,v[i+3]+16);
      v[i+4]=Math.min(8388608,v[i+4]+16);
    }
    if(gamma && m.eq===TEXTURE)
      m.p={...m.p,texture:m.p.texture.map(x=>lit[x&32767]|(x&32768))};
  }
  return chosen.sort((a,b)=>a.index-b.index);
}
const g=c=>Math.floor(Math.sqrt((c&31)*32));
const lit=Uint16Array.from({length:32768},(_,x)=>g(x)|g(x>>5)<<5|g(x>>10)<<10);
