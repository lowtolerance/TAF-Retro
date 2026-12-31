// SPDX-License-Identifier: GPL-2.0-or-later
// Opus for sound that a game mixes by itself. Optional: run `npm install opusscript@0.1.1` anywhere above this folder. Without it that sound is left out.
// clip is a second coder for whole recordings. Both have a memory, so pieces must be decoded in the order they were encoded.
export async function codec(bits = 16000, clipBits = 24000) {
  let Opus;
  try { ({ default: Opus } = await import('opusscript')); } catch { console.error('opusscript is not installed, so mixed sound is left out.'); return { encode: null, decode: () => [] }; }
  const pair = bits => { const a = make(), b = make(); a.setBitrate(bits);
    return { encode: s => a.encode(Buffer.from(s.buffer, s.byteOffset, s.byteLength), 960), decode: d => { const p = b.decode(Buffer.from(d)); return new Int16Array(p.buffer.slice(p.byteOffset, p.byteOffset + p.length)); } }; };
  const make = () => new Opus(48000, 1, Opus.Application.AUDIO);
  const music = pair(bits), clip = pair(clipBits); music.encode.clip = clip.encode; music.decode.clip = clip.decode; return music;
}
