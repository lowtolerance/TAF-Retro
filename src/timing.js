// TAF ticks at an integer Hz. Keep the fractional part of the console's
// actual rate (e.g. 59.73 Hz), including across pauses and speed changes.
// The shelf supplies wall time instead of simulation time. After a stall,
// discard old preview work instead of running the whole missing interval.
export function frameStepper(fps, step) {
  let last, phase = 0.5;
  return now => {
    phase += last === undefined ? 1 : (now - last) * fps / 1000;
    last = now;
    const due = Math.floor(phase);
    phase -= due;
    for (let i = 0; i < Math.min(4, due); i++) step();
  };
}

// Key, resize and timer invalidations share one rate limit. Keep fractional
// deadlines through timer jitter, but never bank a burst while blocked.
export function paintGate() {
  let shown = -Infinity, next = -Infinity, rate;
  return (now, fps, pace) => {
    if (!(fps > 0)) return false;
    const period = 1000 / fps;
    if (rate !== fps) { rate = fps; next = shown + period; }
    if (now + 0.5 < next || !pace.ready()) return false;
    next = (now - next >= period ? now : next) + period;
    shown = now;
    return true;
  };
}
