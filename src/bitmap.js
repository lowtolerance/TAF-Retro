import { bitmapSurface } from '@lowtolerance/taf/term/bitmap';

export function gameDisplay(caps, request, write) {
  const surface = bitmapSurface(caps, request);
  if (surface.mode === 'text') return;
  let last;
  function clear() {
    const bytes = surface.clear();
    last = undefined;
    if (bytes) write(bytes, true);
  }
  return {
    clear,
    show(frame, cols, rows) {
      const size = [cols, rows, frame.width, frame.height].join('/');
      if (last !== size) clear();
      const data = surface.draw(frame, cols, rows);
      if (!data) { clear(); return false; }
      last = size;
      if (write(data, false) === false) { clear(); return false; }
      return true;
    }
  };
}
