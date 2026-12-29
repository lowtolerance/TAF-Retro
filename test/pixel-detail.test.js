import test from 'node:test';
import assert from 'node:assert/strict';
import { Screen } from '@lowtolerance/taf/term/screen';
import { makeCaps } from '@lowtolerance/taf/term/caps';
import { PixelSurface } from '../src/pixels.js';

const quadrants = ' ▘▝▀▖▌▞▛▗▚▐▜▄▙▟█';
function draw(width, height, value, options = {}, cells = 1) {
  const screen = new Screen(cells, 1);
  const frame = { width, height, pitch: width,
    pixels: Uint16Array.from({ length: width * height }, (_, i) => value(i % width, Math.floor(i / width))) };
  new PixelSurface().draw(screen, frame, { x: 0, y: 0, w: cells, h: 1 }, {quality: 0, ...options});
  return screen;
}

function intensities(screen) {
  const {ch, fg, bg} = screen.get(0, 0);
  const bits = quadrants.indexOf(ch);
  assert.ok(bits >= 0);
  return [0, 1, 2, 3].map(i => (bits & (1 << i) ? fg : bg) & 255);
}

test('a stroke straddling a sample edge contributes equally on both sides', () => {
  for (const vertical of [true, false]) {
    const stroke = draw(5, 5, (x, y) => (vertical ? x : y) === 2 ? 0 : 0xffff);
    const values = intensities(stroke);
    assert.equal(new Set(values).size, 1);
    assert.ok(values[0] > 150 && values[0] < 210);
  }
});

test('a fine outline on a light field has the same contrast as its inverse', () => {
  const ink = bg => intensities(draw(12, 16, (x, y) => x === 2 && y < 8 ? bg ^ 0xffff : bg));
  const light = ink(0), dark = ink(0xffff);
  assert.ok(light[0] > 42 && dark[0] < 213);
  assert.equal(light[0] + dark[0], 255);
  assert.deepEqual(light.slice(1), [0, 0, 0]);
  assert.deepEqual(dark.slice(1), [255, 255, 255]);
});

test('classic mode selects legal bright foreground splits for both stroke directions', () => {
  for (const [glyph, bright] of [['▌', x => x < 3], ['▐', x => x >= 3],
    ['▀', (_, y) => y < 4], ['▄', (_, y) => y >= 4]]) {
    const screen = draw(6, 8, (x, y) => bright(x, y) ? 0xffff : 0, {classic: true});
    const {ch, fg, bg} = screen.get(0, 0);
    assert.equal(ch, glyph);
    assert.equal(fg, 15);
    assert.equal(bg, 0);
    const caps = makeCaps('ansi');
    assert.equal(caps.decode(caps.encode(ch)), glyph);
  }
});

test('magnification stays inside the right and bottom edges of a padded crop', () => {
  const pixels = new Uint16Array(8 * 4);
  for (const i of [9, 10, 17, 18]) pixels[i] = 0xffff;
  const screen = new Screen(7, 6);
  new PixelSurface().draw(screen, {
    width: 4, height: 4, pitch: 8, pixels, crop: { x: 1, y: 1, w: 2, h: 2 },
  }, { x: 0, y: 0, w: 7, h: 6 });
  assert.ok(screen.bg.every(c => (c & 0xffffff) === 0xffffff));
});
