import test from 'node:test';
import assert from 'node:assert/strict';
import { MemoryTransport } from '@lowtolerance/taf/transport/memory';
import { makeCaps } from '@lowtolerance/taf/term/caps';
import { createRetro, fit, loadCore, memoryStorage, play, scan, GAMES } from '../src/index.js';

const sleep = ms => new Promise(r => setTimeout(r, ms));
const domino = scan([GAMES]).find(g => g.title === 'Squirrel Domino'), shelf = [domino, { ...domino, id: 'second', title: 'Another Game' }, { ...domino, id: 'third', title: 'Zebra' }];
async function call({ caps = makeCaps('web'), cols = 80, rows = 25, answers = 0, storage = memoryStorage(), games = shelf, hang = false }, script) {
  const t = new MemoryTransport({ cols, rows, caps }), seen = { text: '', bytes: 0, stats: null, storage };
  t.write = b => { seen.bytes += b.length; const s = Buffer.from(b).toString('latin1'); seen.text = (seen.text + s).slice(-400000); if (answers && s.includes('\x1b[5n')) setTimeout(() => t.send(Buffer.from('\x1b[0n')), answers); return true; };
  const press = async (keys, wait = 120) => { t.send(Buffer.from(keys)); await sleep(wait); };
  const done = play(t, createRetro({ games, core: loadCore, storage }), { stats: s => { seen.stats = s; } }).catch(e => ({ reason: e.message }));
  await sleep(500);
  try {
    await script(press, seen, t);
    if (hang) { t.close(); return await done; }
    t.send(Buffer.from('\x18'));
    return await Promise.race([done, sleep(2000).then(() => ({ reason: 'stuck' }))]);
  } finally { t.close(); }
}
const ENTER = '\r', DOWN = '\x1b[B', RIGHT = '\x1b[C', ESC = '\x1b';

test('browse, search, favorite, play, and come back', async () => {
  const storage = memoryStorage();
  const end = await call({ storage }, async (press, seen) => {
    assert.equal(seen.stats.picked, 'Another Game'); await sleep(500); assert.ok(seen.stats.preview);
    await press(DOWN); assert.equal(seen.stats.picked, 'Squirrel Domino');
    await press('/zeb'); assert.equal(seen.stats.count, 1); await press(ESC, 200); assert.equal(seen.stats.count, 3);
    await press('/domino'); await press(ENTER, 900); assert.ok(seen.stats.playing); assert.ok(seen.stats.frames > 30, `${seen.stats.frames}`);
    await press(ESC, 200); assert.ok(seen.stats.menu);
    await press('\x1b[A'); await press(ENTER, 300); assert.ok(!seen.stats.playing); // up from the top is the last line: back to the games
    await press(ESC, 200); await press('f'); await press('\t\t'); await press('\t'); await press('\t'); 
  });
  assert.equal(end.reason, 'left');
  const record = JSON.parse(new TextDecoder().decode(storage.read('library.json')));
  assert.equal(Object.values(record.games).filter(g => g.favorite).length, 1); assert.ok(record.games[domino.id].last);
});

test('a tap presses a button once, then lets go', async () => {
  await call({ games: [domino] }, async (press, seen) => {
    await press(ENTER, 700); const buttons = new Set(); const watch = setInterval(() => buttons.add(seen.stats.buttons), 5);
    await press(RIGHT, 80); await press('x', 80); assert.ok([...buttons].some(b => b & 256 && b & 128), 'moving and A together'); await sleep(700); clearInterval(watch);
    assert.equal(seen.stats.buttons, 0);
  });
});

test('a dropped line keeps your place, and the next call goes on from it', async () => {
  const storage = memoryStorage();
  await call({ storage, games: [domino], hang: true }, async press => { await press(ENTER, 900); });
  assert.ok(storage.read(`${domino.id}.last`));
  await call({ storage, games: [domino] }, async (press, seen) => { await press(ENTER, 400); assert.equal(seen.stats.toast, 'Back where you left off'); });
});

test('save, load and rewind', async () => {
  await call({ games: [domino] }, async (press, seen) => {
    await press(ENTER, 900); await press('\x1bOR', 100); assert.match(seen.stats.toast, /empty/);
    await press('\x1bOQ', 100); assert.match(seen.stats.toast, /Saved in slot 1/); await press('\x1bOR', 100); assert.match(seen.stats.toast, /Loaded/);
    await press('r', 60); assert.match(seen.stats.toast ?? '', /No more|Loaded/); await sleep(900); await press('r', 60); assert.doesNotMatch(seen.stats.toast ?? '', /No more/);
  });
});

test('a slow terminal gets fewer pictures, and the game keeps its speed', async () => {
  const rate = async answers => { let n; await call({ answers, games: [domino] }, async (press, seen) => { await press(ENTER, 1200); const a = { ...seen.stats }; await sleep(2000); n = { painted: (seen.stats.painted - a.painted) / 2, frames: (seen.stats.frames - a.frames) / 2 }; }); return n; };
  const fast = await rate(5), slow = await rate(400);
  assert.ok(fast.painted > 24, `fast ${fast.painted}`); assert.ok(slow.painted < 14, `slow ${slow.painted}`); assert.ok(slow.frames > 55, `${slow.frames}`);
});

test('classic terminals get 16 colors and CP437 only', async () => {
  await call({ caps: makeCaps('ansi') }, async (press, seen) => { await press(ENTER, 700); await press(ESC, 200); assert.ok(!/[34]8;[25];/.test(seen.text)); assert.ok(!seen.text.includes('\x1b[>31u')); });
});

test('it survives tiny windows and an empty shelf', async () => {
  for (const [cols, rows] of [[20, 6], [40, 12], [60, 40], [200, 60]]) assert.equal((await call({ cols, rows }, async press => { await sleep(300); await press(ENTER, 300); await press(ESC, 150); })).reason, 'left');
  assert.equal((await call({ games: [] }, async press => { await press(ENTER); await press('\t'); await press(DOWN); await press('f'); })).reason, 'left');
});

test('pictures keep their shape', () => { const a = fit(80, 24, 10 / 9, 160); assert.deepEqual(a, { x: 13, y: 0, w: 53, h: 24 }); assert.equal(fit(170, 72, 10 / 9, 160).w, 160); });

test('Kitty shelf search types the associated text while gameplay keeps the base key',async()=>{
  await call({caps:makeCaps('modern',{kittyKeyboard:true})},async(press,seen)=>{
    await press('\x1b[47;1;47u\x1b[47;1:3u');
    await press('\x1b[1094::119;1;1094u\x1b[1094;1:3u\x1b[0;;101:769:128512u');
    assert.equal(seen.stats.query,'цe\u0301😀');
    await press('\x1b[127u\x1b[127;1:3u');
    assert.equal(seen.stats.query,'цe\u0301');
  });
});
