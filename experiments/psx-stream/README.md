# PlayStation on the general engine

An experiment, December 2026. The program and its emulator run on the server. The client holds the 2D and sound engine from TAF's `experimental/render-by-instruction` branch, which knows nothing about consoles. The other consoles are in `../general-stream`, and DOS is in `../dos-stream`.

Two complete homebrew games run, plus free demos and test programs. **No commercial game has been tried.**

## Results

Picture and sound together, at 60 frames a second. A 56k modem carries about 6 KB a second. "Commands" is what the program itself sends to the console's graphics chip.

| Program | Commands, bytes a frame | Sent, bytes a frame | KB a second | Fits 56k |
| --- | ---: | ---: | ---: | --- |
| PSX-Minecraft, walking, digging and looking around, 30 fps | 6,100 | 68 | 4.1 | Mostly, waits up to 1.7 s after 12 s of loading |
| Celeste Classic, five rooms, disc music and effects | 1,300 | 97 | 5.8 | Just, waits up to 1.4 s at new rooms |
| n00bDEMO, spinning 3D logos at 640 by 480 | 9,500 | 38 | 2.3 | Mostly, waits up to 1.8 s after 3 s of loading |
| n00bDEMO, a room lit by a moving lamp | 10,100 | 549 | 33 | No |
| n00bDEMO, a shaded character of 1,390 polygons | 20,300 | 662 | 40 | No |
| n00bDEMO, star-shaped windows onto a city | 5,100 | 136 | 8 | No |
| Walking over a 3D floor (`fpscam`) | 960 | 46 | 2.8 | Yes |
| 1,000 bouncing balls | 12,700 | 107 | 6.4 | Just over |
| hit-green, 2D text and tiles | 3,500 | 20 | 1.2 | Yes |
| PSXNICCC, a recorded stream of new polygons | 1,300 | 520 | 31 | No |

- All of video memory and the picture matched the emulator in all 27,460 frames of 46 runs. Most frames needed no repair. The rest had a few pixels of rounding, which the server fixes.
- **Loading is the weak spot.** One program puts 786 KB of textures into memory at the start, 131 KB compressed, which takes 22 seconds on a modem. Nothing here waits until a texture is needed.

## How it works

The console already draws from commands, so those become general shapes: triangles, boxes, lines, fills and copies in a painted surface. Three things make them small.

- **Shapes continue old shapes.** Each one names the shape it was in the last frame and says only what changed.
- **Corners come from the camera.** The console turns 3D points into screen positions with a small matrix unit. The tap sees both sides of that, so the server sends the 3D points once and afterwards only the camera. In the first 15 seconds of n00bDEMO that cut 620 bytes a frame to 47.
- **Colors come from the lamps.** The same unit works out shading, so for shaded models the server sends each corner's direction once and afterwards only the lamps.

What stays expensive: a new drawing order in every frame, lighting that a program works out itself, and shapes that are new in every frame.

## Sound

All 24 voices, reverb, and music from the disc.

- **Short and looping recordings** are sent once, in four-bit blocks. Three sound programs differ from the emulator by 0.2 to 1.8 dB in frequency bands.
- **Long recordings** go as Opus pieces of a fiftieth of a second. Celeste's effects would be 450 KB in the console's own format, and this makes them about nine times smaller. The server also spots recordings as the game loads them and sends them ahead when the line is free. One that is needed too soon starts playing while the rest arrives.
- **Disc music** goes as Opus in mono, about 2 KB a second.

## Not covered

- Films and three-byte color, and one voice bending another's pitch.
- Sound that a game keeps writing into the memory a voice is already playing. PSn00bSDK's stream player does this, and only its first piece is heard.
- Fog worked out by the matrix unit. It arrives as plain color changes.
- Live play, button lag and joining midway.

## Try it

    experiments/psx-stream/build.sh
    npm install opusscript@0.1.1     # optional, for disc music and long recordings
    node experiments/psx-stream/check.mjs path/to/TAF/packages/taf-scene-draft program.exe 600 buttons.txt sound.wav

No Sony BIOS is needed. The emulator is [PCSX ReARMed](https://github.com/libretro/pcsx_rearmed) with its own stand-in, and the build script expects a 64-bit ARM machine.

Test programs came from [PeterLemon/PSX](https://github.com/PeterLemon/PSX) and the examples in [PSn00bSDK](https://github.com/Lameguy64/PSn00bSDK). The games are [PSX-Minecraft](https://github.com/EngineersBox/PSX-Minecraft) and [ccleste-psx](https://github.com/wildmonkeydan/ccleste-psx), built from source. None are included here.

A distribution's MIPS compiler brings helper routines for newer chips, and programs built with them hang at startup. Use the PSn00bSDK compiler, or build those routines for the R3000. PSX-Minecraft also needs its author's PSn00bSDK branch, `multiple-allocators`, with a check for empty requests added to `tlsf_malloc`.

| File | What it does |
| --- | --- |
| `psx.mjs` | Commands to shapes, points to camera moves, voices to notes, and the check of video memory |
| `psx-log.mjs` | Reads the tap's log |
| `pcsx-tap.patch`, `psx-tap.c`, `psx-tap.h` | The tap in the emulator and the program that runs it |
| `check.mjs` | Runs a program through both halves and fails on any wrong pixel |
