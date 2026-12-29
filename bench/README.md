# Ridge Relay

Use Node 24 with both Retro checkouts installed against their pinned TAF versions.
From the Wave 3 checkout run

    node bench/compare.mjs /path/to/wave2-retro /tmp/ridge

The baseline is lowtolerance/TAF-Retro at 3fd55dd9609fb317ea4b66d2894fed7f17103aec.
The benchmark runs an original RGB565 platformer at 60 simulation ticks per second.
Each pair of ticks supplies one shared input frame for both renderers.
The eight-second trace tests scrolling, gem pickups, jumps and landings.
No ROM or network is required during the test.

The output contains gzip streams of row-major glyph, foreground, background
byte triples, and results.json with the palette and encoded packet sizes.
RMSE compares displayed quadrant color to area-filtered source RGB.
Shade glyphs count by nominal coverage. This metric omits font texture.
The stale count measures visible cell changes under unchanged input.
B/s uses the encoded screen diff before transport at 30 fps.
Warm p95 includes sampling, cell fitting, diff and terminal encoding,
excluding the first 20 frames and all simulation and scoring work.
