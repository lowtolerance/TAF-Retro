import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { deflateRawSync } from 'node:zlib';
import { Core, PAD, toRGB } from '../src/engine.js';
import { loadCore, scan, unzip, GAMES } from '../src/library.js';
import { systemOf, titleOf } from '../src/systems.js';

const data = name => readFileSync(new URL(`data/${name}`, import.meta.url));
const start = async (core, rom, options) => new Core({ module: await loadCore(core), rom, options });

test('dmg-acid2: every pixel of the Game Boy accuracy picture is right', async () => {
  const c = await start('gambatte', data('dmg-acid2.gb')); for (let i = 0; i < 60; i++) c.run();
  const rgb = toRGB(c.frame), shades = [...new Set(rgb.filter((v, i) => i % 3 === 1))].sort((a, b) => a - b);
  assert.deepEqual(Buffer.from(rgb.filter((v, i) => i % 3 === 1).map(v => shades.indexOf(v))), data('dmg-acid2.ref'));
});

test('cgb-acid2: every pixel of the Game Boy Color accuracy picture is right', async () => {
  const c = await start('gambatte', data('cgb-acid2.gbc'), { gambatte_gbc_color_correction: 'disabled' }); for (let i = 0; i < 60; i++) c.run();
  const rgb = toRGB(c.frame), want = data('cgb-acid2.ref'); let off = 0;
  for (let i = 0; i < want.length; i++) if (Math.abs(rgb[i] - want[i]) > 8) off++; // the picture has 8 bits a color, the frame 5 or 6
  assert.equal(off, 0);
});

test('a saved moment plays out the same way again', async () => {
  for (const [core, file] of [['fceumm', 'squirrel_domino.nes'], ['gambatte', null]]) {
    const c = await start(core, file ? readFileSync(`${GAMES}/${file}`) : data('dmg-acid2.gb'));
    for (let i = 0; i < 200; i++) c.run(i % 40 < 5 ? PAD.start : 0);
    const saved = c.save(), go = () => { for (let i = 0; i < 90; i++) c.run(i % 30 < 9 ? PAD.a | PAD.left : 0); return Buffer.from(toRGB(c.frame)); };
    const first = go(); for (let i = 0; i < 50; i++) c.run(PAD.start);
    assert.ok(c.load(saved)); assert.ok(first.equals(go()), core);
  }
});

test('nonsense is refused, not run', async () => {
  await assert.rejects(start('fceumm', Buffer.from('not a game at all')), /does not work/);
});

test('files are recognized, and names are tidied', () => {
  const color = Buffer.alloc(0x150); color[0x143] = 0x80;
  assert.equal(systemOf('a.GB', color).id, 'gbc'); assert.equal(systemOf('a.gbc', Buffer.alloc(0x150)).id, 'gb'); assert.equal(systemOf('a.nes').id, 'nes'); assert.equal(systemOf('a.txt'), null);
  assert.equal(titleOf('Fox, The - Part 2 (USA) (Rev 1) [!].gb'), 'The Fox - Part 2'); assert.equal(titleOf('my_game.nes'), 'my game');
});

test('a game inside a zip is found', () => {
  const body = Buffer.from('hello cartridge'), packed = deflateRawSync(body), name = Buffer.from('dir/x.gb');
  const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50); local.writeUInt16LE(8, 8); local.writeUInt16LE(name.length, 26);
  const entry = Buffer.alloc(46); entry.writeUInt32LE(0x02014b50); entry.writeUInt16LE(8, 10); entry.writeUInt32LE(packed.length, 20); entry.writeUInt32LE(body.length, 24); entry.writeUInt16LE(name.length, 28);
  const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50); end.writeUInt16LE(1, 10); end.writeUInt32LE(30 + name.length + packed.length, 16);
  const file = unzip(Buffer.concat([local, name, packed, entry, name, end]));
  assert.equal(file.name, 'x.gb'); assert.ok(body.equals(file.bytes)); assert.equal(unzip(Buffer.from('nope')), null);
});

test('the shelf carries the catalog notes', () => {
  const g = scan([GAMES]).find(g => g.title === 'Squirrel Domino');
  assert.equal(g.by, 'NovaSquirrel'); assert.equal(g.system, 'nes'); assert.equal(g.load().length, g.size); assert.deepEqual(scan(['/no/such/place']), []);
});
