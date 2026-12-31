# Consoles on one general engine

An experiment, December 2026. The game and its emulator run on the server. The client holds a 2D and sound engine that knows nothing about consoles, the draft in TAF's `experimental/render-by-instruction` branch. A translator on the server turns each frame into the engine's terms, checks the result against the emulator's picture, and patches any pixel that is wrong.

NES, Game Boy, Game Boy Color, Game Boy Advance, Genesis and SNES work. DOS is in `../dos-stream` and PlayStation in `../psx-stream`. Nothing in TAF-Retro uses this yet.

## Try it

    experiments/nes-stream/build.sh          # NES
    experiments/general-stream/build-gb.sh   # Game Boy and Game Boy Color
    experiments/general-stream/build-gba.sh  # Game Boy Advance
    experiments/general-stream/build-md.sh   # Genesis
    experiments/general-stream/build-snes.sh # SNES
    node experiments/general-stream/check.mjs path/to/TAF/packages/taf-scene-draft some-game.gb 3000

The check presses random buttons and fails on any wrong pixel.

## Results

Picture and sound, binary packets, at about 60 frames a second. The wait column simulates 48,000 bits a second, a typical 56k connection, dialed directly.

| Game | Frames | Bytes a frame | Frames waiting over 50 ms |
| --- | ---: | ---: | ---: |
| Nine Game Boy games | 27,000 | 7.1 to 33.1 | 0.4 to 18.6% |
| Concentration Room (NES) | 4,500 | 8.1 | 0.7% |
| Thwaite (NES) | 4,500 | 35.4 | 4.9% |
| Dragon's Castle (Genesis) | 4,500 | 28.0 | 4.2% |
| Miniplanets (Genesis) | 4,500 | 37.5 | 10.6% |
| Minicraft, Grimlight and gbatris (GBA) | 13,500 | 12.4 to 25.3 | 0.5 to 12.0% |
| Meteo Rain, The Hat Chooses the Wizard and µCity Advance (GBA) | 13,500 | 37.2 to 57.5 | 1.6 to 23.7% |
| Attack on Voxelburg (GBA), a 3D game | 4,500 | 424 | Does not fit. It needs 25 KB a second |
| 39 SNES test programs | 23,400 | 4.3 to 178 | 0 to 99.5% |

- Every pixel matched in all 99,900 frames. GBA, Genesis and SNES never needed a patch.
- With a script that pauses less, the Genesis games averaged 46 and 52 bytes.
- **Complete SNES games:** Super Mario World averaged 67 bytes a frame over 9,000 frames, World Dance Tour 63, EUC Thrills 27, Pink Wall 27 and Coquí 21. Every pixel matched.
- The 39 programs, from Peter Lemon's public collection, cover rotation, scaling, windows, mosaic, blending, per-line effects and music. They are small demonstrations, not games.
- The high SNES numbers are full-screen pictures of 40 to 55 KB, which take 7 to 9 seconds on a modem. The moving ones run at 4 to 52 bytes a frame, loading included.

## Super FX

`superfx.c` adds the chip to LakeSnes. 55 of Peter Lemon's 58 test programs match his reference pictures exactly. The other three differ only in two border lines, where the program's source asks for what we draw.

Programs left alone, 600 to 1,800 frames each, every pixel matching:

| Program | Bytes a frame |
| --- | ---: |
| AI arcade and 3D coder, dcower | 17 and 40 |
| Wireframe cube, keithadler | 154 |
| Wrong Decade, dcower | 246 |
| Navier-Stokes, keithadler | 254 |
| Gaussian splats, dcower | 389 |
| MonoSH FX2, Nao838861 | 474 |
| Specimen Tube and Aether FX, dcower | 740 and 851 |

These draw a whole new picture 8 to 60 times a second, so they need 9 to 51 KB a second and do not fit a modem. **No commercial Super FX game has been tried.**

- New artwork is sent as its difference from the tile it replaces, when that is smaller. It saved 1 to 25%.
- Modes 2 and 4 can scroll each column separately. `column-test.py` makes a test for it: 172 bytes a frame, against 51,405 when every wrong pixel was patched.

## Sound

Measured in frequency bands against the emulator.

| Console | Typical difference | Not covered |
| --- | --- | --- |
| Game Boy Advance, built-in voices | 0.2 dB | The waveform voice is written, but no test game uses it |
| Game Boy Advance, mixed sound | 2.6 to 4.0 dB, in mono | Stereo |
| SNES | 0.1 to 0.4 dB, noise 1.7 dB | One voice bending another's pitch |
| Genesis | 1.5 to 1.9 dB | Looping FM envelopes and tremolo |
| Game Boy | under 1 dB for most games, 1.8 dB at worst | Power-on clicks |
| NES | under 1 dB | Samples and expansion chips |

Recordings are sent once and trickle in with spare room, so an SNES sound can be silent the first time it is needed. Genesis games stream recordings one value at a time. The server learns each one on first hearing, which stays silent, and afterwards only says which one to play. In Miniplanets that covers 98.6% of the streamed sound.

Most GBA games mix their music in software, so the hardware only sees the finished stream. That goes out as Opus at 16,000 bits a second, about 33 bytes a frame, and needs `npm install opusscript@0.1.1`. Without it the game is silent apart from the built-in voices.

## What the 16-bit consoles added to the engine

See-through layers in any order, sprites of any size, tables that change scroll, windows and color on every line, turned and scaled maps, blending of two pictures, packed recordings, echo, and four-operator FM. The GBA added turned sprites, blending by sixteenths, fades, painted surfaces for its bitmap modes, and the sound stream. None of it names a console.

## Not covered

- SNES 512-pixel and interlaced modes.
- Genesis shadow and highlight, scroll that differs by column, interlace. The window layer is written but no test game uses it.
- GBA sprite-shaped windows, sprite mosaic, and uneven mosaic. No test game uses them.
- Cartridge chips other than Super FX.
- Super FX games on real hardware timing. The chip waits for memory the way the documents describe, but nothing here has been compared with a console.
- Save states, joining midway, a live connection and input delay.
- The WebAssembly cores. They need the same taps.

## Files

| File | What it does |
| --- | --- |
| `translator.mjs`, `pack.mjs` | The picture and sound parts every console shares |
| `nes.mjs`, `gb.mjs`, `gba.mjs`, `md.mjs`, `snes.mjs` | One console each |
| `*-tap.*`, `*-log.mjs`, `build-*.sh` | Log what the real hardware is about to use |
| `superfx.c`, `check-superfx.py` | The Super FX chip and its test |
| `column-test.py` | Makes a column scrolling test |
| `codec.mjs` | Opus, when it is installed |
| `check.mjs` | Play, rebuild, compare |

## A change to mGBA

mGBA rounds red differently from green and blue when it darkens the picture. The patch makes all three round alike, so its picture differs from stock mGBA by at most one shade in 31 during fades.

## Choosing test games

Read a game's own README first, not only its license. Some authors ask that their work not be used in AI-assisted projects or as a demo. Two games were removed from this experiment for that reason.

## License

GPL-2.0-or-later, with exceptions that follow the emulators they change: `gambatte-tap.patch` is GPL-2.0-only, and `clownmdemu-tap.patch`, `md-tap.c` and `md-tap.h` are AGPL-3.0-or-later. `lakesnes-tap.patch` is MIT. `mgba-tap.patch`, `gba-tap.c` and `gba-tap.h` are MPL-2.0. All of this stays on the server. The engine in TAF contains no emulator code.
