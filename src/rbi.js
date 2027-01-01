// Host side only. The WebAssembly cores expose an RGB565 picture, so send RBI
// surface copies, fills and changed spans. No ROM or save data reaches Relay.
import { liveAudio } from './rbi-audio.js';
import { crc32 } from 'node:zlib';
import { Encoder, quantize, repaint, terminal } from '@lowtolerance/rbi';

let nextSession = 0;
const colors = Array.from({ length: 65536 }, (_, c) => {
  const r = c >> 11, g = c >> 5 & 63, b = c & 31;
  return (r << 3 | r >> 2) << 16 | (g << 2 | g >> 4) << 8 | (b << 3 | b >> 2);
});

function surface(w, h, now, state, audio) {
  const size = [w, h], session = nextSession = (nextSession + 1) >>> 0 || 1;
  const setup = { size, colors, surfaces: [size], ...audio?.setup };
  const list = quantize([['sheet', 0, -1, 0, h, 0, 0, 256, 0, 0, 256, 0, -1, 0, 0, 0]], 1, w, h);
  return {
    w, h, session, list, audio, encoder: new Encoder(), ready: false, sequence: 0, since: now,
    setup: terminal.setup(setup, [], session),
    surfaces: [{ w, h, b: new Uint16Array(w * h) }], want: new Uint16Array(w * h),
    bgra: state ? Buffer.alloc(w * h * 4) : null,
  };
}

// Each optional sample is independent. A pad bit describes input actually used
// by the core, even if the player released the button before the next paint.
function snapshot(s, frameNumber, pad) {
  const bytes = Buffer.alloc(12);
  bytes.writeUInt32LE(frameNumber >>> 0);
  bytes.writeUInt16LE(pad & 65535, 4);
  bytes.writeUInt16LE(1, 6);
  for (let i = 0; i < s.want.length; i++) s.bgra.writeUInt32LE(colors[s.want[i]] + 0xff000000, 4 * i);
  bytes.writeUInt32LE(crc32(s.bgra), 8);
  return { kind: 'snapshot', bytes };
}

/**
 * One per caller, granted only after RBI1 negotiation. send() must preserve
 * every accepted message in order. Let the existing Pace decide when to
 * sample the core, before encoding anything with a rolling dictionary.
 */
export function createRbi({ send, state = false, Opus, fallback, clock = () => performance.now() }) {
  let scene = null, disabled = false, failed = 0;
  const emit = (kind, data) => send({ kind, data, session: scene.session, sequence: scene.sequence });
  function end() {
    if (!scene) return;
    scene.audio?.stop();
    emit('end', terminal.end(scene.session));
    scene = null;
  }
  function reply(data) {
    if (!scene || typeof data !== 'string' || data.length > 64) return false;
    const receipt = terminal.reply(data);
    if (!receipt || receipt.session !== scene.session) return false;
    if (receipt.type === 'ready') scene.ready = true;
    else {
      // An unsupported scene must not keep the caller in a reset loop.
      if (++failed >= 3) disabled = true;
      end();
    }
    return true;
  }
  function present({ pixels, pitch, width, height }, { x, y, w, h }, frameNumber, pad) {
    if (disabled) return false;
    if (w < 1 || h < 1 || w > 2048 || h > 2048 || w * h > 524288 ||
        x < 0 || y < 0 || x + w > width || y + h > height || pitch < width ||
        (y + h - 1) * pitch + x + w > pixels.length) {
      end();
      return false;
    }
    if (scene && (w !== scene.w || h !== scene.h || scene.sequence === 0xffffffff)) end();
    if (!scene) {
      let stream;
      if (Opus) {
        try { stream = liveAudio(Opus); }
        catch { Opus = null; } // A codec failure must not stop gameplay.
      }
      scene = surface(w, h, clock(), state, stream);
      emit('setup', scene.setup);
      return 'pending';
    }
    const s = scene;
    if (!s.ready) {
      if (clock() - s.since < 2500) return 'pending';
      disabled = true;
      end();
      return false;
    }
    for (let row = 0, start = y * pitch + x; row < h; row++, start += pitch) {
      s.want.set(pixels.subarray(start, start + w), row * w);
    }
    const edit = repaint(s.surfaces, 0, s.want);
    const edits = edit ? [edit] : [];
    let notes;
    try { notes = s.audio?.drain(edits); }
    catch { Opus = null; end(); return false; }
    const packet = s.encoder.frame({ groups: [edits], list: s.list, notes });
    const info = state ? snapshot(s, frameNumber, pad) : undefined;
    emit('frame', terminal.frame(packet, s.session, ++s.sequence, info));
    s.surfaces[0].b.set(s.want);
    if (s.sequence >= 120) failed = 0;
    return 'frame';
  }
  const audio = Opus ? {
    push(samples, hz) {
      if (scene?.audio) {
        if (scene.ready) scene.audio.push(samples, hz);
      } else fallback?.push(samples, hz);
    },
    stop() { fallback?.stop?.(); if (scene?.audio) end(); },
  } : null;
  return { present, reply, end, audio, disable() { disabled = true; end(); } };
}
