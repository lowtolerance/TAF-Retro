# N64 pre-RSP and RDP capture with RBI1 streaming

This is an opt-in Linux emulator harness and an isolated Nightline SSH test
door. It requires an existing authorized ROM and a compatible Relay client.
Nothing here registers a game with the regular Retro shelf or starts a service
on install. No ROM, save, private board files, media or credentials are included.

## Retained geometry

See [capture, cache behavior and verification](CAPTURE.md). Use the
[pinned RBI engine](https://github.com/lowtolerance/RBI/tree/eadbf831d25b2992709d93017649ed67ef141252)
and [GEO1 Relay](https://github.com/lowtolerance/Relay/tree/9b7255cfd738b6e2b5d5bdcc2d051ae08766b613).
Rebuild the core and tap in a fresh directory. The new probe is opt-in.
Only the host sees emulated memory or interprets display lists.

## Historical RGB15 build after N14

Read [the prediction audit and Windows results](PREDICTION.md). That run used the
[pinned generic engine](https://github.com/lowtolerance/RBI/tree/95286df9f5fdd9d281be50493437685817629c34)
and [Windows client](https://github.com/lowtolerance/Relay/tree/52f601571c0d03f6f1b590d7d81879efb79a1ead).
Rebuild the tap together with core.mjs. The private height word reserves
its high bit for gamma. Set TEST_RGB15=1 on the isolated SSH host to
allow RGB15 in adaptive mode when the terminal also advertises it.
Profiling still exercises the mesh independently. Other terminals retain
the existing edit set. The current selection probes projected faces against
the displayed result and may discard every candidate.

## N8 through N14

The historical N14 run used the versions below.

See the [RBI MESH1 revision](https://github.com/lowtolerance/RBI/tree/2c405e1980e3c6a5414caa390e8bb0ac87a27193)
and [matching Relay](https://github.com/lowtolerance/Relay/tree/d3151be07d55ede8c22695551f6764e70aa16db8).
The client is generic. Only this host directory interprets console data.

- N8 and N9 recover triangle corners, depth and texture gradients from
  post-RSP command words. MESH1 interpolates texture coordinates using
  reciprocal W, clips raster samples to the surface and depth interval,
  and independently controls depth testing and writes.
- N10 captures decoded texels from synchronous Angrylion TMEM for eligible
  textured triangles. The client retains texture slots. Hash hits require
  a full equality check. The capture is bounded to 65,536 words per step
  and skips palette lookup and oversized tiles. Up to four recent display
  targets are retained to account for VI lag. Screen region copies remain
  available for rectangles and projected imagery.
- N11 exposes bounded color equations, linear fog, opacity and cutout in RBI.
  The game adapter approximates material state with tint or modulation,
  wrapping and cutout. It does not fully translate the console combiner or
  fog modes. Real texture filtering, coverage and other differences require
  final scanout comparison and repairs.
- N12 retains geometry slots and sends only changed fields. Translation is
  separated from local coordinates. An affine viewport matrix compensates
  for VI height and display origin. The host samples at most eight textured
  triangles within a small raster budget per candidate frame. It does not
  reconstruct the original scene graph or offload full-frame 3D.
- N13 taps native audio-interface DMA submissions before the frontend
  smoother. Each submission drives timed left and right RBI sample starts
  with separate pan and slot banks. The samples are lossy four-bit blocks.
  This translates buffer playback, not the RSP mixer or individual instruments.
  Sample rate is fixed to the tested 32,040 Hz setup.
- N14 uses Nightline transport and password authentication, an in-memory
  test account and a direct door. See N7.md for the earlier baseline.
  The host maintains an authoritative renderer and compares sampled RGB555
  frames. Rendering work and matching later checksums are distinct metrics.

The control mapping uses Enter for Start, Z for N64 A, X for C-down and
the arrows for fixed-strength stick motion. The program runs one emulator
per session. The frontend pipes are private little-endian binary streams.

## Reproduce locally

Use Node 24 and the RBI dependency pinned in this directory's package.json.
From this directory run

    node --test *.test.mjs
    node check.mjs
    node check.mjs capture.bin 320 240

The default check is a synthetic 120-frame triangle animation. The legacy
capture reader expects repeated big-endian uint32 target address, uint32 word
count, raw uint32 RDP words and width times height uint16 RGBA5551 pixels.
Its input differs from the internal live pipe. Both require trusted sources.

For the native experiment use a fresh directory on x86-64 Linux with git,
GCC/G++, Make, nasm and GL development headers. Run bash build.sh from
this directory. It fetches a pinned upstream checkout, instruments the
Angrylion dispatch and builds a private shared object. Run the resulting
tap only with its paired frontend. Upstream licenses apply. No compiled core
is distributed. The original build used temporary user-local nasm and GL
packages via PATH and CPATH. No system package installation is necessary.

## Isolated session

Use an empty private working directory with the above files, the compiled
tap and core directory, and an authorized game.z64. Provide only a clean
Nightline code copy at board/ with src, vendor, package files and dependencies.
Do not copy a live database or deployment configuration. Use a new SSH host
key at testkey, a randomly generated temporary password in a mode 0600 file
named pass, and a source-restricted test port. Configure TEST_PEER and
TEST_PORT for that IPv4 address and port. Run node isolated.mjs as an
unprivileged user with a time limit and resource caps. The harness uses
Nightline's SSH transport and password verifier with three temporary
identities sharing the same temporary password. RbiGeometry requires GEO1
and exercises the path described in CAPTURE.md. RbiProfile requires MESH1
and sends qualifying mesh candidates even if more expensive. RbiTest
selects adaptive mode, skipping unlikely wins and retaining a mesh only if
its compressed packet beats the direct trial. Legacy clients get the
non-mesh path. Run node trace.mjs game.z64 for a separate offline test
that prices both encodings, verifies every pixel and checks stereo output. The SSH harness launches the emulator directly after a
successful login and RBI negotiation. The normal menus are bypassed.

Pin the independent test key in the Relay experimental/rbi-geo1 test
client. Run from a fresh empty profile as described in its tests/RBI-INTERNET.md.
Run python3 analyze.py PROFILE_DIRECTORY on a single session. Use a fresh
session after loss, rejection or reset. Remove the temporary rule, processes,
key, credentials, game and private copies after the test.

The encoder compares against the selected RGB555 display. The checksum is
over opaque BGRA reconstructed from that display, not native VI pixels.
A terminal status response limits outstanding work but says nothing about
physical scanout. The input metric ends when Relay paints a pad snapshot
while the key is held. Monitor latency and acoustic output are unmeasured.

## Regression commands

Run node --test *.test.mjs from this directory. The additional command
node bridge-check.mjs /path/to/Relay/rbi/engine.js checks 300 synthetic
packets in the generated client under Node, comparing both audio and pixels
to a second reference decoder. Execute this only on a trusted local build.

For Windows use geometry-training.json for the 80-second geometry test
or training.json for the earlier sequence.
Set RBI_USER to RbiGeometry, RbiProfile or RbiTest, supply RBI_HOST, RBI_PORT,
RBI_PASSWORD and RBI_PIN separately, and launch the compiled rbi-internet
executable inside an empty directory. The same wall-clock script does not
guarantee identical game states across two connections. To check the 3x
window captures against the individual server checksums, use Pillow and
python3 verify_captures.py PROFILE_DIRECTORY.
