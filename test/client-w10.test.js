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

test('byte budget and diagnostics stay scoped to the direct host', async () => {
  const t = new MemoryTransport({caps:makeCaps('modern')});
  t.remote = 'private-caller';
  let report;
  try {
    await play(t, async ui => {
      assert.equal(ui.services.onClientReport, undefined);
      assert.equal(ui.services.linkBytesPerSecond, undefined);
      ui.screen.put(0,0,'private-text');
      ui.flush();
      assert.equal(ui.capabilities.maxFPS,1);
    }, { linkBytesPerSecond:1, onClientReport:r=>{ report = r; } });
    assert.equal(report.terminal.counters.frames,1);
    assert.equal(report.terminal.effective.maxFPS,1);
    assert.equal(report.gameKeyboard,'tap');
    assert.equal(report.terminal.counters.frameBytes, Buffer.concat(t.take()).length);
    assert.doesNotMatch(JSON.stringify(report),/private-caller|private-text/);
  } finally { t.close(); }
});

test('a cell link carries only grids and never probes or counts terminal bytes', async () => {
  const t = new MemoryTransport({cells:true});
  try {
    await assert.rejects(play(t,async()=>{}, { linkBytesPerSecond:10 }), /byte budget/);
    assert.equal(t.listenerCount('key'),0);
    await play(t,async ui=>{
      assert.equal(ui.services.link.probe,undefined);
      ui.flush();
      assert.equal(ui.services.link.bytes,0);
      assert.ok(t.take()[0].ch);
    });
  } finally { t.close(); }
});

test('pressure and cleanup are independent for simultaneous callers', async () => {
  const one = new MemoryTransport({capacity:1}), two = new MemoryTransport();
  try {
    await play(one,async a=>{
      a.flush();
      assert.equal(a.capabilities.linkQuality,'blocked');
      await play(two,async b=>{
        assert.equal(b.capabilities.linkQuality,'normal');
        assert.equal(b.services.link.busy,false);
      },{onClientReport:()=>{throw Error('observer');}});
      assert.ok(a.services.link.busy);
      one.take();
      assert.equal(a.services.link.busy,false);
    });
  } finally { one.close(); two.close(); }
});

test('an overflowing key batch cannot strand a control or activate queued commands',async () => {
  const t = new MemoryTransport();
  try {
    await play(t,async ui=>{
      const k=ui.services.keyboard;
      k.event('w',true);
      k.take();
      k.buttons(1);
      for(let i=0;i<256;i++) k.event('enter',true);
      k.event('w',false);
      assert.deepEqual(k.take(),[{name:'w',down:false}]);
      assert.equal(k.mouse.buttons,0);
      k.event('x',true);
      assert.deepEqual(k.take(),[{name:'x',down:true}]);
    });
  } finally { t.close(); }
});

test('Kitty layout, modifiers and composed text cannot leak into game commands',async()=>{
  const t=new MemoryTransport({caps:makeCaps('modern',{kittyKeyboard:true})});
  await play(t,async ui=>{
    assert.ok(take(t).includes('\x1b[>31u'));
    const send=s=>{for (const ch of s) t.send(ch);};
    send('\x1b[1094:1062:119;193;101:769:128512:128512u\x1b[1094;1:2u\x1b[1094;3:3u');
    send('\x1b[0;;120:98u\x1b[120;9u\x1b[120;17u\x1b[120;33u');
    send('\x1b[97;;'+'97:'.repeat(180)+'97u\x1b[97;;27u');
    send('\x1b[57441;2u\x1b[57447;2u\x1b[57441;2:3u\x1b[O');
    const events=ui.services.keyboard.take();
    assert.deepEqual(events.map(k=>[k.name,k.down]),[['w',true],['w',false],['text',true],['text',false],['shift',true],['shift',false]]);
    const {key}=events[0];
    assert.equal(key.capsLock && key.numLock,true);
    assert.equal(key.text,'e\u0301😀😀');
    assert.equal(key.shiftedKey,'Ц');
    send('\x1b[120;5u');
    assert.deepEqual(await ui.key(500),{name:'x',ctrl:true});
  });
  t.close();
});

test('live Kitty to Sixel to text transitions retire old images and respect explicit grants', async () => {
  const frame = { pixels: new Uint16Array(256).fill(0xf800), width: 16, height: 16, pitch: 16 };
  for (const graphics of ['auto', 'kitty']) {
    const transport = new MemoryTransport({ caps: makeCaps('modern', { kittyGraphics: true }) });
    try {
      await play(transport, async ui => {
        const { display } = ui.services;
        assert.ok(display.show(frame));
        assert.ok(take(transport).includes('\x1b_Ga=T'));
        transport.caps = makeCaps('modern', { sixel: true, cellWidth: 8, cellHeight: 16 });
        assert.equal(display.show(frame), graphics === 'auto');
        const changed = take(transport);
        assert.ok(changed.includes('\x1b_Ga=d'));
        assert.equal(changed.includes('\x1bP'), graphics === 'auto');
        transport.caps.graphicsDisabled = true;
        assert.equal(display.show(frame), false);
        assert.equal(take(transport).includes('\x1b[2J'), graphics === 'auto');
        assert.equal(display.mode, 'text');
      }, { graphics });
    } finally { transport.close(); }
  }
});
