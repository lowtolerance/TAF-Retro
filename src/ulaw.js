// Sound for a page on the far side of a phone line: one channel, 22,050 samples a second, a byte each.
export const RATE = 22050;

function byte(sample) { // mu-law: fine steps for quiet sounds, coarse ones for loud
  const sign = sample < 0 ? 0x80 : 0, v = Math.min(32635, Math.abs(sample)) + 132, power = Math.max(0, 31 - Math.clz32(v) - 7);
  return ~(sign | power << 4 | v >> power + 3 & 15) & 255;
}

/** Collects a game's sound and sends it on in short pieces. send(bytes) gets a twentieth of a second at a time. */
export function squeeze(send, piece = Math.round(RATE / 20)) {
  let out = new Uint8Array(piece), n = 0, sum = 0, weight = 0;
  return {
    push(samples, rate) {
      const step = RATE / rate; // how much of an outgoing sample each incoming one fills
      for (let i = 0; i < samples.length; i += 2) {
        const v = (samples[i] + samples[i + 1]) / 2, room = 1 - weight;
        if (step < room) { sum += v * step; weight += step; continue; }
        out[n++] = byte(Math.round(sum + v * room)); weight = step - room; sum = v * weight;
        if (n === piece) { send(out); out = new Uint8Array(piece); n = 0; }
      }
    },
    stop() { n = 0; sum = weight = 0; },
  };
}
