import test from 'node:test';
import assert from 'node:assert/strict';
import { Engine } from '@lowtolerance/rbi';
import { N64Stream } from './n64.mjs';
import { capture, fixture, verify } from './check.mjs';

test('flat and shaded geometry, including sparse corrections', () => {
  const stats = verify(Array.from({ length:10 }, (_,i) => fixture(i)));
  assert.equal(stats.shapeFrames,10);
  assert.equal(stats.repairedShapeFrames,2);
  assert.ok(stats.packetBytes < stats.paintOnlyBytes);
});

test('rollback on truncated commands, skip texture rectangles, persist target and scissor', () => {
  const host = new N64Stream(40,20), client = new Engine(host.setup);
  const pixels = new Uint16Array(800);
  function send(...words) {
    const r = host.frame({ pixels, words:Uint32Array.from(words) });
    const { picture } = client.frame(r.packet);
    for (let i=0; i<800; i++) assert.equal(picture[i], pixels[i] ? 0x00ff00 : 0);
    return r;
  }
  send(0xff100027,0,0xef300000,0,0xf7000000,0x07c107c1,0xed008008,0x00028028);
  assert.throws(() => send(0xff100027,8,0xcf000000,0), /Truncated/);
  for (let y=2; y<10; y++) pixels.fill(0x07c1,y*40+2,y*40+10);
  const r = send(0xe4000000,0,0xff100027,4,0xf609c04c,0);
  assert.equal(r.modes.rectangles,1);
  assert.equal(r.mismatches,0);
  pixels.fill(0);
  assert.equal(send(0xff100027,8,0xf609c04c,0).predicted,0);
});

test('paint fallback between shape packets does not desynchronize dictionaries', () => {
  const a = fixture(0), b = fixture(1), c = fixture(2);
  b.pixels.fill(0);
  const r = verify([a,b,c,c]);
  assert.equal(r.shapeFrames,2);
});

test('all triangle lengths stay aligned with following draw', () => {
  for (let i=0; i<8; i++) {
    const n = [8,12,24,28,24,28,40,44][i];
    const words = new Uint32Array(n+6);
    words[0] = (8+i)<<24;
    words.set([0xff10000f,0,0xef300000,0,0xf603c03c,0],n);
    const host = new N64Stream(16,16);
    const r = host.frame({ words, pixels:new Uint16Array(256) });
    assert.equal(r.skipped,1);
    assert.equal(r.predicted,1);
  }
});

test('big-endian capture, alpha discarded, odd dimensions and malformed frames', () => {
  const bytes = Buffer.from('0000001000000000f80007c1003e','hex');
  assert.equal(verify(capture(bytes,3,1),3,1).frames,1);
  assert.throws(() => [...capture(bytes.subarray(1),3,1)]);
  assert.throws(() => [...capture(bytes.subarray(0,5),3,1)]);
  assert.throws(() => new N64Stream(0,1));
  assert.throws(() => new N64Stream(3,1).frame({ pixels:new Uint16Array(2) }));
});

import { Controls } from './controls.mjs';
import { SampleBank } from './audio.mjs';

test('split Kitty reports and held analog directions', () => {
  const c = new Controls();
  c.input(Buffer.from('\x1b[1;1:'),1);
  c.input(Buffer.from('1C\x1b[120;1:1u'),10);
  assert.equal(c.mask(100),384);
  c.input(Buffer.from('\x1b[1;1:3C'),110);
  assert.equal(c.mask(112),256);
  assert.equal(c.mask(2500),0);
});

test('sample blocks reuse slots and silence stops playback', () => {
  const bank = new SampleBank();
  const pcm = new Int16Array(1024).fill(-4096);
  assert.equal(bank.frame(pcm).edits.length,2);
  assert.equal(bank.frame(pcm).edits.length,0);
  const s = new N64Stream(320,240,{rate:32000,live:true}), e = new Engine(s.setup);
  for (let i=0;i<4;i++) {
    const f=fixture(i);
    if(i===3)pcm.fill(0);
    const r=s.frame({...f,pcm});
    const {samples,picture}=e.frame(r.packet);
    assert.equal(samples.length,2048);
    assert.equal(samples[128],pcm[0]);
    assert.equal(picture[20*320+i],i%2 ? 0x00ff00 : 0xff0000);
  }
});

test('moving texture uses previous surface and repairs one changed texel', () => {
  const host=new N64Stream(128,64,{live:true}), e=new Engine(host.setup);
  for(const x of [0,64]) {
    const pixels=new Uint16Array(128*64);
    for(let j=0;j<4096;j++) pixels[(j>>6)*128+x+(j&63)]=((j*9973)^((j*j)>>3))|1;
    if(x)pixels[x]=0xffff;
    const words=Uint32Array.of(0xff10007f,0,0xfd10003f,4096,0xf5100000,0,
      0xf3000000,0,0xe4000000|((x+64)<<14)|256,x<<14,0,0x04000400);
    const r=host.frame({words,pixels});
    const {picture}=e.frame(r.packet);
    if(x){assert.equal(r.copies,1);assert.equal(picture[x],0xffffff);}
    assert.equal(r.modes.loads,1);
    assert.equal(r.modes.rectangles,1);
  }
});
