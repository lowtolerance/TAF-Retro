import { bitmapSurface } from '@lowtolerance/taf/term/bitmap';

// The session owns presentation, byte limits and retirement on resize, text
// flush, or shutdown. Keep Retro's own cell renderer for the fallback.
export function gameDisplay(session, caps, request) {
  const surface = bitmapSurface(caps, request);
  if (surface.mode === 'text') return;
  return {
    mode: surface.mode,
    clear() { surface.release(session); },
    show(frame) { return surface.present(session, frame, { clear: true }); },
  };
}
