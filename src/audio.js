// Adapt the streaming service from TAF audio. A cue-only backend cannot
// carry a continuous emulator signal. The host owns consent and disposal.
export function retroSound(audio) {
  if (typeof audio?.stream !== 'function') return;
  let stream, failed = false;
  function stop() {
    try { stream?.stop(); } catch { failed = true; }
    stream = undefined;
  }
  return {
    push(samples, rate) {
      if (failed || audio.blocked || audio.muted || !samples.length) return;
      try {
        stream ??= audio.stream({ channel: 'music', gain: 0.7 });
        stream.push(samples, Math.round(rate));
      } catch { failed = true; stop(); }
    },
    stop,
  };
}
