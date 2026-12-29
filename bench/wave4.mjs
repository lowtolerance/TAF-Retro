// node bench/wave4.mjs <Wave 3 Retro checkout> <output directory>
// A synchronized 8-second trace at 30 fps. B/s is the actual encoded
// terminal diff before transport framing, averaged over the trace.
import {Ridge} from './ridge.mjs';
import {PixelSurface} from '../src/pixels.js';
import {Screen} from '@lowtolerance/taf/term/screen';
import {makeCaps,PALETTE16,colorSgr} from '@lowtolerance/taf/term/caps';
import {indexedRGB} from '@lowtolerance/taf/term/palette';
import {writeFileSync,mkdirSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {gzipSync} from 'node:zlib';
import assert from 'node:assert/strict';

const old=await import(pathToFileURL(resolve(process.argv[2],'src/pixels.js')));
const {Screen:Before}=await import(pathToFileURL(resolve(process.argv[2],'../TAF/src/term/screen.js')));
const output=process.argv[3],frames=240;
mkdirSync(output,{recursive:true});
const glyphs=' ▘▝▀▖▌▞▛▗▚▐▜▄▙▟█░▒▓';
const palette=Array.from({length:256},(_,i)=>{
  const c=indexedRGB(i,PALETTE16);
  return [c>>16&255,c>>8&255,c&255];
});
const cache=new Map();
const index=(v,caps)=>{
  if(v<256)return v;
  if(!cache.has(v))cache.set(v,+colorSgr(v,false,caps).split(';').pop());
  return cache.get(v);
};
// Reference box filter. Compute the RGB average under each displayed
// quadrant independently of either renderer, including partial pixels.
function average(w,h){
  const a=new Float32Array(w*h*12);
  const parts=[];
  for(let y=0;y<2*h;y++)for(let x=0;x<2*w;x++){
    const l=x*160/w,r=(x+1)*160/w,t=y*90/h,b=(y+1)*90/h;
    const p=12*((y>>1)*w+(x>>1))+3*((y%2)*2+x%2);
    for(let j=Math.floor(t);j<b;j++)for(let i=Math.floor(l);i<r;i++)
      parts.push([p,j*320+i,(Math.min(r,i+1)-Math.max(l,i))*(Math.min(b,j+1)-Math.max(t,j))/(r-l)/(b-t)]);
  }
  return pixels=>{
    a.fill(0);
    for(const [p,k,q] of parts){
      const v=pixels[k];
      a[p]+=q*(v>>11)*255/31;
      a[p+1]+=q*(v>>5&63)*255/63;
      a[p+2]+=q*(v&31)*255/31;
    }
    return a;
  };
}
const results={};
for(const [w,h] of [[80,24],[32,10]]){
 const ref=average(w,h);
 const game=new Ridge(),area={x:0,y:0,w,h};
 const runs=[];
 for(const colors of [16,256])for(const version of [3,4]){
   const caps=makeCaps(colors===16?'ansi':'modern',{color:colors,cellArt:'native',avoidLastCell:false});
   const screen=new (version===3?Before:Screen)(w,h),surface=new (version===3?old.PixelSurface:PixelSurface)();
   const bytes=Buffer.alloc(w*h*frames*3);
   const key=[w,colors,version].join('-');
   let loss=0,stale=0,n=0,prior,offset=0;
   const ms=[],sizes=[];
   function draw(frame,target){
     const start=performance.now();
     surface.draw(screen,frame,area,{classic:colors===16,indexed:colors===256,blocks:'quadrant',gamma:1,quality:1});
     const packet=caps.encode(screen.render(caps));
     ms.push(performance.now()-start);sizes.push(packet.length);
     for(let i=0;i<w*h;i++){
       const m=glyphs.indexOf(screen.ch[i]),f=index(screen.fg[i],caps),b=index(screen.bg[i],caps);
       assert.ok(m>=0&&f>=0&&b>=0&&f<colors&&b<(colors===16?8:colors));
       const prev=offset-3*w*h;
       bytes[offset++]=m;bytes[offset++]=f;bytes[offset++]=b;
       let same=!!prior;
       for(let q=0;q<4;q++){
         const alpha=m>15?(m-15)/4:(m>>q&1);
         for(let j=0;j<3;j++){
           const pos=12*i+3*q+j;
           const diff=target[pos]-alpha*palette[f][j]-(1-alpha)*palette[b][j];
           loss+=diff*diff;
           if(prior&&Math.abs(target[pos]-prior[pos])>.01)same=false;
         }
       }
       if(same){
         n++;
         if(bytes[prev]!==m||(m!==0&&bytes[prev+1]!==f)||(m!==15&&bytes[prev+2]!==b))stale++;
       }
     }
     prior=target.slice();
   }
   runs.push({draw,finish(){
     const warm=ms.slice(20).sort((a,b)=>a-b);
     results[key]={rmse:+Math.sqrt(loss/(w*h*frames*12)).toFixed(2),stale,n,
       p95:+warm[Math.floor(.95*warm.length)].toFixed(3),bps:sizes.reduce((a,b)=>a+b,0)/8,sizes};
     writeFileSync(join(output,key+'.gz'),gzipSync(bytes));
   }});
 }
 for(let i=0;i<frames;i++){
   const frame=game.draw(),target=ref(frame.pixels);
   for(const run of runs)run.draw(frame,target);
   game.auto();game.auto();
 }
 assert.equal(game.x,1000);assert.ok(game.taken.size>=9);
 for(const run of runs)run.finish();
}
writeFileSync(join(output,'results.json'),JSON.stringify({frames,palette,results}));
for(const [k,{sizes,...rest}] of Object.entries(results))console.log(k,rest);
