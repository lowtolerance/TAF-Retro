import test from 'node:test';
import assert from 'node:assert/strict';
import {Engine} from '@lowtolerance/rbi';
import {N64Stream} from './n64.mjs';
import {Projector} from './project.mjs';
import {spans} from './spans.mjs';

function face(texel,size=32) {
  const args=new Uint32Array(24);
  args.set([0xca800000 | size*4,0,size<<16,-65536,0,0,size<<16,0]);
  return {address:0,w:1,h:1,sl:0,tl:0,flags:0,primitive:0xffffff,fog:0,args,
    texture:Uint16Array.of(32768|texel)};
}

test('a late visible face beats eight occluded draws and an unchanged region',()=>{
  const s={w:32,h:32,b:new Uint16Array(1024)},target=new Uint16Array(1024).fill(31);
  const batch=[...Array(8).fill(face(992)),face(31)];
  const a=new Projector();
  const trial=a.trial(s,batch,0,65536,240,0,target);
  assert.equal(trial.stats.triangles,1);
  assert.equal(trial.temp.b[4*32+4],31);
  assert.equal(a.trial({...s,b:target},batch,0,65536,240,0,target),undefined);
  assert.equal(s.b[4*32+4],0);
});

test('large triangles and display gamma are priced with transformed texels',()=>{
  const a=new Projector(),s={w:256,h:256,b:new Uint16Array(65536)};
  const target=new Uint16Array(65536).fill(16);
  const batch=[face(8,160)];
  assert.equal(a.trial(s,batch,0,4096,240,0,target,true),undefined);
  const trial=a.trial(s,batch,0,65536,240,0,target,true);
  assert.equal(trial.temp.b[40*256+40],16);
  assert.equal(batch[0].texture[0],32776);
  trial.commit();
  assert.equal(a.trial(s,batch,0,65536,240,0,target,true).stats.hits,1);
});

test('sparse corrections preserve already-correct samples even across short gaps',()=>{
  const s={b:new Uint16Array(8)};
  const edit=spans(s,Uint16Array.of(2,2,0,3,0,0,0,1));
  assert.deepEqual(edit.spans,[[0,2],[3,1],[7,1]]);
  assert.deepEqual([...edit.colors],[2,2,3,1]);
  assert.equal(spans(s,s.b),null);
});

test('RGB15 is opt-in, priced and synchronized across small paint-only frames',()=>{
  const a=new N64Stream(80,48,{live:true,rgb15:true}), b=new N64Stream(80,48,{live:true});
  const ea=new Engine(a.setup), eb=new Engine(b.setup);
  assert.equal(b.setup.rgb15,undefined);
  let used=0;
  for(let i=0;i<8;i++){
    const pixels=Uint16Array.from({length:3840},(_,j)=>{
      const t=j%80+Math.floor(j/80)+Math.floor(i/2)*9;
      const u=(t+((t*16539+j*1391)>>>7)%5)&31;
      return (u<<11)|(u<<6)|(u<<1)|1;
    });
    if(i%2)pixels[0]^=2;
    const r=a.frame({pixels}), q=b.frame({pixels});
    assert.deepEqual(ea.frame(r.packet).picture,eb.frame(q.packet).picture);
    assert.equal(q.rgb15Bytes,0);
    if(i%2)assert.equal(r.rgb15Bytes,0);
    if(r.rgb15Bytes){used++;assert.ok(r.packet.length<r.baseline);}
  }
  assert.ok(used>0);
});
