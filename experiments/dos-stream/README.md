# DOS on the general engine

An experiment, December 2026. The program runs on the server. The client holds the 2D and sound engine from TAF's `experimental/render-by-instruction` branch, which knows nothing about PCs. The console version is in `../general-stream`.

## Results

Picture and sound together, at the program's own 60 to 70 frames a second. A 56k modem carries about 6 KB a second.

| Program | Bytes a frame | KB a second | Fits 56k |
| --- | ---: | ---: | --- |
| Betrayed Alliance: Book 1, original DOS version, EGA and 18-voice FM | 25.9 | 1.8 | Yes |
| The same game in TAF-SCI, 30 fps | 36.0 | 1.1 | Yes |
| 99Things, CGA | 21.6 | 1.5 | Yes, after the first screen |
| YATC, a falling-block game with sampled music | 44.2 | 3.1 | Mostly, new screens take seconds |
| Little Game Engine demo, 16 colors, hardware scrolling | 93.7 | 5.6 | No |
| The same demo in 256 colors | 152.8 | 9.2 | No |
| Super Vinnie, a platformer with two scrolling layers | 255.3 | 17.9 | No, up to 47 KB a second in play |

- Every pixel matched in the 36,128 DOSBox frames and 6,000 TAF-SCI frames.
- Text screens are skipped, because TAF-DOS already sends text as text.

## How it works

A DOS program paints its own screen, so there are no tiles or sprites to forward. The client keeps a painted surface. The server compares it with the new picture and sends copies, filled boxes and new pixels.

- **Hardware scrolling:** the surface is all of video memory, and scrolling only moves where the screen starts in it. That cut scrolling scenes in the 256-color demo from about 45 KB a second to about 13.
- **SCI pictures:** Sierra-style pictures are lists of lines and fills. For this game's 100 pictures those lists compress to 7.1 KB on average, and the finished pixels to 5.1 KB. So the engine has no line or fill commands.
- **What stays expensive:** sprites drawn into the picture, because each move changes many small runs of pixels.

## Sound

| Source | Sent as | Typical difference |
| --- | --- | --- |
| AdLib and OPL3 | Notes, with each volume curve as a few straight or curved pieces. About 9 bytes a frame | 1.0 dB from DOSBox, 0.7 dB from the core TAF-DOS uses |
| PC speaker | Pitch changes | 1.1 dB |
| Sound Blaster samples | Opus at 16,000 bits a second, about 33 bytes a frame | 4 to 5 dB |

`sci-adlib.mjs` gives TAF-SCI, which is silent today, its music from the game's own instrument bank. In the title song all 103 notes and all four instruments match what the original driver writes, and the sound is within 2.3 dB.

Nobody has listened to any of this yet. The numbers are measurements only.

## TAF-DOS

`play-taf-dos.mjs` runs a program in TAF-DOS itself and streams it live. It needs TAF-DOS's `experimental/render-by-instruction` branch.

- **Betrayed Alliance** ran for two minutes from the title to typed commands. Every pixel matched, at 1.4 KB a second with music. The longest wait on a simulated 56k line was 1.1 seconds.
- **The Little Game Engine demo** ran for half a minute in 256 colors with hardware scrolling. Every pixel matched.
- Key presses were scripted. Nobody has played over a real connection, and button lag is not measured.
- Sound Blaster samples and the speaker are not hooked up here yet, only AdLib.

`check-taf-dos.mjs` checks the VGA capture alone, without DOS. The table above comes from DOSBox.

## Try it

    experiments/dos-stream/build.sh
    npm install opusscript@0.1.1     # optional, for Sound Blaster
    node experiments/dos-stream/check.mjs path/to/TAF/packages/taf-scene-draft game-folder GAME.EXE 60 keys.txt

| File | What it does |
| --- | --- |
| `screen.mjs` | Painted screens |
| `dos-sound.mjs`, `sci-adlib.mjs` | FM, speaker and samples, and SCI songs |
| `dosbox-tap.patch`, `dos-tap.*`, `dos-run.c`, `dos-log.mjs` | Run DOSBox and log its hardware |
| `play-taf-dos.mjs` | Run a program in TAF-DOS, live |
| `check*.mjs`, `vga-probe.asm` | Play, rebuild, compare |

## Not covered

- FM drum mode, MIDI, Gravis Ultrasound, and speaker speech.
- High color, and palette changes partway down the screen.
- A live connection, button lag, and joining midway.

## Choosing programs

Read the author's notes first. DOSBox Pure was dropped because its project does not accept AI-written code. The programs tested are free to use, and none is included here. Betrayed Alliance is by Ryan Slattery, Little Game Engine by mills32, Super Vinnie by Mikhail Bratus, YATC by Shaun Brandt and 99Things by 4am Programming.

## License

GPL-2.0-or-later, like DOSBox. All of it stays on the server.
