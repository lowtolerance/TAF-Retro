// A game's sound on TAF's audio engine. The emulator makes finished sound, a frame's worth at a
// time, and the engine evens it out and plays it.

/** What createRetro wants as `sound`, from the service of any host that has one. */
export function retroSound(audio) {
  let stream = null;
  return {
    push(samples, rate) { (stream ??= audio.stream({ gain: 0.7 })).push(samples, rate); },
    stop() { stream?.stop(); stream = null; },
  };
}
