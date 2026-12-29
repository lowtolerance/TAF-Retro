// Only selects chrome colors. Transport permissions stay with the host.
export function tier(caps) {
  if (!caps || caps.plain || caps.encoding === 'cp437') return 0
  if (caps.color === 256) return 1
  if (caps.color !== 'truecolor') return 0
  return caps.encoding === 'utf8' && !caps.cells && !caps.graphicsDisabled &&
    (caps.graphicsMode === 'kitty' || caps.graphicsMode === 'sixel') ? 3 : 2
}

// Cache chrome per session. A fresh object signals that a static screen
// (including a paused game) needs a full repaint at the new tier.
export function livePalette(ui, inks) {
  const forced = ui.services.colors === 16 && !ui.services.link?.negotiatedColors;
  let last;
  return () => {
    const caps = ui.capabilities;
    const classic = forced || caps?.encoding === 'cp437' || caps?.color === 16;
    const level = classic ? 0 : tier(caps);
    const mode = caps?.graphicsMode;
    if (!last || last.level !== level || last.classic !== classic || last.mode !== mode)
      last = { level, classic, indexed: level === 1, mode, ink: inks(classic, caps) };
    return last;
  };
}
