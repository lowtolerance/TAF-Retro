import test from 'node:test';
import assert from 'node:assert/strict';
import {Engine,Geometry} from '@lowtolerance/rbi';
import {TaskPages} from './task-pages.mjs';
import {N64Stream} from './n64.mjs';
import {Scene,F3DEX_PROGRAM} from './scene.mjs';
import {ObjectDraw} from './object-draw.mjs';

const colorAddress=0x4000;
const page=(...words)=>{
  const p=new Uint32Array(1024);
  p.set(words);
  return p;
};
const batch=(...tasks)=>({count:tasks.length,data:Uint32Array.from(tasks.flat())});
function task(pages,signature=F3DEX_PROGRAM) {
  const data=[0,56,signature,pages.length];
  for(const [index,p] of pages) {
    if(p)data.push(index|0x80000000,...p);
    else data.push(index);
  }
  return data;
}

// Page 0 contains commands. Page 1 contains vertices and the viewport.
// Updating page 2 changes only the X translation of a single model matrix.
function commands(end=0xb8000000,addr=0) {
  return page(0xff10013f,colorAddress,0x03800010,0x1040,0x01020040,0x2000,
    0xbb000001,0xffffffff,0x04000c2f,0x1000,0xbf000000,0x00000204,end,addr,
    0xb8000000,0);
}
function vertices(){
  const p=page(1,0,0,0xff0000ff,0x00010001,0,0x00200000,0xff0000ff,
    0,0,32,0xff0000ff);
  p.set([0x00800080,511<<16,0x00800100,511<<16],16);
  return p;
}
function model(shift=0){
  const p=page(1<<16,0,1,0,0,1<<16,0,1);
  p[14]=(shift*65536)<<16;
  return p;
}
const initial=()=>batch(task([[0,commands()],[1,vertices()],[2,model()]]));
const move=shift=>batch(task([[0],[1],[2,model(shift)]]));

test('TaskPages applies page deltas in order and exposes only current page indices',()=>{
  const cache=new TaskPages(), seen=[];
  const visit=(w,m)=>seen.push([m.updates,[...m.pages],w[0],w[1024]]);
  cache.forEach(batch(task([[0,page(1)],[1,page(2)]]),task([[0,page(3)],[1]])),visit);
  cache.forEach(batch(task([[0]])),visit);
  assert.deepEqual(seen,[[2,[0,1],1,2],[1,[0,1],3,2],[0,[0],3,2]]);
});

test('TaskPages rejects uninitialized, repeated, absent, truncated and out-of-range pages',()=>{
  const check=(t,re)=>assert.throws(()=>new TaskPages().forEach(t,()=>{}),re);
  check(batch(task([[0]])),/Uninitialized/);
  check(batch(task([[0,page()],[0]])),/Bad page/);
  check(batch(task([[1,page()]])),/Missing root/);
  check(batch(task([[0,[1,2,3]]])),/Short page/);
  check(batch(task([[2048,page()]])),/Bad page/);
  check({count:0,data:Uint32Array.of(1)},/Trailing/);
  check({count:17,data:new Uint32Array()},/bounds/);
});

test('unknown program, missing task page, invalid triangle and recursive list clear prior geometry',()=>{
  for(const [input,reason] of [
    [batch(task([[0],[1],[2]],0x12345678)),'unsupported'],
    // Page 1 remains in host memory but is absent from this task.
    [batch(task([[0],[2]])),'incomplete'],
    [batch(task([[0,commands(0xbf000000,0x00000206)],[1],[2]])),'incomplete'],
    [batch(task([[0,commands(0x06000000,0)],[1],[2]])),'incomplete'],
    [{...batch(),dropped:1},'dropped'],
  ]){
    const scene=new Scene();
    assert.equal(scene.frame(initial(),colorAddress).draws.length,1);
    const failed=scene.frame(input,colorAddress);
    assert.equal(failed.stats[reason],1);
    assert.equal(failed.draws,undefined);
    assert.equal(scene.frame(undefined,colorAddress).draws,undefined);
    assert.equal(scene.frame(initial(),colorAddress).draws.length,1);
  }
});

test('VI alignment reuses the object across matrix updates, then expires stale draws',()=>{
  const scene=new Scene(), display=colorAddress+640;
  const a=scene.frame(initial(),display), b=scene.frame(move(.25),display);
  assert.equal(a.offset,1);
  assert.equal(a.stats.updates,3);
  assert.equal(b.stats.updates,1);
  assert.equal(b.stats.hostHits,1);
  assert.equal(a.draws[0].matrix[3],0);
  assert.equal(b.draws[0].matrix[3],.25);
  assert.equal(a.draws[0].object,b.draws[0].object);
  assert.deepEqual(b.draws[0].object.xyz,[0,1,0,1,1,0,0,0,0]);
  for(let i=0;i<4;i++)assert.equal(scene.frame(undefined,display).draws,b.draws);
  assert.equal(scene.frame(undefined,display).draws,undefined);
});

const surface=()=>({w:320,h:240,b:new Uint16Array(320*240)});
function trial(host,scene,x,color) {
  const args=new Uint32Array(24);
  args.set([0xca800100,0x00800080,(x+32)<<16,-65536,x<<16,0,(x+32)<<16,0]);
  const tile={args,w:1,h:1,sl:0,tl:0,flags:0,primitive:0xffffff,
    texture:Uint16Array.of(32768|color)};
  const s=surface(), want=new Uint16Array(s.b.length);
  for(let y=32;y<=64;y++)want.fill(color,y*s.w+x,y*s.w+x+65-y);
  const result=host.trial(scene,[tile],s,want,240,false);
  assert.ok(result);
  assert.equal(result.stats.textured,1);
  assert.deepEqual(result.temp.b,want);
  assert.ok(!s.b.some(Boolean));
  return result;
}

test('discarded ObjectDraw trials leave object, texture and matrix slots at the last committed edit',()=>{
  const scene=new Scene(), host=new ObjectDraw(), client=new Geometry();
  const original=scene.frame(initial(),colorAddress);
  const discard=trial(host,original,32,31);
  const a=trial(host,original,32,31);
  assert.deepEqual(a.edit,discard.edit);
  assert.deepEqual(a.edit.commands.map(c=>c[0]),[4,1,3,5]);
  const committed=surface();
  client.run(committed,a.edit.commands);
  assert.deepEqual(committed.b,a.temp.b);
  a.commit();

  const moved=scene.frame(move(.25),colorAddress);
  const changed=trial(host,moved,40,992);
  assert.deepEqual(changed.edit.commands.map(c=>c[0]),[1,3,5]);
  const same=trial(host,original,32,31);
  assert.equal(same.stats.matrixReuse,1);
  assert.deepEqual(same.edit.commands.map(c=>c[0]),[5]);
  const retry=trial(host,moved,40,992);
  assert.deepEqual(retry.edit,changed.edit);

  // Skip the uncommitted trials on the receiver. The next delta is relative
  // to the initial placement, even though the host probed another transform.
  const final=trial(host,scene.frame(move(.5),colorAddress),48,31);
  assert.deepEqual(final.edit.commands.map(c=>c[0]),[1,5]);
  assert.equal(final.stats.hits,1);
  assert.equal(final.stats.priorHits,1);
  assert.equal(final.stats.textureHits,1);
  assert.equal(final.stats.matrixUpdates,1);
  const pixels=surface();
  client.run(pixels,final.edit.commands);
  assert.deepEqual(pixels.b,final.temp.b);
  final.commit();
});

test('a cheaper geometric prediction is committed and survives a fallback frame',()=>{
  const stream=new N64Stream(320,240,{live:true,geo:true});
  const client=new Engine(stream.setup);
  for(const [x,tasks] of [[32,initial()],[40,move(.25)],[0,batch(task([[0]],0))],[48,move(.5)]]){
    const pixels=new Uint16Array(320*240);
    if(x)for(let y=32;y<=64;y++)pixels.fill(0xf801,y*320+x,y*320+x+65-y);
    const frame=stream.frame({display:colorAddress,tasks,pixels});
    const {picture}=client.frame(frame.packet);
    assert.ok(picture.every((c,i)=>c===(pixels[i]?0xff0000:0)));
    if(!x)assert.equal(frame.geoTrial,false);
    else {
      assert.equal(frame.geoStats?.wins,1);
      assert.equal(frame.geoStats.priorHits,Number(x>32));
      assert.ok(frame.packet.length<frame.baseline);
    }
  }
});
