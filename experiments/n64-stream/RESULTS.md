# Star Fox 64 • Windows Relay to Linux Nightline

The USA Rev 1 cartridge image supplied privately was booted on the VPS.
A hidden Windows Relay Internet test executable used the native SSH, terminal,
input and graphics paths with a pinned test host key. Scripted presses entered
Training, steered the Arwing, flew through rings and fired. The test used a
standalone instance of Nightline's SSH transport, password verifier, in-memory
account and a direct N64 session. It did not exercise the regular app shelf,
a visible desktop, physical controller, speaker output or the campaign.

| Run | Paint interval | Paints | FPS | Received B/s | Pixel CRC mismatches |
| --- | ---: | ---: | ---: | ---: | ---: |
| Initial login and Training | 13.99 s | 374 | 26.66 | 193,662 | 0 |
| Fixed two-tick sample | 65.00 s | 1,510 | 23.22 | 658,536 | 0 |
| Paced, complete run | 79.94 s | 1,516 | 18.95 | 546,318 | 0 |
| Paced, after first 15 seconds | 64.91 s | 1,171 | 18.02 | 630,413 | 0 |

The fixed-rate test requested 75 seconds. Relay stopped painting near 65 s
and the host saw an RBI negative receipt. The precise rejection cause is
unresolved. The retest allowed two outstanding terminal status queries,
adapted to 2–5 emulator ticks per picture and requested Kitty keyboard flags
11 for explicit key releases. It completed 80 s. This single run does not
establish long-term stability or isolate which change helped.

The paced run painted sequence numbers 2 through 1,542, skipping 25 between
them, all in the first 15 s. The final painted snapshot was emulator tick
4,804. The host ended at tick 4,814 and 1,545 frames, including work still
in flight on disconnect. All 18 Windows GDI captures matched the offscreen
D3D11 captures. The client recorded 1,544 audio commands. Listening quality
was not checked. A display checksum covers the resampled 320 by 240 RGB555
representation. The core initially reported 320 by 237 XRGB8888 at 60.02 Hz.
Traffic is SSH application data between paints and excludes lower-layer costs.

Of 102 eligible key presses, 100 appeared in a painted pad snapshot before
release. Nearest-rank median latency was 135.57 ms and p95 was 186.75 ms for
those 100. These are not times to first visible game reaction. The other two
presses are excluded from those percentiles. The longest paint gap was
170.5 ms. See analyze.py for the exact matching rule.

## Where the bytes went

Across the final session the host processed 37,914,248 RDP words, counted
627,017 textured triangles with perspective enabled, 603,090 depth-enabled
triangles and 60,314 texture rectangles. Counts refer to command flags and
include non-display targets. Of 1,545 generated frames, only three used the
RBI shape trial. The host selected 214 resolved region copies. Most visual
detail traveled as changed pixel spans. The client reused sample slots and
received playback commands for mixed audio. No raw cartridge data was
required on the client. This is a working hybrid path with substantial
bandwidth cost. A client-side N64 rasterizer and native sound microcode
translation remain open work.

The temporary firewall rule and listener, Windows test profile and VPS files
were removed. Production retained the original process ID and start time.
