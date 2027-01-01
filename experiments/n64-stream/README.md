# N64 RDP prediction for RBI1

An offline host adapter for post-RSP command words and a matching 16-bit scanout.
Uses the existing RBI shape and paint codecs. No new client opcodes.
This is a capture experiment. There is no emulator hook, ROM loader, audio,
controller path, VI filter implementation or live door integration here.

Use Node 24 with the optional @lowtolerance/rbi dependency installed at the
revision pinned in the root package.json. From this directory run

    node --test n64.test.mjs
    node check.mjs
    node check.mjs capture.bin 320 240

The first check.mjs mode generates 120 synthetic frames with one moving
triangle, alternating flat and shaded, and an extra pixel every fifth frame.
It compares every RGB pixel decoded by a separate RBI Engine against an
independent scanline fixture and runs a second encoder with no predictions.
On Linux with Node 24 the adaptive stream used 1,126 packet bytes versus
107,849 paint-only bytes. RBI1 framing increased the adaptive total to
4,676 bytes plus 2,395 for setup. These figures describe a deliberately
simple test with no network, game, audio or emulator. They cannot predict
gameplay bandwidth. encodeMs covers the adaptive host only.

## Capture contract

Supply a trusted local file with concatenated records, all big endian.
Each starts with a uint32 target base address in bytes and uint32 count
of 32-bit words, followed by that many uint32 raw RDP words then width
times height uint16 RGBA5551 pixels in row order without padding.
The checker reads the entire file into memory. Use short captures.
Start on a complete command boundary and preserve state across records.
Use the actual display target for each frame, including buffer swaps.
If drawing and presentation are delayed relative to one another, queue
the commands with the appropriate output. Do not supply RSP display lists.
An empty command list enables paint-only streaming.

In-process, construct one N64Stream(width,height) per connection. Send its
setup before the first packet. For each presentation pass numeric Uint32Array
words, numeric Uint16Array pixels and origin to frame({ words, pixels, origin }).
Deliver the returned packet in order. Recreate the stream and send fresh setup
after loss, a mode change or a seek. The first scanout repairs missing state.
Only the visible RGB bits are reproduced. Alpha and coverage are discarded.

## Prediction limits

The parser walks the eight triangle layouts and both texture rectangles,
tracks the current color target, primitive color, fill color, cycle and
scissor, and predicts uniform fill-cycle rectangles and triangle geometry.
Shading is estimated from RGBA gradients. Triangles do not apply scissor,
subpixel coverage, texture sampling, Z, blending or combiner equations.
Texture rectangles are skipped. Commands for other targets are ignored
for prediction. These differences are covered by comparison with the
required reference scanout, including writes made directly by the CPU.

A trial ShapeCoder and shadow surface keep discarded candidates out of the
decoder history. The host chooses shapes plus corrections only when smaller
than a paint packet using the same preceding dictionary. This costs CPU
and does not guarantee savings across a whole stream. The test runner
compares a separate paint-only history as well.

Command layout reference [SGI RDP Command Summary](https://ultra64.ca/files/documentation/silicon-graphics/SGI_RDP_Command_Summary.pdf).
