// Resample stereo core output into 20 ms mono packets. Only encode after the
// host accepts the next picture. On stalls discard old PCM before encoding,
// so the encoder and the remote decoder always share the same history.
const RATE = 48000, BLOCK = 960, LIMIT = 6 * BLOCK;
export function liveAudio(Opus) {
  const codec = new Opus(RATE, 1, Opus.Application.AUDIO);
  try { codec.setBitrate(24000); }
  catch (e) { codec.delete(); throw e; }
  const ring = new Int16Array(LIMIT), pcm = Buffer.alloc(BLOCK * 2);
  let first = 0, count = 0, phase = 0, previous = 0, rate;
  function push(samples, hz) {
    if (!Number.isFinite(hz) || hz < 4000 || hz > 384000 || !samples.length || samples.length % 2) return;
    if (hz !== rate) {
      rate = hz; phase = hz;
      previous = (samples[0] + samples[1]) / 2;
    }
    for (let i = 0; i < samples.length; i += 2) {
      const current = (samples[i] + samples[i + 1]) / 2;
      while (phase <= RATE) {
        ring[(first + count) % LIMIT] = Math.round(previous + (current - previous) * phase / RATE);
        if (count === LIMIT) first = (first + 1) % LIMIT;
        else count++;
        phase += rate;
      }
      phase -= RATE;
      previous = current;
    }
  }
  function drain(edits) {
    let total = 0;
    while (count >= BLOCK) {
      for (let i = 0; i < BLOCK; i++) pcm.writeInt16LE(ring[(first + i) % LIMIT], i * 2);
      edits.push({ k: 'stream', data: codec.encode(pcm, BLOCK) });
      first = (first + BLOCK) % LIMIT;
      count -= BLOCK;
      total += BLOCK;
    }
    return { total, events: [] };
  }
  return {
    setup: { player: { rate: RATE }, stream: { sides: 1, rate: RATE, gain: 1, wait: 0 } },
    push, drain, stop: () => codec.delete(),
  };
}
