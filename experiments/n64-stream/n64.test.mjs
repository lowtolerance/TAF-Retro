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
  assert.equal(r.skipped,1);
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
