import { bitmapSurface, graphicsMode } from '@lowtolerance/taf/term/bitmap';

// Refresh the encoder when a host changes its live protocol or geometry.
// An explicit protocol request never authorizes its alternative.
export function gameDisplay(session, initial, request, current = () => initial) {
  if (graphicsMode(initial, request) === 'text') return;
  let surface, signature;
  return {
    get mode() { return graphicsMode(current(), request); },
    clear() { surface?.release(session); },
    show(frame) {
      const caps = current(), mode = graphicsMode(caps, request);
      if (mode === 'text') { this.clear(); return false; }
      const key = [mode, caps.cellWidth, caps.cellHeight, caps.sixelColors].join('/');
      if (key !== signature) {
        this.clear();
        surface = bitmapSurface(caps, request);
        signature = key;
      }
      return surface.present(session, frame, { clear: true });
    },
  };
}
