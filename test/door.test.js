import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { fork } from 'node:child_process';
import { copyFileSync, existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { RATE, squeeze } from '../src/ulaw.js';
import { GAMES, scan } from '../src/library.js';

const sleep = ms => new Promise(r => setTimeout(r, ms));
const at = p => fileURLToPath(new URL(p, import.meta.url));

// Stop replying to late probes before closing the IPC pipe. The door
// exits on parent disconnect. Wait until Windows releases its handles.
async function stopDoor(child) {
  child.removeAllListeners('message');
  if (child.exitCode !== null || child.signalCode !== null) return;
  const stopped = once(child, 'exit');
  const timeout = setTimeout(() => child.kill(), 3000);
  try {
    if (child.connected) child.disconnect();
    const [code] = await stopped;
    assert.equal(code, 0, 'door exited cleanly after disconnect');
  } finally { clearTimeout(timeout); }
}

test('sound is squeezed at the right speed and loudness', () => {
  const pieces = [], q = squeeze(b => pieces.push(b)), n = 32768, tone = new Int16Array(n * 2);
  for (let i = 0; i < n; i++) tone[i * 2] = tone[i * 2 + 1] = Math.round(12000 * Math.sin(i / 32768 * 440 * 2 * Math.PI));
  for (let i = 0; i < tone.length; i += 1000) q.push(tone.subarray(i, i + 1000), 32768);
  const all = Buffer.concat(pieces), open = b => { b = ~b & 255; const v = ((b & 15) * 8 + 132 << (b >> 4 & 7)) - 132; return b & 128 ? -v : v; };
  assert.ok(Math.abs(all.length - RATE) <= RATE / 20 + 1, `${all.length}`);
  for (let i = 0; i < all.length; i += 7) assert.ok(Math.abs(open(all[i]) - 12000 * Math.sin((i + .5) / RATE * 440 * 2 * Math.PI)) < 900, `${i}`);
});

test('two callers share a door, with saves of their own, and only free games on the shelf', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'retro-')), mine = at(`../games/zz-not-free-${process.pid}.gb`), seen = new Map();
  const free = scan([GAMES]).filter(g => g.source).length;
  copyFileSync(at('data/dmg-acid2.gb'), mine);
  const child = fork(at('../src/door.js'), [], { serialization: 'advanced' }), send = m => child.send(m);
  try {
    const got = id => seen.get(id) ?? seen.set(id, { frames: 0, bytes: 0, text: '', end: null }).get(id);
    await new Promise(ok => child.on('message', m => {
      if (m.t === 'ready') return ok();
      const c = got(m.id);
      if (m.t === 'frame') { c.frames++; c.text = [...m.ch].map(v => v ? String.fromCodePoint(v) : '').join(''); send({ t: 'shown', id: m.id }); }
      if (m.t === 'probe') send({ t: 'heard', id: m.id });
      if (m.t === 'stream') { assert.equal(m.rate, RATE); c.bytes += m.data.length; }
      if (m.t === 'end') c.end = m;
    }));
    send({ t: 'open', id: 1, cols: 80, rows: 25, saves: join(dir, 'one'), sound: true }); send({ t: 'open', id: 2, cols: 80, rows: 25, saves: join(dir, 'two'), colors: 16 });
    await sleep(900);
    assert.match(got(1).text, new RegExp(` ${free} games? `)); // the one added above is not counted
    for (const ch of '/domino') send({ t: 'press', id: 1, name: ch, down: true });
    send({ t: 'press', id: 1, name: 'enter', down: true }); send({ t: 'press', id: 1, name: 'enter', down: false });
    await sleep(600); const before = { ...got(1) }; await sleep(2000);
    const rate = (got(1).bytes - before.bytes) / 2; assert.ok(rate > RATE * 0.85 && rate < RATE * 1.15, `${rate}`); assert.ok(got(1).frames - before.frames > 40);
    assert.equal(got(2).bytes, 0);
    send({ t: 'link', id: 1, maxFPS: 4 });
    const limited = { ...got(1) };
    await sleep(1000);
    const frames = got(1).frames - limited.frames;
    assert.ok(frames > 0 && frames <= 7, 'lower caller frame limit');
    assert.ok(got(1).bytes - limited.bytes > RATE * .75, 'clock continues at full speed');
    send({ t: 'close', id: 1 }); send({ t: 'key', id: 2, key: { name: 'escape' } }); await sleep(400);
    assert.equal(got(1).end.reason, 'closed'); assert.equal(got(2).end.reason, 'left');
    assert.ok(readdirSync(join(dir, 'one')).some(f => f.endsWith('.last'))); assert.ok(!existsSync(join(dir, 'two')) || !readdirSync(join(dir, 'two')).some(f => f.endsWith('.last')));
  } finally {
    try { await stopDoor(child); }
    finally { rmSync(mine, { force: true }); rmSync(dir, { recursive: true, force: true }); }
  }
});

test('RGB door plays Domino, measures both protocols and returns to text', async () => {
  const { bitmapSurface } = await import('@lowtolerance/taf/term/bitmap');
  const caps = {kittyGraphics:true,sixel:true,cellWidth:8,cellHeight:16};
  const displays = ['kitty','sixel'].map(mode => bitmapSurface(caps,mode));
  const bytes = [0,0];
  const dir = mkdtempSync(join(tmpdir(),'retro-ipc-'));
  const child = fork(at('../src/door.js'), [], {serialization:'advanced'});
  const send = message => child.send({id:3,...message});
  let count = 0, cleared = false, resumed = false, end;
  try {
    child.on('message', m => {
      if (m.t === 'ready') send({t:'open',cols:80,rows:25,saves:dir,rgb565:true});
      if (m.t === 'probe') send({t:'heard'});
      if (m.t === 'end') end = m;
      if (m.t === 'clearBitmap') cleared = true;
      if (m.t === 'frame') {
        assert.ok(!count || cleared, 'do not send a blank cell grid before each bitmap');
        if (cleared) resumed = true;
        send({t:'shown'});
      }
      if (m.t === 'rgb565') {
        assert.equal(m.cols,80);
        assert.equal(m.rows,25);
        displays.forEach((display,i) => {
          const data = display.draw(m,m.cols,m.rows);
          assert.ok(data.length);
          bytes[i] += data.length;
        });
        if (++count === 60) send({t:'textOnly'});
        send({t:'shown'});
      }
    });
    await sleep(900);
    for (const name of [...'/domino','enter']) {
      send({t:'press',name,down:true});
      send({t:'press',name,down:false});
    }
    for (let n=0; n<100 && !resumed; n++) await sleep(100);
    assert.ok(resumed && count >= 60, JSON.stringify({resumed,count,cleared}));
    const before = count;
    send({t:'rgb565'});
    for (let n=0;n<60 && count===before;n++) await sleep(50);
    assert.ok(count>before, 'the original pixel grant resumes after pressure clears');
    send({ t: 'close' });
    for (let n = 0; n < 60 && !end; n++) await sleep(50);
    assert.equal(end?.reason, 'closed');
    assert.ok(readdirSync(dir).some(f => f.endsWith('.last')));
    console.log('Domino bytes/sec normalized to 30 fps (Kitty, Sixel)',bytes.map(b => b*30/count));
  } finally {
    try { await stopDoor(child); }
    finally { rmSync(dir, { recursive: true, force: true }); }
  }
});

test('a missing RGB acknowledgement pauses the cartridge stream until the caller returns', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'retro-stall-'));
  const child = fork(at('../src/door.js'), [], { serialization: 'advanced' });
  const send = message => child.send({ id: 1, ...message });
  let started = false, images = 0, streams = 0, resumed = false, end;
  const until = async condition => {
    for (let n = 0; n < 100 && !condition(); n++) await sleep(50);
    assert.ok(condition(), 'door did not reach expected state');
  };
  try {
    child.on('message', m => {
      if (m.t === 'ready') send({ t: 'open', cols: 80, rows: 25, saves: dir, rgb565: true, sound: true });
      if (m.t === 'probe') send({ t: 'heard' });
      if (m.t === 'frame') {
        send({ t: 'shown' });
        if (!started) {
          started = true;
          for (const name of [...'/domino', 'enter']) send({ t: 'press', name, down: true });
        }
      }
      if (m.t === 'rgb565') { images++; if (resumed) send({ t: 'shown' }); }
      if (m.t === 'stream') streams++;
      if (m.t === 'end') end = m.reason;
    });
    await until(() => images > 0 && streams > 0);
    await sleep(900); // 700 ms grace plus a margin for the last IPC message
    const before = streams;
    await sleep(300);
    assert.equal(images, 1);
    assert.equal(streams, before);
    resumed = true;
    send({ t: 'shown' });
    await until(() => images >= 3 && streams > before);
    send({ t: 'close' });
    await until(() => end);
    assert.equal(end, 'closed');
  } finally {
    try { await stopDoor(child); }
    finally { rmSync(dir, { recursive: true, force: true }); }
  }
});

test('the IPC shelf uses the board display profile even on a truecolor cell transport', async () => {
  const saves = mkdtempSync(join(tmpdir(), 'retro-profile-'));
  const child = fork(at('../src/door.js'), [], { serialization: 'advanced' });
  const send = msg => child.send({ id: 1, ...msg });
  const colors = [256, 16, 'truecolor'];
  try {
    await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(Error('no shelf repaint')), 5000);
      child.on('message', m => {
        if (m.t === 'ready') send({ t: 'open', cols: 80, rows: 25, saves, display: { color: colors[0], reducedMotion: true } });
        if (m.t === 'probe') send({ t: 'heard' });
        if (m.t !== 'frame') return;
        const color = colors.shift(), high = Math.max(...m.fg, ...m.bg);
        if (!(color === 16 ? high < 16 : color === 256 ? high <= 255 && high > 15 : high > 255)) {
          clearTimeout(timeout);
          return reject(Error('unexpected shelf color ' + high + ' at ' + color));
        }
        send({ t: 'shown' });
        if (colors.length) send({ t: 'link', display: { color: colors[0] } });
        else { clearTimeout(timeout); resolve(); }
      });
    });
  } finally {
    try { await stopDoor(child); }
    finally { rmSync(saves, { recursive: true, force: true }); }
  }
});
