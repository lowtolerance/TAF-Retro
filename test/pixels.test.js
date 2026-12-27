import test from 'node:test';
import assert from 'node:assert/strict';
import { Screen } from '@lowtolerance/taf/term/screen';
import { PixelSurface } from '../src/pixels.js';

const area = { x: 1, y: 1, w: 6, h: 4 };
const picture = () => ({
  width: 12, height: 8, pitch: 14,
  pixels: Uint16Array.from({ length: 14 * 8 }, (_, i) => i * 1973),
  before: Uint16Array.from({ length: 14 * 8 }, (_, i) => i * 4507),
});

// Compare glyphs, colors, attributes and change counts with the same sequence
// of uncached samples. Plain number arrays preserve the full RGB565 values.
function compare() {
  const cached = new PixelSurface(), reference = new PixelSurface();
  return (frame, options = {}, at = area, reset = false) => {
    const actual = new Screen(12, 8), expected = new Screen(12, 8);
    actual.fill(0, 0, 12, 8, '!');
    expected.fill(0, 0, 12, 8, '!');
    if (reset) { cached.reset(); reference.reset(); }
    const plain = { ...frame, pixels: [...frame.pixels], before: frame.before && [...frame.before] };
    const changed = cached.draw(actual, frame, at, options);
    assert.equal(changed, reference.draw(expected, plain, at, options));
    assert.deepEqual(actual.snapshot(), expected.snapshot());
    return actual.snapshot();
  };
}

test('repeated frame pairs redraw a fresh screen and detect both reused buffers changing', () => {
  const draw = compare(), frame = picture();
  const original = draw(frame);
  assert.deepEqual(draw(frame), original);
  frame.pixels[0] ^= 0xffff;
  const changed = draw(frame);
  assert.notDeepEqual(changed, original);
  frame.before[7 * frame.pitch + 11] ^= 0xffff;
  const blended = draw(frame);
  assert.notDeepEqual(blended, changed);
  assert.deepEqual(draw({ ...frame, pixels: frame.pixels.slice(), before: frame.before.slice() }), blended);
  const single = draw({ ...frame, before: false });
  assert.notDeepEqual(single, blended);
  assert.deepEqual(draw({ ...frame, before: null }), single);
  draw(frame);
});

test('sampling respects geometry, crop, gamma, block mode, quality changes and resets', () => {
  const draw = compare(), frame = picture();
  for (const options of [{}, { gamma: 1.5 }, { blocks: 'sextant' }, { classic: true },
    { blocks: 'half' }, { quality: 4 }, { quality: 0 }]) {
    draw(frame, options);
    draw(frame, options, { ...area, x: 4, y: 3 });
    draw(frame, options, area, true);
  }
  draw(frame);
  draw({ ...frame, pitch: 13 });
  draw({ ...frame, width: 10 });
  draw({ ...frame, crop: { x: 1, y: 2, w: 8, h: 4 } });
  draw(frame, {}, { ...area, w: 5, h: 3 });
  draw(frame);
});

test('only identical pairs within 32 KiB reuse the sampler', t => {
  // Count linear-light sample operations on one cell, with no timing threshold.
  const sqrt = t.mock.method(Math, 'sqrt');
  const surface = new PixelSurface(), screen = new Screen(1, 1);
  const frame = { pixels: new Uint16Array(8192), before: new Uint16Array(8192), pitch: 128, width: 128, height: 64 };
  const draw = () => {
    const count = sqrt.mock.callCount();
    surface.draw(screen, frame, { x: 0, y: 0, w: 1, h: 1 });
    return sqrt.mock.callCount() > count;
  };
  assert.ok(draw());
  assert.equal(draw(), false);
  frame.before[8191] = 1;
  assert.ok(draw());
  surface.reset();
  assert.ok(draw());
  frame.before = new Uint16Array(8193);
  assert.ok(draw());
  assert.ok(draw());
  frame.pixels = new Uint16Array(256 * 240);
  Object.assign(frame, { width: 256, height: 240, pitch: 256, before: null });
  assert.ok(draw());
  assert.ok(draw());
});
