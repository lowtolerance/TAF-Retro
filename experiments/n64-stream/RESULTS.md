# Star Fox 64 • N8–N14

The private USA Rev 1 ROM ran in ParaLLEl-N64 on an isolated Linux VPS.
Nightline's SSH transport and password verifier served a direct test session
using a private host key, memory-only accounts and a single allowed source IP.
The Windows build used the native Relay application code in a hidden window,
a pinned SSH key, scripted keyboard input, GDI capture and offscreen D3D11.
Both flights booted the game, selected Training, steered and fired. Neither
test covers the campaign, physical monitor, gamepad or acoustic output.

## What the runs measure

The default adaptive trial requires the same compressed packet to beat a
direct update after including all corrections. It can skip a trial early
if the literal pixel count barely changes. The profiling account instead
sends eligible mesh predictions deliberately so Relay exercises the rasterizer.
Both paths can also reuse existing shape or screen-copy operations. The
original N7 run used mono audio. These tests use timed stereo sample commands.

The clock starts at first paint. A paint is a displayed sequence in Relay's
test window, not a game simulation tick. Bandwidth counts SSH application
bytes between first and last paint, excluding lower network layers. A
checksum compares opaque BGRA reconstructed from the 320 × 240 RGB555
scanout against the client. It does not validate native VI output, or prove
a mesh by itself matched. The input metric measures time to a painted
pad snapshot before key release, not first visible movement or scanout.
Percentiles use nearest rank. The same timed keyboard script can reach
different game states under different scheduling.

## Windows internet results

| Mode | Painted frames | FPS | KB/s | Median / p95 pad ms | Confirmed presses | CRC mismatches |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| N7 baseline | 1,516 | 18.95 | 546.3 | 135.57 / 186.75 | 100/102 | 0 |
| Forced mesh | 1,281 | 16.01 | 482.3 | 166.37 / 235.82 | 102/102 | 0 |
| Adaptive | 1,364 | 17.04 | 503.2 | 153.09 / 216.92 | 101/102 | 0 |

### After the first 15 seconds

| Mode | FPS | KB/s | Bytes per paint interval | Sequence gaps |
| --- | ---: | ---: | ---: | ---: |
| N7 baseline | 18.02 | 630.4 | 34,984 | 0 |
| Forced mesh | 14.58 | 552.8 | 37,914 | 0 |
| Adaptive | 15.69 | 576.8 | 36,759 | 0 |

The two new runs completed 80 seconds each. The first 15 seconds include
boot and menu navigation. There were 23 and 22 sequence gaps respectively
between the first and last paints, all during those first 15 seconds. No
gaps occurred during the measured flight windows. All 36 Windows
captures agreed with the Direct3D reference and their center-sampled RGB
checksums matched the server values independently.

Both runs missed 30 displayed FPS, 50 KB/s and an 80 ms median. Fewer
bytes per second came with fewer painted frames. Once in Training, the new
runs required more bytes per paint interval than N7. The measurements do
not isolate the cost of stereo, different flight paths, renderer CPU time
or changes in network timing.

## What Relay actually rendered

The forced session generated 1,307 packets, including 1,015 with MESH1
instructions and 7,391 textured triangle draws. The texture lookup matched
7,382 times. The host reused 1,376 geometry entries without a vertex update.
The host shadow renderer counted only 223 changed display pixels that the
mesh stage brought to the final value before corrections. This counts
matching changes, not all fragments or distinct positions. Even with high
texture reuse, predicting the visible result was the bottleneck.

The adaptive session evaluated 1,096 mesh candidates and selected zero.
This includes early rejections based on literal count. The accepted
adaptive path used 158 resolved region copies, three legacy shape frames
and pixel updates. Both modes used client-side audio playback. The host
translated 10,205 and 10,204 stereo DMA submissions, respectively. These
numbers cover the host through disconnect, including work not yet painted.
The live profile does not price losing packets. Zeroes in its priced and
extraBytes fields do not indicate zero overhead. Raw byte fields measure
array sizes before dictionary and wire compression.

A separate Linux run verified all 55,296,000 RGB555-derived display pixels
over 720 packets. Of 498 mesh candidates priced against direct updates under
the same prior dictionary, one was smaller. The sum of immediate differences
was 86,470 extra packet bytes. This is not a replay of a separate paint-only
stream. The offline decoder also produced 766,484 stereo sample pairs, with
different left and right values in 463,094 pairs. No listening test was run.

## Interpretation

The generic 3D path works end to end. It remains experimental. The host
samples a small portion of the scene. It cannot reproduce the full set of
materials, filtering, dither, coverage or occlusion with the current
translation. The AI adapter translates stereo buffer dispatches. It retains
the upstream mixer on the host. Follow-up work should identify visible
primitives and match their material equations before expanding the draw
budget. Measure changed-pixel contribution and bytes saved on the same
recorded scene.

The temporary accounts, source-restricted firewall allowance, listener,
private copies, key, profile directories and VPS test tree were removed.
Production kept its process ID and original start time. No paid CI ran.
