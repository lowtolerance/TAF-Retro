import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CARTRIDGES } from './data/cartridges.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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

test('deduplication preserves original save keys and separates hardware modes of the same bytes', t => {
  const folder = mkdtempSync(join(tmpdir(), 'retro-modes-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const write = (name, bytes) => writeFileSync(join(folder, name), bytes);
  const gb = data('dmg-acid2.gb'), card = Buffer.alloc(8192);
  write('plain.gb', gb);
  write('base.pce', card);
  const original = scan(folder).map(g => g.id);
  write('copy.gb', gb);
  write('border.SGB', gb);
  write('enhanced.sgx', card);
  const ids = Object.fromEntries(scan(folder).map(g => [g.system, g.id]));
  assert.deepEqual([ids.pce, ids.gb], original);
  assert.equal(ids.sgb, ids.gb + '_sgb');
  assert.equal(ids.sgx, ids.pce + '_sgx');
  assert.equal(scan(folder).length, 4);
});

test('new system detection checks cartridge sizes and the Pokémon mini signature', () => {
  assert.equal(systemOf('test.min', Buffer.alloc(32768)), null);
  assert.equal(systemOf('test.min', CARTRIDGES.min).id, 'min');
  assert.equal(systemOf('test.min', CARTRIDGES.min.subarray(0, 0x2101)), null);
  assert.equal(systemOf('test.VB', CARTRIDGES.vb).id, 'vb');
  assert.equal(systemOf('test.vboy', Buffer.alloc(1024)).id, 'vb');
  assert.equal(systemOf('test.vb', Buffer.alloc(1000)), null);
  assert.equal(systemOf('test.sgb', Buffer.alloc(12)), null);
  assert.equal(systemOf('test.sgx', Buffer.alloc(8191)), null);
});

test('XO-CHIP repeated clears, independent planes, scroll, restore and palette changes refresh the picture', async () => {
  // Draw on both planes. Clear the first twice, scroll the second and erase it.
  const rom = Buffer.from('f301a218d001f10100e000e0f20100fb00e000fe121400008080', 'hex');
  const core = await start('chip8', rom, { chip8_tickrate: '1' });
  function next() {
    assert.equal(core.run(), true);
    assert.equal(core.sound.length, 1470);
    assert.equal(core.sound.some(Boolean), false);
    return core.frame.pixels[0];
  }
  const blank = next();
  next();
  const both = next(), saved = core.save();
  assert.notEqual(both, blank);
  next();
  const second = next();
  assert.notEqual(second, both);
  assert.notEqual(second, blank);
  assert.equal(next(), second);
  next();
  assert.equal(next(), blank);
  assert.equal(core.frame.pixels[8], second);
  next();
  assert.equal(core.frame.pixels[8], blank);
  assert.ok(core.load(saved));
  assert.equal(next(), both);
  assert.equal(next(), second);
  core.option('chip8_fillColor2', '#00FF00');
  assert.equal(next(), 0x07e0);
  core.reset();
  assert.equal(next(), blank);
});
