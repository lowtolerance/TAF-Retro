# Dreamcast as a scene

An experiment, January 2027. As with [the N64](../n64-scene/README.md), the game and its emulator run on the server, and the client gets models, matrices and artwork, then draws them itself. It sends no pictures and repairs nothing, so the result is close, not exact.

**The difference:** an N64 game hands its graphics chip models and matrices. A Dreamcast game does that math itself and hands over polygons already placed on the screen. So the models have to be worked back out.

## How the models come back

Each corner arrives as x/z, y/z and 1/z. That is enough to undo the division and get a point in space. However a solid thing moves, its points in one picture are one linear change away from its points in the last.

1. **Recognize.** A strip's material and texture coordinates stay the same while it moves, so they serve as its name.
2. **Solve.** Find the change that carries the named strips from the last picture to this one. Strips that disagree lose their say.
3. **Group.** What moves together becomes one body with one matrix. The world is usually the largest.
4. **Fill in.** Strips may be missing because they are out of view, turned away, or cut at the near plane. The client handles those itself. Pieces of cut polygons are recognized and dropped.
5. **Bend.** What fits no single change, such as a walking figure, keeps its corners, and only their new places are sent.

`recover.hpp` does this. `recover.test.cpp` checks it on shapes whose movement is known.

## Now SCENE3

Live play and `check.mjs` use [SCENE3](../gamecube-scene/SCENE3.md), the format of every console here, through `../gamecube-scene/plain.mjs`. It gained one thing for this: see-through faces sorted by distance, which a client announces as `SORT1`. Fog tables become the nearest of its five fog curves. Linear and exponential tables fit within 3%, and `check.mjs` says when one does not.

Dreamcrawler, 24 seconds: 96 bytes a picture as SCENE2 and 106 as SCENE3, with the same picture and live speed. Glass, both fogs, second colors, cutouts and bending models were compared on made-up scenes, in Relay's `tests/plain.cpp`.

**In The Line Of Fire's level and `sample.c` have not been run through SCENE3.** The results below are SCENE2's.

## Results

Recorded play, picture only, drawn by Relay's own renderer and compared with Flycast at 640 by 480.

| Program | Corners a picture | Bytes a picture, median and average | Against Flycast, median and least |
| --- | ---: | ---: | ---: |
| Dreamcrawler, 20 seconds | 1,500 to 3,300 | 12 and 128 | 59 and 42 dB |
| `sample.c`: table fog, shine, lighting, glass | about 700 | 86 and 139 | 46 and 40 dB |
| In The Line Of Fire, first level | 16,600 to 51,300 | 2,658 and 3,703 | 44 and 38 dB |

After every packet both halves hold the same drawing list and matrices, and every 20 pictures the same edited meshes. `check.mjs` fails if they do not.

Live through Relay's decoder, on one computer with two processor cores, sound and framing included:

| Program | Pictures a second | KB a second | Key to picture, median and 95% |
| --- | ---: | ---: | ---: |
| Dreamcrawler, 60 seconds | 59 | 12.7 | 16 and 18 ms |
| `sample.c`, 40 seconds | 60 | 24 | 17 and 20 ms |
| In The Line Of Fire, standing | about 26 | about 100 | not measured alone |
| In The Line Of Fire, turning | about 17 | 130 to 230 | not measured alone |

Key times leave out the keyboard, network and monitor. The first two ran dry of sound once each, for under 50 ms.

In The Line Of Fire is a hard case: it sends the whole level, seen or not, as up to 16,000 loose triangles. It draws about 30 pictures a second by itself, so **it does not yet keep up**. One computer did everything.

## Not covered

- **No commercial game has been tried.** Everything here is homebrew.
- Modifier volumes, the chip's way of drawing shadows. They are recorded but not sent.
- Pictures drawn into artwork, such as mirrors and some effects. Those passes are skipped.
- Full-motion video. It arrives as new artwork each time, near 600 KB a second and 17 pictures a second here.
- Bump maps, the second picture buffer, and mipmaps. Flycast ran without mipmaps for the comparison.
- Artwork that scrolls by changing texture coordinates is sent as new models.
- Play over the internet, a complete Relay build, and a real Windows computer.
- `reader.mjs` and `scene.js` trust their input. Relay's own client checks everything.

## Play live

Relay needs `SCENE3`, `SWARM1` and `SORT1`, from its `experimental/scene3-together` branch.

    experiments/dreamcast-scene/build.sh
    npm install --no-save opusscript@0.1.1
    RBI_ROOT=path/to/RBI node experiments/dreamcast-scene/live.mjs game.cue

In Relay choose **Raw TCP**, **127.0.0.1**, port **4765** and **TAF Auto**. Arrows are the stick and I J K L are the D-pad. Z X A S are the A B X Y buttons, Q and W the triggers, and Enter is Start. One caller plays at a time, from this computer only.

Flycast starts games without a console BIOS. Set `TAP_DATA` to a folder for its saves and settings. Set `SOUND=0` to leave sound out, or to another number of bits a second. The default is 48000.

## Try it on a recording

    cd build/dreamcast-scene
    ./tap game.cue keys.txt 3000 game.log 60
    ./recover game.log > game.scene
    node ../../experiments/dreamcast-scene/check.mjs game.scene packets.bin

The last number draws every sixtieth picture with Flycast too, for comparison. Logs, scenes and packets hold artwork from the game. Keep them private.

| File | What it does |
| --- | --- |
| `build.sh`, `flycast.patch`, `rbi_tap.h` | Build Flycast with a tap on its drawing lists |
| `tap.cpp` | Runs a game, recorded or live |
| `recover.hpp`, `emit.hpp`, `recover.cpp` | Polygons to models and movements |
| `reader.mjs` | Models and PowerVR materials to a plain scene |
| `live.mjs` | Plays a game live for one caller |
| `check.mjs`, `log.mjs`, `recover.test.cpp` | Tests |
| `sample/sample.c` | A small Dreamcast scene to test with, built with KallistiOS |

The encoder and its client half are in `../gamecube-scene`. [SCENE2.md](SCENE2.md) describes the older format.

## Programs used

[Dreamcrawler](https://github.com/cegonse/dcjam2016) and [In The Line Of Fire](https://github.com/PH3NOM-PRO/in-the-line-of-fire). The second asks for more video memory than it gets, so some artwork of other rooms was left out, one texture was renamed to the name it looks for, and a failed check on a missing texture was skipped. Some of its artwork still shows as stripes, in Flycast too. Neither program is included.

## License

GPL-2.0-or-later, like Flycast. The encoder and client half stay MIT.
