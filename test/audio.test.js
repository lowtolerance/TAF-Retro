import test from 'node:test';
import assert from 'node:assert/strict';
import { createSession, Mixer } from '@lowtolerance/taf-audio';
import { Core, PAD } from '../src/engine.js';
import { retroSound } from '../src/audio.js';
import { SYSTEMS } from '../src/systems.js';
import { GAMES, loadCore, scan } from '../src/library.js';

test('a running game is heard, evenly, from core to speaker', async () => {
  const game = scan(GAMES).find(g => g.id && /squirrel/i.test(g.title)), core = new Core({ module: await loadCore(SYSTEMS[game.system].core), rom: await game.load() });
  const mixer = new Mixer(new Map(), 48000), session = createSession({ sink: { open: (id, o) => mixer.open(id, o), push: (id, s, r) => mixer.push(id, s, r), stop: id => mixer.stop(id), level: (id, v) => mixer.setLevel(id, v) } });
  const sound = retroSound(session.service);
  sound.push(new Int16Array(8), 48000); // nobody is listening yet
  assert.equal(mixer.voices.size, 0);
  session.grant(true);
  const seconds = 12, l = new Float32Array(48000 * seconds), r = new Float32Array(l.length);
  let made = 0, starts = 0, was = false;
  for (let at = 0, frame = 0; at < l.length; at += 128) {
    while (frame / core.fps <= at / 48000) { core.run(frame % 60 < 4 && frame > 100 ? PAD.start : 0); made += core.sound.length / 2; sound.push(core.sound, core.rate); frame++; }
    mixer.render(l.subarray(at, at + 128), r.subarray(at, at + 128), Math.min(128, l.length - at));
    const { running } = mixer.voices.values().next().value.source; if (running && !was) starts++; was = running;
  }
  assert.ok(Math.abs(made / core.rate - seconds) < 0.1, 'a second of play makes a second of sound');
  assert.equal(starts, 1, 'it never ran dry');
  assert.ok(l.some(v => Math.abs(v) > 0.02), 'and it is not silence');
  sound.stop(); mixer.render(l, r, 4800);
  assert.equal(mixer.voices.size, 0);
});
