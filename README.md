# taf-retro

Game Boy, Game Boy Color and NES games in a terminal, as a [TAF](https://github.com/lowtolerance/TAF) application. Every picture is colored text characters. Pick a game from the shelf and it starts running beside the list.

## Play

You need Node.js 22.5 or newer, and git.

```sh
npm install
npm run get-games     # fetches a dozen free homebrew games
npm start             # in this terminal, with sound
npm run web           # in the browser, at http://127.0.0.1:3777, with sound
npm run telnet        # for callers, at telnet 127.0.0.1 2424
```

For your own games, put `.gb`, `.gbc`, `.nes` or `.zip` files in `games/`, or name a folder: `npm start -- /path/to/games`. In the browser, press O or drop them on the page. They stay in that browser.

| Option | Effect |
| --- | --- |
| `--blocks half`, `quadrant` or `sextant` | How finely to draw. `quadrant` is the default. `sextant` is sharpest, but needs a font with Unicode 13 block characters |
| `--ansi` | For classic BBS terminals: 16 colors and CP437 blocks. Telnet callers with one get this by themselves |
| `--saves <dir>` | Where saves go |
| `--no-sound` | Play in silence |
| `--port`, `--host` | Where `--telnet` or `--web` listens. Telnet is not encrypted |

## Keys

| Key | Action |
| --- | --- |
| Arrows or W A S D | Direction pad |
| X, K or Space | A |
| Z or J | B |
| Enter, Tab | Start, Select |
| Esc | Menu: saves, speed, view, colors, back to the games |
| F2, F3 | Save, load |
| R, F, V | Rewind, fast forward, a closer view |
| F1, Ctrl+X | All keys, leave |

On the shelf, F marks a favorite, `/` searches and Tab changes the system.

**Saves.** Leaving a game keeps your place, and so does a dropped line. There are four slots a game besides, and the cartridge's own battery saves work.

**Holding keys.** The browser and terminals with the [kitty keyboard protocol](https://sw.kovidgoyal.net/kitty/keyboard-protocol/) say when you let go of a key. Others don't, so there a press is a tap. For games that need you to keep moving, set Direction keys to "stay down" in the menu. Puzzle and role-playing games suit plain terminals best.

## How much you can see

| Window | Game Boy (160x144) | NES (256x224) |
| --- | --- | --- |
| 80x25 | About a fifth of the pixels. Big shapes are clear, small text is not | About a tenth |
| 160x72 | Every pixel | About half the lines |
| 195x75, sextants | Every pixel | Every line |

## Over a network

Measured with 30 pictures a second and button presses throughout.

| Game and window | KB a second |
| --- | --- |
| Tobu Tobu Girl Deluxe, 80x25, 16 colors | 3 |
| Tobu Tobu Girl Deluxe, 80x25 | 26 |
| Tobu Tobu Girl Deluxe, 160x72 | 69 |
| Rex Run, which scrolls all the time, 80x25 | 46 |

When a terminal falls behind it gets fewer pictures, while the game keeps its speed. One caller takes about 5% of a processor core.

## Use it from another TAF app

```js
import { createRetro, folderStorage, loadCore, play, scan } from 'taf-retro'

const retro = createRetro({ games: scan('/path/to/games'), core: loadCore, storage: () => folderStorage(`saves/${callerId}`) })
await play(transport, retro)       // you own the transport
await ui.push(retro, { colors })   // or from inside an app
```

With `ui.push`, grant what you have: `keyboard` (key releases), `link` (pacing), `sound`, `blocks`, `colors: 16`.

A bulletin board can also run `src/door.js` as a child process that serves all its callers. Its messages are listed at the top of the file. NIGHTLINE's Retro Arcade door works this way. It offers only the free games in `games/catalog.json`, plus a folder you name in `RETRO_GAMES`.

## Add a system

Each emulator is a [libretro](https://www.libretro.com) core compiled together with `cores/host.c`, a front end of about 100 lines. Add the core to `scripts/build-cores.sh`, then describe the system in `src/systems.js`. Cores that need a graphics card or a BIOS file won't work this way.

## Tested

The dmg-acid2 and cgb-acid2 accuracy pictures come out right on every pixel. The free games all start and take input. Saves, rewind, a dropped line, a slow line, 16 colors, tiny windows, Telnet, and Chrome at desktop and phone sizes were checked by automated play.

Not tested: commercial games, Windows Terminal, SyncTERM, SSH, Safari and real phones.

**Sound** goes through TAF's audio engine, kept in `vendor/` until it is published. In a terminal it needs PipeWire, PulseAudio, ALSA, SoX or FFplay. Windows needs nothing extra, but sound there has not been tried yet.

Known limits: one player, and Telnet callers play in silence.

## License

GPL-2.0-or-later. `src/pixels.js`, `src/keyboard.js` and `src/host.js` come from [TAF-DOOM](https://github.com/lowtolerance/TAF-DOOM). `cores/gambatte.wasm` is [Gambatte](https://github.com/libretro/gambatte-libretro) at 5ab5012 (GPL-2.0) and `cores/fceumm.wasm` is [FCEUmm](https://github.com/libretro/libretro-fceumm) at 774c624 (GPL-2.0-or-later), both unmodified. `games/catalog.json` gives each game's author, license and source. The accuracy pictures in `test/data` are by Matt Currie (MIT).
