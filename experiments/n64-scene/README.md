# N64 as a scene

An experiment, January 2027. The game and its emulator run on the server. The server reads what the game asks its graphics chip to draw and turns that into a plain scene: meshes, matrices, textures, and a description of shading and blending. The client keeps those and draws them with its own graphics card. It knows nothing about the N64.

Earlier work in `../n64-stream` matched every pixel and repaired what the client got wrong. Filtering, dithering and blending made nearly every pixel need a repair. **This one sends no pixels and repairs nothing, so the picture is close, not exact.**

## Now SCENE3

Live play and `check.mjs` use [SCENE3](../gamecube-scene/SCENE3.md), the format of every console here. `../gamecube-scene/plain.mjs` translates what `reader.mjs` makes. The web page still uses the older packets, from `SCENE=1 node check.mjs`.

| Game | Bytes a scene, SCENE1 and SCENE3 | Against the emulator, SCENE1 and SCENE3 |
| --- | ---: | ---: |
| Star Fox 64, 2 minutes: title, menu, map, briefing, Corneria | 2,482 and 2,578 | 29.7 and 29.5 dB |
| Goose64, 40 seconds | 46 and 47 | 33.0 and 33.2 dB |
| Wizard of the Board, 60 seconds | 21 and 26 | 24.6 and 33.0 dB |

Text and other flat artwork is sharper, because the nearest texel is now picked where the console picks it. Games are drawn at 640 by 480 whatever they use. Star Fox 64 needed three things that SCENE3 did not have, all optional: gamma on the finished picture, fog worked out at the corners, and drawing over the last picture, for the trails in its menu.

Colors across a large face close to the eye follow perspective, where the console blends them flat across the screen. The console reads artwork half a pixel over. That is copied for see-through artwork, and not for solid faces, whose edges would move.

## Results

These are SCENE1's.

Picture only. "Scenes" is how often the game itself draws.

| Recording | Scenes a second | Bytes a scene | KB a second |
| --- | ---: | ---: | ---: |
| Star Fox 64, 50 seconds: title, menu, Training | 29 | 232 | 6.8 |
| Star Fox 64, 80 seconds: map, briefing, Corneria's opening | 29 | 1,221 | 36 |
| Wizard of the Board | 60 | 28 | 1.7 |
| Lunar Assault 64, prologue | 60 | 26 | 1.6 |
| Goose64, mostly standing still | 60 | 44 | 2.7 |

- The same screen in `../n64-stream` took about 8,100 bytes a frame with sound, or 330 to 470 KB a second live.
- Both halves hold the same scene after every packet. `check.mjs` fails if they do not.
- Against the emulator at 320 by 237, the median difference is 24 dB in Training and 30 dB in Corneria. Most of it is the console's dithering and hard edges.
- Sound adds about 4 KB a second as stereo Opus in live play. Recorded packets leave it out.

## How it works

- **Models** are sent once. In flight Star Fox 64 reuses about 110 to 160 and adds almost none.
- **Movement is shared.** Everything fixed to the ground moves the same way past the camera. Each packet holds a few movements and says which one each object follows. The server keeps the client's copy of every matrix and corrects any that would land more than about a third of a pixel out.
- **Stars** are one cloud that turns and shifts as a whole.
- **Shading** is up to two steps of `(a - b) * c + d`, with fog, lamps and cutouts. `view.js` builds a shader for each combination.

## Not covered

- **Live play over the internet.** Everything was played on one computer.
- Loading. A new screen can need 20 to 80 KB at once, and the map redraws its planets as new artwork all the time.
- Graphics programs other than the F3DEX and F3DEX2 families. Sprites through S2DEX, and libdragon games, are skipped.
- Games that draw into memory with the processor, or use the finished picture as a texture.
- Antialiased edges. The web client assumes a 320 by 240 picture, so it shows a corner of games that draw at 640 by 480, such as Goose64. Live play in Relay handles both.
- `reader.mjs` trusts its input, and so does `scene.js`. Relay's own client checks everything.

## Play live

Relay's `experimental/scene3-together` branch draws these scenes itself. Build `tap` as below, then:

    RBI_ROOT=path/to/RBI node live.mjs game.z64

In Relay choose **Raw TCP**, **127.0.0.1**, port **4764** and **TAF Auto**. Arrows steer, Z is A, X is C-down and Enter is Start. One caller plays at a time, from this computer only.

Goose64 ran at its full 30 scenes a second and 6 KB a second for 40 seconds. A key took 33 ms to reach a finished picture, or 43 to 67 ms at the 95th percentile, not counting keyboard, network or monitor.

| Live on one computer, framing included | Pictures a second | KB a second | Key to picture, median and 95% |
| --- | ---: | ---: | ---: |
| Star Fox 64, menus and Training, 80 seconds | 29.5 | 11.7 | 33 and 58 ms |
| Star Fox 64, map, briefing and Corneria, 120 seconds | 28.6 | 45.6 | 44 and 81 ms |
| The first run, with sound | 29.5 | 18.2 | 33 and 59 ms |
| The second run, with sound | 28.1 | 52.4 | 54 and 98 ms |

Sound needs `npm install opusscript@0.1.1` in this folder or above it. Set `SOUND=0` to leave it out, or to another number of bits a second. The default is 32000. Against the emulator it is within about 1 dB in five bands from 60 Hz to 14 kHz. Each run with sound ran dry twice, for under 30 ms together.

No run skipped a scene or started again. Start the host from the folder that holds `core`.

Artwork unused for longest is now retired, so a long game cannot fill the client's memory. Packets that retire nothing are unchanged.

## Try it

Build the core with `../n64-stream/build.sh`, then build `tap.c` the same way as that folder's tap. It needs a game you own or a free one. No game or recording is included.

    ./tap game.z64 keys.txt 3000 game.log
    node check.mjs game.log 0 packets.bin
    node render.mjs game.log 0 15
    python3 page.py packets.bin sound.m4a "Name" replay.html

Logs, packets and pages hold artwork and sound from the game. Keep them private.

| File | Runs on | What it does |
| --- | --- | --- |
| `tap.c`, `log.mjs`, `pairs.mjs` | server | Records a game and pairs each scene with its picture |
| `reader.mjs` | server | Drawing commands to scene |
| `encoder.mjs` | server | Scene to packets |
| `live.mjs` | server | Plays a game live for one caller |
| `sound.mjs` | server | The emulator's sound to Opus |
| `scene.js`, `view.js` | client | Packets to scene, scene to screen |
| `check.mjs`, `render.mjs` | tests | Same scene on both sides, and how close the picture is |

## License

`encoder.mjs`, `scene.js` and `view.js` are MIT, like their copies in [RBI](https://github.com/lowtolerance/RBI), where the format is described. Everything else here is GPL-2.0-or-later.
