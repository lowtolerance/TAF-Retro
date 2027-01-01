# Capturing object geometry before RSP execution

This opt-in, little-endian Linux harness targets the synchronous cxd4 core
pinned in build.sh. It captures the input to the geometry program before
execution. It also keeps the authoritative software renderer, audio and
final video output. The initial live profile covers one F3DEX program at
320 × 240 in Star Fox 64. Other programs fall back to the earlier path.

## What stays on the server

1. At a new graphics task, the tap snapshots up to 8 MiB of RDRAM. The
   scalar DMA hook records which 4 KiB pages the processor reads. At task
   completion the tap writes their identifiers and changed contents from
   the original snapshot to a private local pipe. Bytes are compared in
   full before a page can be reused. The pipe is limited to 16 tasks,
   384 pages per task and 4 MiB of task records per step. Overflow drops
   the affected task and invalidates that step's predictions.
2. TaskPages restores the exact page images in order. The display-list
   reader can access only pages selected for that task. A fingerprint
   of the first 1024 program bytes chooses the known profile. The
   fingerprint is a format hint. The reader never executes the program.
   The F3DEX2 reader has synthetic tests only and is not auto-enabled.
3. The bounded reader follows segmented addresses, nested lists, vertex
   loads and edits, matrices, viewports and triangle indices. Vertices
   retain the transform in effect at load time. The host skips mixed
   transforms. It clears previous candidate batches on unknown programs,
   dropped tasks or incomplete traversal. A four-target buffer associates
   recent batches with the displayed surface, allowing up to four steps
   of delay and a vertical crop. Repeated writes to an address and
   coincident projected corners can make associations ambiguous.
4. A 4096-entry host cache interns ordered triples of object-space XYZ
   coordinates. A cache hit can be a repeat within the current task.
   Changing the emulated address, pose or material does not change this
   key. The current adapter retains individual triangles. GEO1 also
   supports larger indexed objects.
5. The host probes projected faces against changed pixels. It can associate
   a decoded material by comparing all three projected corners with an RDP
   primitive. Otherwise it fits a flat color from sampled scanout pixels.
   This is approximate. It omits much of the original shading, coverage,
   filtering and blending. The displayed surface remains authoritative.

## What Relay receives

GEO1 uses scene-local slots for 256 indexed objects, 256 transforms and
128 textures. Textured objects include UVs in their identity. The sender
checks texture contents on checksum matches. It sends a delta from the
last committed matrix in the selected slot. All display-list addresses,
task pages, program identifiers and console-specific interpretation stay
on the host. The generic renderer receives object coordinates, indices,
texture data, matrices and draw operations. The existing audio stream
continues alongside the graphics.

Each geometry proposal uses a fork of the peer's slot tables and a copy
of the prior surface. The host executes the same generic rasterizer and
repairs differences, including padding, with spans or RGB15. An adaptive
trial considers at most four faces, with a total 16384 bounding-box samples.
It competes against the selected direct or RGB15 packet including audio
and compression history. Only a strictly smaller packet advances the
geometry cache. A profiling session permits up to twelve faces and
deliberately sends losing proposals. The live profile skips pricing.
Its zero price counters do not indicate zero cost.

## Reproducing the comparison

Use Node 24 and a new private directory. Install the pinned dependency,
provide an authorized game image and keep recordings private. Rebuild
both sides of the local pipe together. The optional final argument is
the generated, trusted client bundle from the matching Relay revision.

```sh
umask 077
npm install --ignore-scripts --no-audit --no-fund
./build.sh
node --test *.test.mjs
node record.mjs "$ROM" rec 720
node replay.mjs rec . rgb15 stereo
node replay.mjs rec . geo stereo
node replay.mjs rec . geo-profile stereo
node replay.mjs rec . geo-profile stereo "$RELAY/rbi/engine.js"
```

Each run begins cold. The recorder hashes video, original stereo and RDP
words. Each replay checks this digest and compares every decoded RGB555
pixel to the source. Compare the decoded audio hashes between modes.
The optional bundle check also compares the generated client's picture
and audio with the reference engine in Node. The live Windows check uses
Relay's native decoder and the isolated Nightline SSH door.

For the isolated door follow README.md and set TEST_RGB15=1 and TEST_GEO=1.
Each feature also requires its complete capability token. Use RbiTest for
adaptive selection or RbiGeometry for a deliberate geometry profile.
RbiProfile still selects the older projected mesh diagnostic. Use fresh
sessions with the same input schedule. A status response limits frames
in flight. It does not confirm that a frame was painted. Compare the
Windows paint log, sampled PNGs and server counters separately.

## Star Fox 64 results

The controlled run covered 720 frames from boot into Training. All 689
captured tasks used the identified F3DEX program. The host read 229,086
triangles and found 226,604 hits in its object table. Of 15,997 referenced
pages, 3,034 needed content updates. This measures local capture reuse.

| Cold replay | Packet bytes | Geometry frames | Encoder median | Encoder p95 |
| --- | ---: | ---: | ---: | ---: |
| RGB15 baseline | 5,827,340 | 0 | 9.71 ms | 18.84 ms |
| Adaptive geometry | 5,827,340 | 0 of 365 trials | 16.44 ms | 31.12 ms |
| Forced geometry | 5,999,184 | 502 | 17.23 ms | 30.33 ms |

Every run produced 55,296,000 matching RGB555 pixels and identical decoded
audio hashes over 766,484 stereo sample pairs. The generated Relay bundle
matched the reference on all 720 profile frames in Node. The forced run
reused objects from prior packets for 5,702 of 6,024 draws. Before repair,
the prediction fixed 79,522 previously incorrect pixels and disturbed
176,703 previously correct pixels. None of those 502 packet comparisons
won. Total bytes rose by 2.95%. Each decision uses its own history, so the
sum of individual price differences can differ from the full-run change.
Times are single-run measurements on a shared VPS, excluding emulation.

The first internet attempt with training.json remained in the intro. A
later, longer Start press in geometry-training.json reached Training in
both subsequent sessions. The 80-second sessions below used the same
keyboard schedule, a pinned SSH connection over the internet, an isolated
Nightline test door and a hidden Windows Relay test client with GDI and
offscreen D3D11 checks. These runs took different paths through the game.

| Windows metric | Forced geometry | Adaptive geometry |
| --- | ---: | ---: |
| Painted frames | 1,127 | 1,154 |
| Paint FPS | 14.09 | 14.41 |
| Paint FPS after 15 s | 12.55 | 12.91 |
| Received bytes/s | 329,492 | 332,535 |
| Key to painted pad median | 184.64 ms | 178.03 ms |
| Key to painted pad p95 | 267.10 ms | 250.10 ms |
| Presses observed before keyup | 101 of 101 | 101 of 101 |
| Missing sequence numbers between paints | 21 | 22 |
| CRC mismatches on painted frames | 0 | 0 |
| Independently matched screenshots | 18 of 18 | 18 of 18 |
| Server frames with geometry | 856 of 1,151 | 0 of 1,178 |

The profile reused prior object definitions on 8,729 of 9,310 submitted
draws. Adaptive rejected all 736 proposals. No intermediate sequences
were missing after 15 seconds. A painted pad measures the input round
trip to the client's paint callback. Physical display latency and speaker
output were unmeasured. Use the controlled replay to compare packet sizes.
The network rates include other traffic and depend on both scene and FPS.

Leave TEST_GEO off for routine use. The main remaining cost is matching
the visible surface accurately enough to reduce repair bytes. A useful
next experiment is to measure covered pixels by material and draw before
trying to transmit more faces. Keep that analysis on the host.
