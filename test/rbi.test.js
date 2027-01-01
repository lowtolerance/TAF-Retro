import test from 'node:test';
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { crc32, inflateSync } from 'node:zlib';
import { toRGB, PAD } from '../src/engine.js';

// Keep regression tests runnable after npm install --omit=optional.
let installed = true;
try { import.meta.resolve('@lowtolerance/rbi'); }
catch (error) { if (error.code !== 'ERR_MODULE_NOT_FOUND') throw error; installed = false; }
const rbiTest = installed ? test : test.skip;
const { createRbi } = installed ? await import('../src/rbi.js') : {};
const { Engine } = installed ? await import('@lowtolerance/rbi') : {};
const answer = (session, code = 'A', seq = 0) => '\x1b_RBI1;' + code + ';' + session + ';' + seq + '\x1b\\';

// Independent consumer. Validate APC ordering, checksums, dictionary continuity
// and the pixels reconstructed from each packet, including unchanged frames.
function unpack({ kind, session, sequence, data }, decodeAudio) {
  const chunks = data.split('\x1b\\');
  assert.equal(chunks.pop(), '');
  let prefix = '', encoded = '';
  for (const [i, part] of chunks.entries()) {
    const [token, op, sid, seq, ix, more, block] = part.split(';');
    assert.equal(token, '\x1b_RBI1');
    assert.equal(+sid, session);
    assert.equal(+seq, sequence);
    assert.equal(+ix, i);
    assert.equal(+more, +(i + 1 < chunks.length));
    if (!i) prefix = 'RBI1;' + op + ';' + sid + ';' + seq + ';';
    assert.equal('RBI1;' + op + ';' + sid + ';' + seq + ';', prefix);
    encoded += block;
  }
  const all = Buffer.from(encoded, 'base64'), body = all.subarray(0, -4);
  assert.equal(all.readUInt32LE(body.length), crc32(body, crc32(prefix)));
  if (kind === 'setup') {
    assert.match(prefix, /^RBI1;S;/);
    const { setup, colorDeltas, images } = JSON.parse(inflateSync(body));
    let c = 0;
    if (colorDeltas) setup.colors = colorDeltas.map(d => c += d);
    return new Engine(setup, images, decodeAudio);
  }
  if (prefix.startsWith('RBI1;F;')) return { packet: body };
  assert.match(prefix, /^RBI1;K;/);
  assert.equal(body.readUInt32LE(0), 12);
  assert.equal(body.readUInt16LE(10), 1);
  return { frame: body.readUInt32LE(4), pad: body.readUInt16LE(8), sum: body.readUInt32LE(12), packet: body.subarray(16) };
}

function decode(engine, message) {
  const { packet, frame, pad, sum } = unpack(message);
  const { picture } = engine.frame(packet);
  const bgra = Buffer.alloc(4 * picture.length);
  for (let i = 0; i < picture.length; i++) bgra.writeUInt32LE((picture[i] | 0xff000000) >>> 0, i * 4);
  if (sum !== undefined) assert.equal(crc32(bgra), sum);
  return { frame, pad, sum, picture };
}

const area = { x: 1, y: 1, w: 64, h: 48 };
function source() {
  const pixels = new Uint16Array(70 * 50);
  for (let i = 0; i < pixels.length; i++) pixels[i] = i * 613;
  return { width: 67, height: 50, pitch: 70, pixels };
}
rbiTest('RBI1 reconstructs pitch, crop, changes and a fresh redraw after reset', () => {
  const sent = [], rbi = createRbi({ send: m => sent.push(m), state: true });
  const frame = source();
  const show = n => rbi.present(frame, area, n, PAD.left);
  assert.equal(show(1), 'pending');
  assert.equal(show(2), 'pending');
  assert.equal(sent.length, 1);
  const first = sent.shift();
  const run = start => {
    const engine = unpack(start);
    assert.ok(rbi.reply(answer(start.session)));
    for (let i = 1; i <= 4; i++) {
      assert.equal(show(100 + i), 'frame');
      const m = sent.shift();
      assert.equal(m.sequence, i);
      const result = decode(engine, m);
      assert.equal(result.frame, 100 + i);
      assert.equal(result.pad, PAD.left);
      const raw = toRGB(frame);
      for (let y = 0; y < area.h; y++) for (let x = 0; x < area.w; x++) {
        const k = ((y + area.y) * frame.width + x + area.x) * 3;
        assert.equal(result.picture[y * area.w + x], raw[k] << 16 | raw[k + 1] << 8 | raw[k + 2]);
      }
      if (i === 1) frame.pixels.copyWithin(0, frame.pitch * 3);
      if (i === 2) frame.pixels.fill(0xf800, 86, 1120);
    }
  };
  run(first);
  assert.equal(rbi.reply(answer(first.session, 'N', 3)), true);
  assert.equal(sent.shift().kind, 'end');
  assert.equal(show(10), 'pending');
  const second = sent.shift();
  assert.notEqual(first.session, second.session);
  assert.equal(rbi.reply(answer(first.session)), false);
  run(second);
  rbi.end(); rbi.end();
  assert.deepEqual(sent.map(m => m.kind), ['end']);
});

rbiTest('missing, revoked and repeatedly rejected grants fall back to cells and isolate callers', () => {
  let now = 0;
  const sent = [], make = () => createRbi({ send: m => sent.push(m), clock: () => now });
  const a = make(), b = make(), c = make(), show = r => r.present(source(), area, 87, PAD.start);
  for (const r of [a, b]) assert.equal(show(r), 'pending');
  assert.equal(a.reply(answer(sent[1].session)), false);
  assert.equal(a.reply('not an APC'), false);
  assert.equal(b.reply(answer(sent[1].session)), true);
  now = 3000;
  assert.equal(show(a), false); assert.equal(show(a), false);
  assert.equal(show(b), 'frame');
  assert.equal(unpack(sent.at(-1)).frame, undefined);
  b.disable(); assert.equal(show(b), false);
  for (let i = 0; i < 3; i++) {
    assert.equal(show(c), 'pending');
    assert.ok(c.reply(answer(sent.at(-1).session, 'N')));
  }
  assert.equal(show(c), false);
});

rbiTest('the stock door launches a catalog game, applies real pad input, recovers and returns to cells', { timeout: 15000 }, async t => {
  const saves = mkdtempSync(join(tmpdir(), 'retro-rbi-'));
  const child = fork(new URL('../src/door.js', import.meta.url), [], { serialization: 'advanced', env: { ...process.env, RETRO_GAMES: '' } });
  t.after(() => { child.kill(); rmSync(saves, { force: true, recursive: true }); });
  const send = m => child.send({ id: 1, ...m });
  const done = once(child, 'exit');
  await new Promise((resolve, reject) => {
    let engine, id, seq, resets = 0, presses = 0, last = -1, revoked = false, menu = false, returned = false;
    const check = m => {
      if (m.t === 'ready') return send({ t: 'open', cols: 80, rows: 25, saves, gameId: 'b7b869f44ef6bfea', rbi: true, rbiState: true });
      if (m.t === 'probe') return send({ t: 'heard' });
      if (m.t === 'end') {
        assert.equal(m.reason, 'closed', m.error);
        assert.ok(returned);
        resolve();
        return;
      }
      if (m.t === 'frame') {
        send({ t: 'shown' });
        if (revoked) { returned = true; send({ t: 'close' }); }
        else if (menu) { menu = false; send({ t: 'key', key: { name: 'escape' } }); }
        return;
      }
      if (m.t !== 'rbi' || m.kind === 'end') return;
      if (m.kind === 'setup') {
        assert.notEqual(m.session, id);
        id = m.session; seq = 0; engine = unpack(m);
        assert.deepEqual([engine.w, engine.h], [256, 224]);
        send({ t: 'rbi', data: answer(id) });
        return;
      }
      assert.equal(m.session, id); assert.equal(m.sequence, ++seq);
      const { frame, pad } = decode(engine, m);
      assert.ok(frame >= last); last = frame;
      send({ t: 'shown' });
      if (!presses && frame >= 65 || presses === 1 && frame >= 115) {
        send({ t: 'key', key: { name: 'enter' } }); presses++;
      } else if (presses === 2 && frame >= 200) {
        send({ t: 'press', name: 'right', down: true }); presses++;
      } else if (presses === 3 && pad & PAD.right) {
        send({ t: 'press', name: 'right', down: false });
        send({ t: 'rbi', data: answer(id, 'N', seq) }); resets = id; presses++;
      } else if (presses === 4 && resets !== id && !(pad & PAD.right)) {
        menu = true; presses++; send({ t: 'key', key: { name: 'escape' } });
      } else if (presses === 5 && !menu && !revoked) {
        revoked = true; send({ t: 'rbiOff' });
      }
    };
    child.on('message', m => { try { check(m); } catch (error) { reject(error); } });
    done.then(() => reject(new Error('Door exited early')), reject);
  });
});

const Opus = await import('opusscript').then(m => m.default, error => {
  if (error.code !== 'ERR_MODULE_NOT_FOUND') throw error;
});
rbiTest('live mono Opus streams bounded PCM and discards old audio on reset and stop', { skip: !Opus }, t => {
  const sent = [], frame = source();
  const rbi = createRbi({ send: message => sent.push(message), Opus });
  t.after(() => rbi.end());
  const show = () => rbi.present(frame, area, 1, 0);
  function start() {
    assert.equal(show(), 'pending');
    const setup = sent.at(-1);
    const decoder = new Opus(48000, 1, Opus.Application.AUDIO);
    t.after(() => decoder.delete());
    const engine = unpack(setup, bytes => {
      const pcm = decoder.decode(Buffer.from(bytes));
      return new Int16Array(pcm.buffer, pcm.byteOffset, pcm.byteLength / 2);
    });
    assert.equal(engine.stream.sides, 1);
    assert.equal(engine.stream.rate, 48000);
    assert.ok(rbi.reply(answer(setup.session)));
    return () => {
      assert.equal(show(), 'frame');
      return engine.frame(unpack(sent.at(-1)).packet).samples;
    };
  }
  const silence = new Int16Array(1920), pulse = new Int16Array(1920);
  pulse[128] = pulse[129] = 22000;
  const read = start();
  rbi.audio.push(silence, 48000);
  assert.deepEqual(read(), silence);
  rbi.audio.push(pulse.subarray(0, 960), 48000);
  assert.equal(read().length, 0);
  rbi.audio.push(pulse.subarray(960), 48000);
  const samples = read();
  assert.equal(samples.length, 1920);
  assert.ok(samples.some(v => Math.abs(v) > 100));
  for (let i = 0; i < samples.length; i += 2) assert.equal(samples[i], samples[i + 1]);
  rbi.audio.push(new Int16Array(2 * 44100), 44100);
  assert.equal(read().length, 2 * 6 * 960);
  rbi.audio.push(pulse, 48000);
  assert.ok(rbi.reply(answer(sent.at(-1).session, 'N')));
  const fresh = start();
  assert.equal(fresh().length, 0);
  rbi.audio.push(new Int16Array(2 * 882), 44100);
  assert.deepEqual(fresh(), silence);
  rbi.audio.push(pulse, 48000);
  rbi.audio.stop(); rbi.audio.stop();
  assert.equal(sent.at(-1).kind, 'end');
  assert.equal(start()().length, 0);
});
