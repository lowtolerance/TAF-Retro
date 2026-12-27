import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createSession, Mixer } from '@lowtolerance/taf-audio';
import { retroSound } from '../src/audio.js';

test('a caller-owned stream follows consent, mute, congestion and cleanup', () => {
  const mixer = new Mixer(new Map(), 48000);
  let count = 0;
  const sink = {
    open: (id, options) => mixer.open(id, options),
    push(id, samples, rate) { count++; assert.equal(rate, 48000); mixer.push(id, samples, rate); },
    stop: id => mixer.stop(id),
  };
  const session = createSession({ sink });
  const sound = retroSound(session.service);
  const push = () => sound.push(new Int16Array(1600).fill(5000), 47999.99);
  push();
  assert.equal(count, 0);
  session.grant(true);
  for (let i = 0; i < 7; i++) push();
  const left = new Float32Array(4096);
  mixer.render(left, new Float32Array(left.length), left.length);
  assert.ok(left.some(v => v > .01));
  sink.blocked = true;
  push();
  sink.blocked = false;
  session.service.mute();
  push();
  session.service.mute(false);
  session.grant(false);
  push();
  assert.equal(count, 7);
  session.grant(true);
  push();
  assert.equal(count, 8);
  sound.stop(); sound.stop();
  mixer.render(left, new Float32Array(left.length), left.length);
  assert.equal(mixer.voices.size, 0);
  assert.ok(session.granted, 'Retro does not revoke a host grant');
  session.service.dispose();
});

test('cue-only, broken or remote backends cannot interrupt the game or open speakers', () => {
  assert.equal(retroSound({ play() {} }), undefined);
  let attempts = 0;
  const failed = retroSound({ stream() { attempts++; throw Error('lost'); } });
  for (let i = 0; i < 10; i++) failed.push(new Int16Array(2), 48000);
  assert.equal(attempts, 1);
  for (const option of ['--web', '--telnet']) {
    const result = spawnSync(process.execPath, ['src/cli.js', '--audio', option], { encoding: 'utf8', timeout: 5000 });
    assert.equal(result.status, 2);
    assert.match(result.stderr, /local interactive terminal/);
  }
});
