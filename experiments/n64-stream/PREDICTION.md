# Star Fox 64 prediction audit and RGB15

The USA Rev 1 Training replay reduced compressed RGB555 video and stereo
packet bytes by 28.98%. The Windows run used the new lossless correction
edit on 1,208 of 1,475 host frames. Mesh instructions still lost the size
comparison on the adaptive replay without RGB15. The live RGB15 session
reached the other edits first and made zero mesh trials.

## Where the mesh missed

The same 720 inputs reproduced N14 forced mode exactly at 8,291,213 bytes,
178,857 fragments and 255 correctly changed pixels before repairs.
The diagnostic labels captured draws at the 16-bit framebuffer writer,
then checks the stored value and address at the VI read. Fills, CPU writes
and copy operations can bypass this writer. Same-value overwrites can
retain an earlier label. These counts estimate attribution.

- The output changed 8,129,313 times. Draws in the presented batches
  accounted for 5,883,892 of those changes. Only 7,317 changes carried a
  tag from the chosen faces on frames where N14 tried a mesh.
- The old mesh covered 130,057 changed samples. Only 5,415 also carried
  a selected tag. Of the 255 correct changes, 54 overlapped such a tag.
  It disturbed 25,642 previously correct samples.
- The eight-face selector took early perspective/depth draws. Its 4,096
  bounding-sample budget excluded large terrain faces. In zero-based
  frame 541, one excluded face accounted for 5,767 changes.
- Fractional Y starts and signed 30-bit slopes required correction in both
  projection paths. Geometry alone left the 255 count unchanged.
- VI gamma was active on 712 frames. Applying the measured transfer curve
  to the old shadow result raised matching changes to 1,112. Using texture
  alone plus gamma gave 2,974. These diagnostic transformations exclude
  wire cost and do not reconstruct filtering, coverage, fog or blending.

The revised adapter samples up to 256 recent captured faces, scores both
correct changes and damage to unchanged pixels across four material
equations, then restores draw order for at most eight faces within a
65,536 bounding-sample budget. It fits the sample phase and applies display
gamma to texture-only predictions on the host. Projection and sampling
remain approximations. No ownership labels, console state or ROM are
required by the generic renderer.

## Identical-input replay

Each adapter starts from a cold dictionary. The 720-frame run contains
boot, menu navigation and Training. Every row checked 55,296,000 pixels
against the RGB555 scanout. Stereo rows yielded the same decoded audio
hash over 766,484 sample pairs. Audio encoding itself is lossy.

| Variant | Compressed packet bytes | Mesh frames sent | Correct changes from mesh |
| --- | ---: | ---: | ---: |
| N14 forced | 8,291,213 | 498 | 255 |
| Geometry correction alone, forced | 8,284,808 | 491 | 255 |
| Revised selection, forced | 8,071,452 | 291 | 51,186 |
| N14 adaptive | 8,204,757 | 0 | 0 |
| Revised adaptive, RGB15 disabled | 7,980,386 | 0 | 0 |
| Revised adaptive, RGB15 enabled | 5,827,340 | 0 | 0 |

Only two of 291 forced trials beat direct updates under their current
dictionary. Together the trials added 90,328 immediate bytes. Merging
no unchanged gaps saved 224,371 bytes in the separate adaptive run.
RGB15 won on 587 frames by pricing complete packets including audio. It
uses the previous surface, repeated neighboring colors, optional bounded
translation and range-coded color differences. It requires both an
explicit host opt-in and client capability. With audio disabled the same
comparison was 7,569,232 versus 5,214,276 bytes. The replay totals exclude
base64, terminal framing and SSH. They do not estimate internet FPS.

## Windows over the internet

An isolated Linux Nightline SSH listener used a separate key, in-memory
test accounts, a source-IP restriction and direct door entry. Relay used
its hidden Win32 test window, pinned key, real keyboard events, GDI capture
and offscreen D3D11. Both 80-second runs used training.json. Different
scheduling can change the flight path. The N14 row comes from the earlier
run in RESULTS.md. KB/s uses decimal application bytes between first
and last paints. The flight window begins after 15 seconds.

| Run | All FPS | All KB/s | Flight FPS | Flight KB/s | Median / p95 pad ms | Confirmed |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| N14 adaptive | 17.04 | 503.2 | 15.69 | 576.8 | 153.09 / 216.92 | 101/102 |
| Native RGB15 | 18.11 | 408.3 | 17.04 | 470.7 | 131.73 / 220.60 | 100/102 |

The first two JavaScript-only Windows attempts stopped at sequence 19.
A diagnostic build reported a QuickJS interrupt. Relay retains the 200 ms
deadline and calls a bounded C++20 RGB15 decoder. All 318 differential
cases passed. The native run painted 1,449 frames with zero checksum
mismatches. All 18 captures agreed across renderers and independently
matched the corresponding server CRCs. There were 23 sequence gaps
during startup and none across the 1,108 flight paints. The server also
used 285 region copies and three shape frames. Host totals include frames
still in flight at disconnect.

Pad latency measures a matching painted controller snapshot before release.
It excludes physical scanout and does not establish when the ship moved.
The p95 increased and two presses lacked confirmation. The 30 FPS, 50 KB/s
and 80 ms median targets remain open. The campaign, physical controller,
monitor and acoustic output were outside this test.

## Reproduce the comparison

Build the tap as described in README.md and use a private directory outside
the repository. Inputs include proprietary game data. Do not share captures.
Use trusted local modules and data only. Set BASE to the absolute path to
experiments/n64-stream at TAF-Retro revision
1011fc5fd5aad0e259c72144b7085dfb8a4c0508 with dependencies installed.
BUNDLE points to the trusted Relay rbi/engine.js resource. The comparison
runs its portable fallback under Node. Windows exercises the native binding.

    node record.mjs "$ROM" "$RECORDING"
    node diagnose.mjs "$RECORDING" "$BASE"
    node replay.mjs "$RECORDING" "$BASE" forced stereo
    node replay.mjs "$RECORDING" "$BASE" adaptive stereo
    node replay.mjs "$RECORDING" . forced stereo "$BUNDLE"
    node replay.mjs "$RECORDING" . adaptive stereo
    node replay.mjs "$RECORDING" . rgb15 stereo "$BUNDLE"

Use silent in place of stereo to isolate audio. Each run checks the digest of
the recorded pixels, stereo DMA samples and command words. Use the historical
adapter for diagnose.mjs, which reconstructs the original selection rule.
Delete private recordings and temporary test files when finished.
