# N64 RDP capture and RBI1 streaming

This is an opt-in Linux emulator harness and an isolated Nightline SSH test
door. It requires an existing authorized ROM and a compatible Relay client.
Nothing here registers a game with the regular Retro shelf or starts a service
on install. No ROM, save, private board files, media or credentials are included.

## Host and client responsibilities

- **N2** links a headless libretro frontend to ParaLLEl-N64. The hook sees
  complete post-RSP commands, including multiword triangles. The frontend
  supplies controller state, captures XRGB8888 VI callbacks, samples a 320 by
  240 RGB555 display and downmixes AI audio to mono. Input and output use
  private little-endian pipes. The most recent 320-wide color target is a
  prediction hint. It need not be the displayed buffer.
- **N3** tracks texture source addresses, tile descriptors, TMEM base indices,
  loads, palette loads, normal and flipped rectangles. Angrylion owns the
  actual 4 KiB TMEM. The RBI cache uses the previous screen as its backing
  store. It tries copies of matching resolved regions and prices the required
  corrections. Addresses alone can never authorize dropping a change.
- **N4** uses Angrylion on the host for perspective division, depth testing,
  color combining, blending and coverage. The adapter tracks modes and
  projects triangle regions for reuse. It tries flat and shaded RBI triangles
  on smaller batches. It does not send N64 texture memory, Z buffers or
  combiner programs to Relay. Complex 3D scenes mostly use pixel spans.
- **N5** encodes mixer output into four-bit RBI sample blocks, retains up to
  256 sample slots and emits play/level/rate/pan commands. This is lossy,
  mono, and specific to a 32,040 Hz source in the demonstration. It does
  not decode arbitrary audio microcode into separate instruments.
- **N6–N7** use the private game file and the Windows Relay Internet test
  client. The controller mapping accepts Enter for Start, Z for N64 A,
  X for C-down and the arrows for fixed-strength analog stick motion.

## Reproduce locally

Use Node 24 and the root package's pinned optional @lowtolerance/rbi dependency.
From this directory run

    node --test n64.test.mjs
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
Nightline's SSH transport and password verifier with a single ephemeral
in-memory identity, RbiTest. It launches the emulator directly after a
successful login and RBI negotiation. The normal menus are bypassed.

Pin the independent test key in the Relay experimental/rbi-gameplay test
client. Run from a fresh empty profile as described in its tests/RBI-INTERNET.md.
Run python3 analyze.py PROFILE_DIRECTORY on a single session. Use a fresh
session after loss, rejection or reset. Remove the temporary rule, processes,
key, credentials, game and private copies after the test.

The encoder compares against the selected RGB555 display. The checksum is
over opaque BGRA reconstructed from that display, not native VI pixels.
A terminal status response limits outstanding work but says nothing about
physical scanout. The input metric ends when Relay paints a pad snapshot
while the key is held. Monitor latency and acoustic output are unmeasured.
