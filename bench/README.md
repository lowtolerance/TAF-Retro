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

## Wave 4 transport replay

Use two sibling directories TAF and TAF-Retro for the baseline. Pin them to
18cabb38a38caf5ef8e9327e8b3b84e55ea5fcca and b2f7a84cb102f9a2d1d3c031225f60a0a58a6ae1,
respectively, and install the dependencies of each checkout. From Wave 4 Retro run

    node bench/wave4.mjs /path/to/baseline/TAF-Retro results
    node bench/slow.mjs /path/to/baseline/TAF-Retro results
    python bench/gallery.py results replay.html

The first pass executes both versions of PixelSurface and Screen on each
source frame. The second asserts identical recorded grids and feeds those
grids to each version's presentation gate and diff encoder. Frames that
the gate skips never enter the terminal's front buffer. The next packet
therefore includes all changes since the last send.

Each link is a simulated FIFO at 32,000 or 96,000 bytes per second with a
16 KiB busy threshold, 40 ms each way and a four-byte status request per
probe. The sender checks replies on the next frame opportunity. Elapsed
time includes serialization and propagation. Count complete packets by
8 s. The mean age weights each received picture by its display duration
and excludes initial blank time. No SSH framing, congestion control or
client rendering overhead is modeled. This isolates the gate at a fixed
30 Hz input. Hosts can impose other ceilings, including 5 FPS for CP437.

The Python generator needs Python 3.10+ and the standard library. To check
the generated file with Playwright and its local WebKit and Chromium builds,
run python bench/check_gallery.py replay.html with --chromium PATH if needed.
