import test from 'node:test';
import assert from 'node:assert/strict';
import { MemoryTransport } from '@lowtolerance/taf/transport/memory';
import { makeCaps } from '@lowtolerance/taf/term/caps';
import { play } from '../src/host.js';

const caps=makeCaps('modern',{kittyGraphics:true});
const frame={pixels:Uint16Array.of(0),width:1,height:1};

test('one owner clears pixels on resize, text replacement and shutdown',async()=>{
  const t=new MemoryTransport({caps});
  const take=()=>t.take().map(b=>b.toString());
  let report;
  try {
    await play(t,async ui=>{
      const d=ui.services.display;
      assert.ok(d.show(frame));
      assert.equal(take().length,1);
      t.resize(90,25);
      assert.match(take()[0],/d=I/);
      assert.ok(d.show(frame));
      ui.screen.put(0,0,'Menu');
      ui.flush();
      const [image,clear,text]=take();
      assert.match(image,/a=T/);
      assert.match(clear,/d=I/);
      assert.match(text,/Menu/);
      assert.ok(d.show(frame));
    },{graphics:'auto',onClientReport:r=>{report=r;}});
    assert.equal(report.terminal.counters.bitmapFrames,3);
    assert.equal(report.gameGraphics,'kitty');
    assert.equal(take().filter(s=>s.includes('d=I')).length,1);
  } finally { t.close(); }
});

test('an over-budget image falls back without a partial image or clear',async()=>{
  const t=new MemoryTransport({caps});
  try {
    await play(t,async ui=>{
      assert.equal(ui.services.display.show(frame),false);
      ui.screen.put(0,0,'Fallback');
      ui.flush();
      const wire=Buffer.concat(t.take()).toString();
      assert.match(wire,/Fallback/);
      assert.doesNotMatch(wire,/\x1b_G/);
    },{graphics:'auto',linkBytesPerSecond:4});
  } finally { t.close(); }
});

test('a blocked writer accepts one image and releases it once on drain',async()=>{
  const t=new MemoryTransport({caps,capacity:1});
  try {
    await play(t,async ui=>{
      const d=ui.services.display;
      assert.ok(d.show(frame));
      assert.equal(d.show(frame),false);
      d.clear();
      assert.match(t.take()[0].toString(),/a=T/);
      assert.match(t.take()[0].toString(),/d=I/);
      assert.deepEqual(t.take(),[]);
    },{graphics:'auto'});
  } finally { t.close(); }
});
