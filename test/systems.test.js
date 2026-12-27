import test from 'node:test';
import assert from 'node:assert/strict';
import { Core, PAD } from '../src/engine.js';
import { loadCore, scan, GAMES } from '../src/library.js';
import { SYSTEMS, buttonHelp, keysFor, nameFor, systemOf } from '../src/systems.js';
import { CARTRIDGES } from './data/cartridges.js';

const start = async (id, rom, more = {}) => new Core({ module: await loadCore(SYSTEMS[id].core), rom, name: nameFor({ id: 'test', system: id, ...more }), options: { ...SYSTEMS[id].options, ...more.options } });
const middle = ({ frame: f }, x = f.width >> 1, y = f.height >> 1) => f.pixels[f.pitch * y + x];

for (const [id, rom] of Object.entries(CARTRIDGES)) test(`${SYSTEMS[id].name}: starts, draws, and hears a button`, async () => {
  const c = await start(id, rom), bit = id === 'a78' ? PAD.right : id === 'chip8' ? PAD.a : SYSTEMS[id].buttons[0][1], at = id === 'chip8' || id === 'sms' ? [2, 2] : []; // where the test draws
  const run = (n, bits) => { for (let i = 0; i < n; i++) c.run(bits); return middle(c, ...at); };
  const idle = run(200, 0), held = run(12, bit), after = run(12, 0);
  assert.notEqual(idle, held); assert.equal(after, idle);
  assert.ok(c.fps > 49 && c.fps < 76); assert.ok(c.rate > 20000 && c.rate <= 66000, `${c.rate}`);
  let n = 0; for (let i = 0; i < 60; i++) { c.run(); n += c.sound.length / 2; } assert.ok(Math.abs(n / 60 * c.fps / c.rate - 1) < 0.05, 'sound keeps time with the picture');
  const saved = c.save(); run(12, bit); assert.ok(c.load(saved)); assert.equal(run(4, 0), idle);
});

test('a picture survives the emulator asking for more memory', async () => {
  const c = await start('sms', CARTRIDGES.sms); for (let i = 0; i < 60; i++) c.run();
  const before = middle(c, 2, 2); for (let i = 0; i < 40; i++) c.load(new Uint8Array(3 << 20)); assert.equal(middle(c, 2, 2), before);
});

test('files that could be several things are read to find out', () => {
  const genesis = Buffer.alloc(1024); genesis.write('SEGA MEGA DRIVE', 0x100);
  assert.equal(systemOf('a.bin', genesis).id, 'md'); assert.equal(systemOf('a.md', genesis).id, 'md'); assert.equal(systemOf('README.md', Buffer.from('# Read me')), null);
  assert.equal(systemOf('a.bin', Buffer.alloc(4096)).id, 'a26'); assert.equal(systemOf('a.bin', Buffer.alloc(5000)), null); assert.equal(systemOf('a.sg', Buffer.alloc(9)).id, 'sms');
});

test('every button of every system has a key, and no key does two things', () => {
  for (const s of Object.values(SYSTEMS)) {
    const keys = keysFor(s), bits = new Set(keys.values());
    for (const [name, bit] of s.buttons) assert.ok(bits.has(bit), `${s.name} ${name}`);
    assert.equal(keys.size, 11 + (s.secondPad?.length ?? 0) + buttonHelp(s).reduce((n, h) => n + h.value.split(/, | or /).length, 0), s.name);
    if (!s.keypad) for (const key of 'rfvgmp') assert.ok(!keys.has(key), `${s.name} takes the ${key} shortcut`);
  }
});

test('the free games start, with the settings each one needs', async () => {
  for (const g of scan([GAMES]).filter(g => g.source)) {
    const c = await start(g.system, g.load(), g), seen = new Set();
    for (let i = 0; i < 400; i++) { c.run(i % 60 < 6 ? PAD.start | PAD.a : 0); if (i % 40 === 0) for (const v of c.frame.pixels) seen.add(v); }
    assert.ok(seen.size > 1, g.title);
  }
});

test('all 14 Virtual Boy controls reach their hardware positions on both pads', async () => {
  const c = await start('vb', CARTRIDGES.vb);
  const keys = keysFor(SYSTEMS.vb);
  const read = key => {
    for (let i = 0; i < 6; i++) c.run(keys.get(key));
    const { pixels, pitch } = c.frame;
    return Array.from({ length: 7 }, (_, i) => pixels[(112 + i) * pitch + 192]);
  };
  const idle = read();
  assert.deepEqual([c.frame.width, c.frame.height], [384, 224]);
  const buttons = ['x', 'z', 'e', 'q', 'i', 'l', 'right', 'left', 'down', 'up', 'enter', 'tab', 'j', 'k'];
  const seen = new Set();
  for (const [i, button] of buttons.entries()) {
    const pixels = read(button);
    assert.notEqual(pixels[i >> 1], idle[i >> 1], button);
    seen.add(pixels.join());
    assert.deepEqual(read(), idle);
  }
  assert.equal(seen.size, 14);
});

test('Pokémon mini EEPROM persists per cartridge, separate from the host file system', async () => {
  const first = await start('min', CARTRIDGES.min), second = await start('min', CARTRIDGES.min);
  const memory = first.battery;
  assert.equal(memory.length, 8192);
  memory[11] ^= 255;
  first.battery = memory;
  first.run();
  assert.equal(first.battery[11], memory[11]);
  assert.notEqual(second.battery[11], memory[11]);
  second.battery = first.battery;
  assert.equal(second.battery[11], memory[11]);
});
