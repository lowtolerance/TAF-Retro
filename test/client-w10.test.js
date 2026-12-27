import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate as turn } from 'node:timers/promises';
import { MemoryTransport } from '@lowtolerance/taf/transport/memory';
import { makeCaps } from '@lowtolerance/taf/term/caps';
import { play } from '../src/host.js';
import { KEYS_ON, KEYS_OFF } from '../src/keyboard.js';

const take = t => Buffer.concat(t.take()).toString();
const da = '\x1b[?62;4c';

test('neither color nor a terminal name grants enhanced keys', async () => {
  for (const c of [makeCaps('modern',{term:'xterm-kitty'}),makeCaps('ansi')]) {
    const t = new MemoryTransport({caps:c});
    const original = t.write;
    await play(t,async ui => {
      assert.equal(take(t),'');
      t.send('\x1b[A');
      assert.equal((await ui.key()).name,'up');
      if (c.encoding==='cp437') assert.equal(ui.services.colors,16);
    });
    assert.equal(t.write,original);
    t.close();
    assert.equal(t.listenerCount('drain'),0);
  }
});

test('forced classic bypasses all discovery',async () => {
  const t=new MemoryTransport();
  await play(t,async ui=>assert.equal(ui.services.colors,16),{detect:true,colors:16});
  assert.equal(take(t),'');
  t.close();
});

test('negotiated keys preserve typeahead, split reports, blur and Escape',async () => {
  const t = new MemoryTransport();
  const result = play(t,async ui=>{
    assert.equal(t.listenerCount('data'),1);
    assert.equal((await ui.key()).ch,'q');
    assert.ok(take(t).includes(KEYS_ON));
    for (const c of '\x1b[119;1:1u\x1b[O') t.send(c);
    assert.deepEqual(ui.services.keyboard.take(),[{name:'w',down:true},{name:'w',down:false}]);
    t.send('\x1b');
    assert.equal((await ui.key(1000)).name,'escape');
  },{detect:true});
  await turn();
  assert.equal(take(t),'\x1b[c');
  t.send(da);
  await turn();
  take(t);
  t.send('q\x1b[?0u\x1b[?1004;2$y'+da);
  await result;
  assert.ok(take(t).includes(KEYS_OFF));
  t.close();
});

test('auto graphics uses reported Sixel geometry independently of keys',async () => {
  const t = new MemoryTransport();
  const result = play(t,async ui=>{
    assert.equal(typeof ui.services.display?.show,'function');
    assert.ok(!take(t).includes(KEYS_ON));
  },{detect:true,graphics:'auto'});
  await turn();
  take(t);
  t.send(da);
  await turn();
  take(t);
  t.send('\x1b[6;16;8t'+da);
  await result;
  t.close();
});

test('16-color UTF-8 keeps independently granted key phases without upgrading graphics', async () => {
  for (const [profile,kittyKeyboard,forced,cells,enabled] of [
    ['modern',true,false,false,true],
    ['modern',false,false,false,false],
    ['modern',true,true,false,false],
    ['modern',true,false,true,false],
    ['ansi',true,false,false,false],
  ]) {
    const caps = makeCaps(profile,{color:16,kittyKeyboard,kittyGraphics:true});
    const t = new MemoryTransport({caps,cells});
    try {
      await play(t, async ui => {
        assert.equal(ui.services.colors,16);
        assert.equal(ui.services.display,undefined);
        assert.equal(take(t).includes(KEYS_ON),enabled);
        if (enabled) {
          t.send('\x1b[119;1:1u\x1b[119;1:3u');
          assert.deepEqual(ui.services.keyboard.take(),[{name:'w',down:true},{name:'w',down:false}]);
        } else {
          t.send(cells ? {name:'up'} : '\x1b[A');
          assert.equal((await ui.key(1000)).name,'up');
        }
      }, {graphics:'auto', ...(forced && {colors:16})});
      assert.equal(take(t).includes(KEYS_OFF),enabled);
    } finally { t.close(); }
  }
});
