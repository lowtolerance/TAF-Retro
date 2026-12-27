// Canvas presentation is local to this browser. The emulator can reuse its frame as
// soon as show() returns, so copy the visible rows directly into a reusable image.
export function nativeDisplay(makeCanvas, schedule) {
  let enabled = false, active = false, source, context, image, gamma, placement;
  const five = new Uint8ClampedArray(32), six = new Uint8ClampedArray(64);
  function ramp(table, value) {
    for (let i = 0; i < table.length; i++) table[i] = 255 * (i / (table.length - 1)) ** (1 / value);
  }
  return {
    get enabled() { return enabled; },
    set enabled(value) { enabled = !!value; if (!enabled) this.clear(); },
    get active() { return active; },
    get resolution() { return active ? image.width + ' × ' + image.height : undefined; },
    clear() { active = false; },
    show({ pixels, width, height, pitch }, cols, rows, { system, gamma: light = 1, area } = {}) {
      const trim = system?.trim ?? 0, lines = height - 2 * trim;
      if (!enabled || !Number.isInteger(width) || !Number.isInteger(height) || !Number.isInteger(pitch) ||
          width < 1 || lines < 1 || pitch < width || width * height > 524288 ||
          !pixels || pixels.length < pitch * (height - 1) + width) return false;
      try {
        if (!image || image.width !== width || image.height !== lines) {
          source ??= makeCanvas();
          source.width = width; source.height = lines;
          context = source.getContext('2d', { alpha: false });
          image = context.createImageData(width, lines);
        }
        if (gamma !== light) { gamma = light; ramp(five, light); ramp(six, light); }
        const out = image.data;
        for (let y = 0, to = 0; y < lines; y++) {
          const start = (trim + y) * pitch;
          for (let i = start; i < start + width; i++) {
            const color = pixels[i];
            out[to++] = five[color >> 11]; out[to++] = six[color >> 5 & 63];
            out[to++] = five[color & 31]; out[to++] = 255;
          }
        }
        context.putImageData(image, 0, 0);
      } catch {
        // If the graphics surface is unavailable, let this same frame use TAF cells.
        image = source = context = null;
        active = enabled = false;
        return false;
      }
      // The shelf supplies the exact rectangle used by its cell renderer. A
      // full game fills the canvas, already sized for that system's aspect.
      placement = area && { ...area, cols, rows };
      active = true;
      schedule?.();
      return true;
    },
    paint(target, width, height) {
      if (!active) return false;
      target.imageSmoothingEnabled = false;
      if (placement) {
        const {x, y, w, h, cols, rows} = placement;
        const left = Math.round(x * width / cols), top = Math.round(y * height / rows);
        const right = Math.round((x + w) * width / cols), bottom = Math.round((y + h) * height / rows);
        target.drawImage(source, left, top, right - left, bottom - top);
      } else target.drawImage(source, 0, 0, width, height);
      return true;
    },
  };
}
