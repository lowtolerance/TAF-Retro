# NES as a stream of changes

An experiment, December 2026. The game runs in FCEUmm on the server. Instead of pictures and sound, it sends what the game changed in the console's picture and sound chips: tiles, scroll, sprites, colors and notes. A small receiver holds copies of those two chips and rebuilds everything. It has no game program, no processor and no emulator.

Nothing in TAF-Retro uses this yet.

## Try it

    experiments/nes-stream/build.sh
    node experiments/nes-stream/check.mjs games/squirrel_domino.nes 3000

`build.sh` needs git, make and a C compiler. `check.mjs` presses random buttons, sends each frame as one packet, rebuilds it from the packet alone and compares every pixel and sound sample with the emulator. It fails on any difference. `npm run get-games` fetches the other free games. `nova-level1.txt` plays the first level of Nova the Squirrel.

## Results

Nova the Squirrel, 900 frames of running through the first level at 60 frames a second. Average per frame as sent to a terminal, base64 included:

| Method | Size |
| --- | ---: |
| TAF to Kitty, whole pictures | 6.89 KB |
| TAF to Kitty, changes only (`experimental/kitty-frames`) | 2.58 KB |
| SyncTERM image commands, best effort, every fifth frame sampled | 2.39 KB |
| IDX2 draft | 0.55 KB |
| This, picture only | 66 bytes |
| This, picture and sound | 81 bytes, about 4.8 KB a second |

The first four are pictures only. All four free NES games match exactly in both picture and sound.

## The general version

`translate.mjs` does the same job without NES chips on the client. It turns each frame into the terms of a general 2D and sound engine, the draft in TAF's `experimental/render-by-instruction` branch, then checks the result against the real picture and patches any difference.

    node experiments/nes-stream/check-general.mjs path/to/TAF/packages/taf-scene-draft games/squirrel_domino.nes 3000

It is also smaller, because it sends only what the screen needs and trickles the rest early. Average bytes per frame before base64, picture and sound:

| Game | NES chips on the client | General engine |
| --- | ---: | ---: |
| Squirrel Domino | 14.0 | 9.9 |
| Concentration Room | 14.6 | 8.9 |
| Thwaite | 41.8 | 39.7 |
| Nova, random buttons | 111.2 | 22.5 |
| Nova, level 1 script | 55.1 | 23.7 |

Pixels match exactly. Sound matches in loudness and pitch but not sample for sample.

## Files

| File | What it does |
| --- | --- |
| `fceumm-tap.patch`, `tap.c` | Log what each chip is about to use, with the scanline or cycle |
| `picture.mjs` | Write picture changes. Rebuild the picture line by line |
| `sound-events.mjs` | Write sound register changes. Read them back in time order |
| `sound-chip.mjs` | The sound chip, following FCEUmm's default quality at 48 kHz |
| `translate.mjs`, `check-general.mjs` | The general version and its check |
| `stream.mjs` | One packet per frame. This is the interface to use |

## How it stays exact

- Memory changes are sent just before the chip reads them, so changes partway down the screen land on the right line. Ordinary lines cost nothing beyond a run count.
- FCEUmm runs the sound chip's rhythm tick when the current instruction ends, or up to 513 cycles late during a sprite copy. The receiver predicts each tick and the stream carries the lateness. Without it the triangle channel drifts out of step.
- Packets depend on earlier ones. They must arrive in order, and a caller who joins late needs a full copy of both chips first. That is not written yet.

## Not covered

- Artwork bank switching is sent as changed bytes, which is correct but wasteful. None of the test games do it heavily.
- Extra picture and sound hardware on some cartridges (MMC5, VRC6 and others), PAL consoles, light guns.
- The sample channel is written but untested, since no test game uses it.
- Save states, rewind and reset during a stream.
- A live connection. Input delay has not been measured.
- The WebAssembly core. It needs the same patch and a rebuild with `scripts/build-cores.sh`.

## License

GPL-2.0-or-later. `picture.mjs` and `sound-chip.mjs` follow FCEUmm's code closely, so a receiver built from them carries that license too. The general engine in TAF contains none of this code, and `translate.mjs` stays on the server.
