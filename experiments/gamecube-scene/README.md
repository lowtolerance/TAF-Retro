# GameCube as a scene

An experiment, January 2027. As with [the Dreamcast](../dreamcast-scene/README.md), the game and its emulator run on the server, and the client gets models, matrices, lamps and artwork, then draws them itself. It sends no pictures and repairs nothing, so the result is close, not exact.

**The difference:** a Dreamcast game hands over polygons already placed on the screen, so the models had to be worked back out. A GameCube game hands its graphics chip the models, matrices and lamps themselves. Nothing has to be guessed. The shading is what grew: up to 16 steps and 8 pictures, where SCENE2 has two steps and one picture. That is what [SCENE3](SCENE3.md) adds.

## Results

Picture only, drawn by Relay's own renderer and compared with Dolphin's OpenGL renderer, line for line.

| Program | Faces drawn | Bytes a picture, median and average | Against Dolphin, median and least |
| --- | ---: | ---: | ---: |
| `sample.c`: lamps, three steps, mirror mapping, skinning, fog | 1,700 | 417 and 428 | 38 and 35 dB |
| CubedCube, standing at the start | 128,000 | 218 and 1,555 | 33 and 33 dB |
| CubedCube, flying and turning, 20 seconds | 79,000 | 346 and 935 | 27 and 25 dB |

CubedCube's averages hold its loading, about 750 KB, most of it in one packet of 500 KB. Its artwork is unfiltered, so a shift of a third of a pixel, which the encoder allows, changes whole texels. Standing still, 95% of pixels are the same as Dolphin's.

After every packet `check.mjs` compares the drawing list, matrices, lamps and fixed colors on both sides, and every 20 pictures the models too. It fails if they differ.

Live through Relay's receiver and renderer, without its window, on one computer with two processor cores, sound and framing included:

| Program | Pictures a second | KB a second | Key to picture, median and 95% |
| --- | ---: | ---: | ---: |
| `sample.c`, with music | 30 of 30 | 27 | 33 and 44 ms |
| CubedCube, silent | 46 of 50 | 28 | 30 and 121 ms |

Key times leave out the keyboard, network and monitor. Drawing takes 9 and 17 ms a picture with two threads, and encoding 1 and 6 ms.

## Not covered

- **No commercial game has been tried.** Everything here is homebrew, and only two programs.
- **Pictures the game draws into artwork**, such as many shadows, reflections, blur and heat haze. Those passes are dropped, and whatever uses them is skipped. Many commercial games rely on this, and neither test program does, so even the skipping is untested.
- Bent coordinates (indirect textures), used for water and heat. The surface is drawn without the bend.
- Lines and points, embossing, tangents, depth from artwork, and logic blending.
- Corners that each pick their own coordinate matrix. The first one is used for all.
- Smaller copies of artwork are averaged by the client, so a game that supplies different ones looks different.
- Music streamed from the disc. Sound made by the game is sent.
- Pictures copied out in halves, and screens that keep the last picture instead of clearing it.
- Saves, Wii programs, play over the internet, a complete Relay build, and a real Windows computer.
- `reader.mjs` and `scene.mjs` trust their input. Relay's own client checks everything.

`check.mjs` counts what it meets of the second, third and fourth of these.

## Play live

Relay needs `SCENE3`, from its `experimental/rbi-gamecube` branch.

    experiments/gamecube-scene/build.sh
    npm install --no-save opusscript@0.1.1
    RBI_ROOT=path/to/RBI node experiments/gamecube-scene/live.mjs game

In Relay choose **Raw TCP**, **127.0.0.1**, port **4766** and **TAF Auto**. Arrows are the stick, T F G H the C stick and I J K L the D-pad. Z is A, X is B, A is X, S is Y, Q and W are L and R, E is Z, and Enter is Start. One caller plays at a time, from this computer only.

Set `TAP_DATA` to a folder for Dolphin's saves and settings. Without it they are thrown away. Set `SOUND=0` to leave sound out, or to another number of bits a second. The default is 48000.

## Try it on a recording

    cd experiments/gamecube-scene
    ./record.sh game game.log 600 60 keys.txt
    CROP=1 node check.mjs game.log packets.bin

Relay's `tools/scene3-compare.cpp` draws the packets and compares them with Dolphin's pictures. Logs and packets hold artwork from the game. Keep them private.

| File | What it does |
| --- | --- |
| `build.sh`, `dolphin.patch`, `rbi_tap.h`, `rbi_tap.cpp` | Build Dolphin with a tap on its drawing commands |
| `reader.mjs` | GameCube settings to a plain scene |
| `encoder.mjs`, `scene.mjs` | Scene to packets, and packets to scene |
| `swarm.mjs` | Models that move by themselves, for both. Nothing here uses them yet. TAF-Quake does |
| `plain.mjs`, `plain.test.mjs` | The N64 and Dreamcast readers' scenes as SCENE3 |
| `live.mjs` | Plays a game live for one caller |
| `record.sh`, `check.mjs`, `log.mjs` | Tests |
| `sample/sample.c` | A small GameCube scene to test with. It needs only gcc for PowerPC |

Movements and sound are shared with the N64, in `../n64-scene`.

## Programs used

[CubedCube](https://github.com/valdessa/CubedCube) by Sebastián Valdés Sánchez, the build named `RAD_8-OCC_4-BAT_Y-LI_Y-STRUC_2-M_Y-VTX_Y-NLD_Y-RM_0`. It is not included.

## License

GPL-2.0-or-later, like Dolphin. `encoder.mjs`, `scene.mjs`, `swarm.mjs` and `plain.mjs` are MIT.
