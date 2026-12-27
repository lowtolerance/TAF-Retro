import test from 'node:test';
import assert from 'node:assert/strict';
import { MemoryTransport } from '@lowtolerance/taf/transport/memory';
import { TerminalSession } from '@lowtolerance/taf/session';
import { runApp } from '@lowtolerance/taf/runtime';
import { createRetro } from '../src/app.js';
import { memoryStorage } from '../src/engine.js';
import { serve } from '../src/web.js';

test('destinations select a local tab or game without starting a game', async () => {
  const games = [
    { title: 'First', id: 'one', system: 'gb' },
    { title: 'Second', id: 'two', system: 'nes' },
  ];
  async function inspect(destination, list = games) {
    const transport = new MemoryTransport({ cols:80, rows:25, cells:true,
      caps:{ encoding:'cp437', color:16 } });
    const session = new TerminalSession(transport);
    let view;
    try {
      await runApp(session, createRetro({ games:list, storage:memoryStorage(), destination }), {
        previews:false,
        stats: state => { if (!view) { view = state; transport.send({ name:'escape' }); } },
      });
    } finally { session.close(); }
    assert.equal(view.playing, false);
    return view;
  }
  assert.equal((await inspect('/retro/nes')).count, 1);
  assert.equal((await inspect('/retro/nes')).picked, 'Second');
  assert.equal((await inspect('/retro/game/two')).picked, 'Second');
  assert.equal((await inspect('/retro/game/two', [...games, games[1]])).picked, 'First');
  assert.equal((await inspect('/retro/favorites')).count, 0);
  assert.equal((await inspect('/retro/recent')).tab, 'Recent');
  for (const path of [undefined, '/retro', '/retro/game/../two', '/retro/missing'])
    assert.equal((await inspect(path)).tab, 'All');
});

test('nested browser paths serve the live shell and keep module URLs rooted', async t => {
  const server = await serve({host:'127.0.0.1', port:0, games:[]});
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = 'http://127.0.0.1:' + server.address().port;
  for (const path of ['/retro/nes', '/retro/game/two']) {
    const page = await fetch(base + path);
    assert.equal(page.status, 200);
    assert.match(await page.text(), /<base href="\/">/);
  }
  assert.equal((await fetch(base + '/retro/nes/other')).status, 404);
});
