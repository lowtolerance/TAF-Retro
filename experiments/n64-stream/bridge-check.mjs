import { readFileSync } from 'node:fs';
import { inflateRawSync } from 'node:zlib';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import {N64Stream} from './n64.mjs';
import {Engine} from '@lowtolerance/rbi';
let s=new N64Stream(320,240,{mesh:true,rate:32040,live:true,profile:true,stereo:true,measure:false});
const ctx={ArrayBuffer,Int32Array,Uint8Array,Int16Array,Uint32Array,inflateRaw:(a,d)=>{let b=inflateRawSync(a,{dictionary:new Uint8Array(d)});return b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength)}};
vm.runInNewContext(readFileSync(process.argv[2],'utf8'),ctx);
const model=new Engine(s.setup);ctx.rbiInit(JSON.stringify({setup:s.setup,images:[]}));
for(let i=0;i<300;i++){
  let pixels=new Uint16Array(320*240);
  pixels.fill(2+i*33,320,6400);
  const args=new Uint32Array(24);
  args.set([0xca800040,0,(16+i%200)<<16,-65536,(i%200)<<16,0,(16+i%200)<<16,0]);
  args[10]=4<<16;args[16]=4;
  // The admission probe now rejects entirely unrelated triangles. Give it
  // a moving area that matches the current color and still needs repairs.
  const texture=new Uint16Array(4).fill(i%2?32799:33760);
  for(let y=0;y<16;y++)pixels.fill(i%2?0xf801:0x07c1,y*320+i%200,y*320+i%200+16);
  const f={pixels,primitives:[{address:0,w:2,h:2,sl:0,tl:0,flags:0,primitive:0xffffff,fog:0,args,texture}],dma:Uint32Array.of(140,392),stereo:Int16Array.from({length:1064},(_,j)=>j*17-i)};
  const {packet,meshStats}=s.frame(f);
  assert.ok(meshStats);
  const {picture,samples}=model.frame(packet);
  const full=ctx.rbiFrame(packet.buffer.slice(packet.byteOffset,packet.byteOffset+packet.length));
  assert.ok(Buffer.from(full,0,picture.byteLength).equals(Buffer.from(picture.buffer)));
  assert.ok(Buffer.from(full,picture.byteLength).equals(Buffer.from(samples.buffer)));
}
console.log('300 frames, generated client and reference video/audio match');
