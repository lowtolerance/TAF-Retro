# Consoles on one general engine

An experiment, December 2026. The game and its emulator run on the server. The client holds a small 2D and sound engine that knows nothing about consoles, the draft in TAF's `experimental/render-by-instruction` branch. A translator on the server turns each frame into the engine's terms, checks the result against the emulator's picture, and patches any pixel that is wrong.

Nothing in TAF-Retro uses this yet.

## Try it

    experiments/general-stream/build-gb.sh   # Game Boy and Game Boy Color
    experiments/nes-stream/build.sh          # NES
    npm run get-games
    node experiments/general-stream/check.mjs path/to/TAF/packages/taf-scene-draft games/libbet.gb 4500

The check presses random buttons and fails on any wrong pixel.

## Results

Picture and sound, binary packets, 4,500 frames of random play. The last column simulates 48,000 bits a second, a typical 56k connection, dialed directly.

| Game | Bytes a frame | Frames waiting over 50 ms |
| --- | ---: | ---: |
| 2048 | 8.8 | 0.8% |
| GB-Wordyl (color) | 7.0 | 0.5% |
| Adjustris | 6.5 | 1.0% |
| Geometrix (color) | 9.3 | 0.5% |
| Libbet and the Magic Floor (color) | 7.1 | 1.7% |
| Rex Run | 9.6 | 0.3% |
| Shock Lobster | 15.3 | 0.8% |
| Tobu Tobu Girl Deluxe (color) | 30.5 | 15.3% |
| uCity (color) | 10.2 | 2.1% |
| Squirrel Domino (NES) | 11.4 | 0.6% |
| Concentration Room (NES) | 8.1 | 0.7% |
| Thwaite (NES) | 35.4 | 4.9% |
| Nova the Squirrel (NES) | 18.6 | 3.4% |

Every pixel matched in all 58,500 frames. The longest wait was half a second, when a whole new screen arrived. uCity was seen in its menus and map setup, not confirmed in city play.

## Did a new console need a new client?

Yes, once. With the engine unchanged, all nine Game Boy games came out exact, but color games leaned on pixel patches in most frames and wave sound was missing. Four general features fixed that:

- a tile layer can cover part of a line
- color 0 can belong to each palette
- waveforms can be replaced while running
- stereo

None of them mention the Game Boy. NES results stayed the same. The next console may find another gap, but each one should be smaller.

## Files

| File | What it does |
| --- | --- |
| `translator.mjs` | The part every tile-based console shares |
| `gb.mjs`, `nes.mjs` | The console parts, under 100 lines each |
| `gb-tap.cpp`, `gambatte-tap.patch`, `gb-log.mjs` | Log what the Game Boy hardware is about to use |
| `check.mjs` | Play, rebuild, compare |

## Not covered

- Sound matches in pitch and loudness, not sample for sample. The click when a Game Boy channel powers on or off is left out.
- Super Game Boy borders, link cable, tilt and rumble cartridges.
- NES samples and expansion chips, as in `../nes-stream`.
- A live connection. Input delay has not been measured.
- The WebAssembly cores. They need the same taps.

## License

GPL-2.0-or-later, except `gambatte-tap.patch`, which changes Gambatte and is GPL-2.0-only like it. All of this stays on the server. The engine in TAF contains no emulator code.
