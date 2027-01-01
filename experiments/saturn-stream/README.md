# Saturn on the general engine

An experiment, January 2027. The program and its emulator, Yabause, run on the server. The client holds the general engine from TAF, which knows nothing about consoles. PlayStation is in `../psx-stream` and the other consoles are in `../general-stream`.

**Picture only. There is no sound yet, interlaced high resolution does not work, and no commercial game has been tried.** All test programs are samples from Jo Engine.

## Results

75 of its 76 samples ran for 26,696 frames without a wrong pixel in the picture or in either frame buffer. 45 of them average under 6 KB a second, which is about what a 56k modem carries. Many of those are simple screens.

Longer runs with scripted buttons, at 60 frames a second and after loading:

| Sample | Bytes a frame | KB a second | Fits 56k |
| --- | ---: | ---: | --- |
| Vertical shooter, 1,496 frames | 40 | 2.4 | Yes, waits up to 0.2 s |
| First-person shooter, 1,494 frames | 717 | 43 | No |
| Anti-gravity race, 2,395 frames | 1,215 | 73 | No |

In the race, 79 pixels in 15 frames were rounded differently and sent as repairs.

What costs the most in the sample sweep: a maze and a smooth camera (over 3,000 KB a second), ray tracing (1,370), full-screen video, voxels, and models whose corners or lighting change every frame.

## How it works

- **The sprite chip (VDP1)** stretches pictures between four corners. Each command becomes a general stretched picture, drawn by the same rules for lines, gaps, shading and early row ends.
- **The background chip (VDP2)** becomes stacked maps of 8x8 squares. Each pixel finds its two topmost layers and mixes them. A floor or sky that leans into the distance reads its scale from a list, along a line through it. The list is sent once, and then only the line moves. In the race that cut the layers from 983 bytes a frame to 46.
- **The camera** has to be worked out, because the Saturn has no 3D chip. Programs divide by a point's depth and then multiply twice, so the tap on the CPU's divider sees every point as the camera does. Distances between points never change when a camera moves. `camera.mjs` uses that to recognize points, solve for the camera and for each thing that moves on its own, and send each point once.

## What is missing

- Sound.
- Interlaced screens. The fighting sample (704 by 480) is wrong in places and costs 4,600 KB a second.
- Turning planes that also use line colors or a rotation window. They are sent as finished squares, which is exact but heavy.
- Programs that project points some other way than divide, then multiply. They stay exact, but every corner is sent again.

## Two notes on the emulator

- Yabause draws layers on a thread of its own, which races the program. The tap turns that off. Before, one sample showed colors from the wrong moment.
- Its fast path for finished pictures took the back color of every line from the first line, so skies with a gradient came out flat. `yabause-tap.patch` fixes that.

## Try it

Needs TAF's engine with stacked layers and stretched pictures (`packages/taf-scene-draft`, branch `experimental/rbi-stack`).

```sh
sh experiments/saturn-stream/build.sh demos
node experiments/saturn-stream/check.mjs path/to/TAF/packages/taf-scene-draft build/saturn-stream/discs/demo-3D/game.cue 600
```

Jo Engine's license and credits apply to its samples. Nothing from them is in this repository.
