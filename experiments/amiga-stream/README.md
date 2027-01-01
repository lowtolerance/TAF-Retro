# Amiga as drawing instructions

An experiment, January 2027. The game and its emulator run on the server. The client keeps a copy of the graphics memory and repeats the blitter's work on it, so most drawing costs a short instruction. It rebuilds each line of the picture from that memory, and plays the sound from samples and notes. It knows nothing about the Amiga or any game.

**Every recorded picture below comes out pixel for pixel.** What the client would get wrong is found on the server and mended in the same packet. In the three games that was one picture in 10,852.

## Results

Packets hold picture and sound. They were packed with deflate, keeping the last 32 KB.

| Recording | Pictures | Bytes, mean | Bytes, median | KB a second | Mended pixels |
| --- | ---: | ---: | ---: | ---: | ---: |
| Menace, 55 seconds of the first level (no sound in this version) | 2,751 | 56 | 39 | 2.8 | 106 |
| First Rain, 90 seconds from power-on | 4,500 | 102 | 12 | 5.1 | 0 |
| X-Out demo, shop screen with music | 3,601 | 32 | 19 | 1.6 | 0 |

- **A 56k modem** carries about 5.6 KB a second. Menace fits. First Rain fits during play, but its title, music and first screen arrive in a burst that would take a modem up to ten seconds.
- **Sound** follows the emulator's own output closely: the median likeness (correlation) of short pieces is 0.995, the lowest twentieth 0.97.
- **Hardware tests:** of 200 disks picked from [vAmigaTS](https://github.com/dirkwhoffmann/vAmigaTS) (blitter, copper, sprites, scrolling, windows, modes), 161 match without mending. The other 39 are exact after it.
- The blitter copy agreed with every word the emulated display read, in the two games checked that way.

## What costs more

- Super high resolution, which the Amiga 500 of 1987 didn't have, isn't drawn by the client. It is mended, at 300 to 570 bytes a picture in these tests.
- Changing the number of layers halfway along a line, and the last word of some overscan lines, are mended too.
- A program that mixes its own sound would send the mixed sound. None was tested.

## Not done

- No live play yet. These are recordings, so button lag is not measured.
- Relay doesn't read these packets.
- Only three programs were played. They run on the free AROS system ROM, which several commercial disks don't. A real Kickstart would widen that.
- Amiga 1200 graphics, hard disks and the CD32 are out of scope.

## Files

| File | What it does |
| --- | --- |
| `build.sh`, `hook.py`, `tap.cpp`, `tap.h` | Build [vAmiga](https://github.com/dirkwhoffmann/vAmiga) at a fixed revision with a log of blits, memory changes, lines, colors, sprites and sound writes |
| `log.mjs`, `encoder.mjs` | Read the log and write packets. All knowledge of the Amiga is here |
| `draw.js`, `inflate.js` | The client |
| `check.mjs` | Encode a recording, play it in a second client, compare every pixel and the sound, and report the traffic |
| `pack.mjs`, `page.py`, `replay.html` | Make a self-contained replay page |

```sh
sh build.sh
../../build/amiga-stream/tap rom.bin ext.bin disk.adf keys.txt 4500 game.log 512 512
node check.mjs game.log
node pack.mjs game.log 1400 4500 game.bin && python3 page.py game.bin "Name" game.html
```

Recordings are large, about 650 KB a picture, and hold the game's art. Keep them, and replay pages of commercial games, out of the repository.
