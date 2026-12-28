# TAF-Retro · TAF 1.6 development

Play games for 18 retro systems in your terminal or browser with this [TAF](https://github.com/lowtolerance/TAF) application. Browse the library with a keyboard, mouse, touch screen or standard browser gamepad. The shelf shows a live preview or the place you saved. Games start in text mode. In a browser, **F4** or **Pixels** switches the preview and the game to the original framebuffer. **Text** switches back without restarting the game.

This branch uses the [TAF 1.6 R1 candidate](https://github.com/lowtolerance/TAF/commit/688c2c0bd3359e7cdb67fa08dcd0c71498060a99). The SDK still reports a development package version. See [host integration and testing](W10.9.md) for the exact revision and capabilities.

| System | Files | Free games included |
| --- | --- | --- |
| Game Boy, Game Boy Color | `.gb` `.gbc` | 9 |
| Super Game Boy | `.sgb` | |
| Virtual Boy | `.vb` `.vboy` | |
| Pokémon mini | `.min` | |
| Game Boy Advance | `.gba` | 9 |
| NES | `.nes` | 4 |
| Super NES | `.sfc` `.smc` | |
| Master System, SG-1000, Game Gear | `.sms` `.sg` `.gg` | |
| Genesis | `.gen` `.md` `.bin` | 2 |
| PC Engine (HuCard) | `.pce` | |
| SuperGrafx (HuCard) | `.sgx` | |
| Atari 2600, 7800 | `.a26` `.bin`, `.a78` | |
| Neo Geo Pocket, WonderSwan | `.ngp` `.ngc`, `.ws` `.wsc` | |
| CHIP-8, SUPER-CHIP, XO-CHIP | `.ch8` | 94 |

No external BIOS files are needed. Supply your own cartridges for the four new systems.

### New systems in this branch

- **Super Game Boy** uses mGBA for palette commands and borders. Give a copy of a compatible cartridge the `.sgb` extension to use this mode. Normal `.gb` and `.gbc` imports keep their existing core and saves. Extra SNES audio and multiplayer are unavailable.
- **Virtual Boy** displays a single red-on-black view. Use arrows or WASD for the left pad, IJKL for the right pad, Z/X for B/A and Q/E for L/R. A standard gamepad uses its right stick for the second pad. Touch screens show two independent pads.
- **Pokémon mini** runs at 72 Hz with the core's FreeBIOS. Use Z/X for B/A, C for the C button, Q for Shake and Tab for Power. Enter also presses A. The gamepad shoulders handle Shake and C. Retro stores the 8 KiB EEPROM with the caller's other saves.
- **SuperGrafx** uses its own emulator with both video controllers and expanded RAM. Use Z/X for II/I. Keep `.pce` for ordinary PC Engine cartridges. The same bytes imported as `.sgx` receive separate saves.

Each mode has an original diagnostic cartridge in the tests. Compatibility with full games on these systems is still unverified.

## Play

You need Node.js 22.5 or newer, and git.

```sh
npm install
npm run get-games     # optional catalog download, about 17 MB
npm start             # in this terminal
npm run web           # in the browser, at http://127.0.0.1:3777, with sound
npm run telnet        # for callers, at telnet 127.0.0.1 2424
```

The checkout includes Squirrel Domino. For your own games, put them in `games/`, zipped or not, or name a folder: `npm start -- /path/to/games`. In the browser, press O or drop them on the page. They stay in that browser.

| Option | Effect |
| --- | --- |
| `--blocks half`, `quadrant` or `sextant` | How finely to draw. `quadrant` is the default. `sextant` is sharpest, but needs a font with Unicode 13 block characters |
| `--ansi` | For classic BBS terminals: 16 colors and CP437 blocks. Telnet callers with one get this by themselves |
| `--detect` | Check terminal capabilities before starting, including key releases and shelf pointer support |
| `--no-preview` | Disable automatic previews for the terminal or Telnet host |
| `--audio` | Request local speakers on an interactive terminal. The default terminal session is silent |
| `--saves <dir>` | Where saves go |
| `--port`, `--host` | Where `--telnet` or `--web` listens. Telnet is not encrypted |

## Keys

| Key | Action |
| --- | --- |
| Arrows or W A S D | Direction pad |
| Z, X, C, then B, Q, E | The buttons, from left to right. **F1** in a game shows that console's own names |
| Space, J, K, L | The same as X, Z, X and C |
| Enter, Tab | Start, Select |
| Esc | Menu: saves, speed, view, colors, back to the games |
| F2, F3 | Save, load |
| R, F, V | Rewind, fast forward, a closer view |
| F1, Ctrl+X | All keys, leave |

CHIP-8 has a sixteen-key pad, on 1-4, Q-R, A-F and Z-V. Its games take those keys before any shortcut, so use the menu for speed and view.

### Library

Press **F** to mark a favorite. Use **1** for favorites, **2** for recent games and **0** for the full library. **Tab** or Left/Right changes systems. **/** searches the current list by title, author or system. **Esc** clears the search. **P** toggles previews and **F1** shows the controls. Use Up/Down or Page Up/Page Down to scroll help in short windows.

Click or tap a tab to filter the library, a game to select it, and its left marker to toggle a favorite. Click the selected title or the preview to play. The mouse wheel moves through the list. On phones, the Search field opens the soft keyboard. A reduced-motion preference starts the shelf with previews off. Small windows that only show the list skip preview emulation.

### Browser controllers

Use the first connected standard gamepad on a page where the browser exposes it. Press and release a button to let the browser recognize the pad. A click, tap or key press may be needed to enable browser audio.

| Control | Library | In game |
| --- | --- | --- |
| D-pad or left stick | Move through titles and systems | Move |
| South button | Play or resume | B on a two-button pad |
| East button | Back | A on a two-button pad |
| West / north | Favorite / help | Additional face buttons where available |
| Shoulders | Previous / next system | L / R where available |
| Left / right trigger | Page up / down | Rewind / menu. CHIP-8 reserves its keypad |
| Start / Select | Play / help | Start / Select |

In the pause menu, use south to choose and east to back out. Release held controls when changing screens. The keyboard and touch controls stay available when a controller disconnects.

**Saves.** Leaving a game keeps your place, and so does a dropped line. There are four slots a game besides, and the cartridge's own battery saves work.

**Holding keys.** The browser and terminals with the [kitty keyboard protocol](https://sw.kovidgoyal.net/kitty/keyboard-protocol/) say when you let go of a key. Others don't, so there a press is a tap. For games that need you to keep moving, set Direction keys to "stay down" in the menu. Puzzle and role-playing games suit plain terminals best.

CHIP-8 suits an 80x25 terminal better than anything else here. Most of its games are 64x32, which fits with every pixel square and sharp.

## How much you can see

| Window | Game Boy (160x144) | NES, Super NES, Genesis (about 256x224) |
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
| Danm8ku (CHIP-8), 80x25 | 17 |
| Miniplanets Remix (Genesis), 80x25 | 49 |
| Attack on Voxelburg (Game Boy Advance), 80x25 | 68 |

When a terminal falls behind it gets fewer pictures, while the game keeps its speed. One caller takes about 5% of a processor core, or 20% for a Genesis or Game Boy Advance game.

## Use it from another TAF app

```js
import { createRetro, folderStorage, loadCore, play, scan } from 'taf-retro'

const retro = createRetro({ games: scan('/path/to/games'), core: loadCore, storage: () => folderStorage(`saves/${callerId}`) })
await play(transport, retro)       // you own the transport
await ui.push(retro, { colors })   // or from inside an app
```

With `ui.push`, grant the available services individually. `keyboard` supplies releases, `link` controls pacing, `sound` accepts emulator samples, and `blocks` chooses text detail. Use `colors: 16` for classic rendering or `previews: false` to disable shelf emulation. An explicit `sound` service takes precedence over a streaming TAF `audio` grant.

A bulletin board can also run `src/door.js` as a child process that serves all its callers. Its messages are listed at the top of the file. NIGHTLINE's Retro Arcade door works this way. It offers only the free games in `games/catalog.json`, plus a folder you name in `RETRO_GAMES`.

## Add a system

Each emulator is a [libretro](https://www.libretro.com) core compiled together with `cores/host.c`, a front end of about 130 lines. Add the core to `scripts/build-cores.sh`, then describe the system in `src/systems.js`. Cores that need a graphics card or a BIOS file won't work this way.

## Tested

Run `npm test` for the automated suite, `node scripts/check-callers.js` for a short 200-session exercise, and `npm run page` to build the static browser version in `page/`. Serve that directory over HTTP.

The original system checks are described below. The catalog test only exercises files installed in this checkout.

Each original system starts a cartridge, draws it, hears a button and keeps its sound in time, in an automated test. All 118 free games start and show a picture. The dmg-acid2 and cgb-acid2 accuracy pictures come out right on every pixel. Saves, rewind, a dropped line, a slow line, 16 colors, tiny windows, Telnet, and Chrome at desktop and phone sizes were checked by automated play.

**Tried only with a tiny test cartridge, not a whole game:** Super NES, Master System, Game Gear, PC Engine, Atari 2600 and 7800, Neo Geo Pocket and WonderSwan.

Not tested: commercial games, Windows Terminal, SyncTERM, SSH, Safari and real phones.

Known limits:

- One player. Audio is available in the browser, through a board that grants streaming sound, or with explicit local terminal playback. Standalone Telnet is silent.
- No CD games, and no Super NES games with extra chips such as Super FX, SA-1 or DSP.
- WonderSwan games that are held sideways are not turned.
- Atari 2600 paddles and keypads, and light guns, are not supported.

## License

GPL-2.0-or-later for what is written here. `src/pixels.js`, `src/keyboard.js` and `src/host.js` come from [TAF-DOOM](https://github.com/lowtolerance/TAF-DOOM). Each file in `cores` is a separate program with a license of its own:

| Core | System | License |
| --- | --- | --- |
| [Gambatte](https://github.com/libretro/gambatte-libretro) | Game Boy | GPL-2.0 |
| [mGBA](https://github.com/libretro/mgba) | Game Boy Advance, Super Game Boy | MPL-2.0 |
| [FCEUmm](https://github.com/libretro/libretro-fceumm) | NES | GPL-2.0-or-later |
| [LakeSnes](https://github.com/angelo-wf/LakeSnes) | Super NES | MIT |
| [SMS Plus GX](https://github.com/libretro/smsplus-gx) | Master System, Game Gear | GPL-2.0-or-later |
| [clownmdemu](https://github.com/Clownacy/clownmdemu-libretro) | Genesis | AGPL-3.0 |
| [Beetle PCE Fast](https://github.com/libretro/beetle-pce-fast-libretro) | PC Engine | GPL-2.0 |
| [Beetle SuperGrafx](https://github.com/libretro/beetle-supergrafx-libretro/tree/9c11dcd213a79d57d2c86313971631af801f2cdc) | SuperGrafx | GPL-2.0 |
| [Beetle VB](https://github.com/libretro/beetle-vb-libretro/tree/3d8052cfee21bf3987545edc684c37f150155d4f) | Virtual Boy | GPL-2.0 |
| [PokeMini](https://github.com/libretro/PokeMini/tree/132111b76343559860532a1ccc094f93f1ed5650) | Pokémon mini | [GPL-3.0-or-later](cores/pokemini/LICENSE) |
| [Stella 2014](https://github.com/libretro/stella2014-libretro) | Atari 2600 | GPL-2.0 |
| [ProSystem](https://github.com/libretro/prosystem-libretro) | Atari 7800 | GPL-2.0-or-later |
| [Beetle NeoPop](https://github.com/libretro/beetle-ngp-libretro) | Neo Geo Pocket | GPL-2.0 |
| [Beetle Cygne](https://github.com/libretro/beetle-wswan-libretro) | WonderSwan | GPL-2.0-or-later |
| `cores/chip8` | CHIP-8 | written here |

`scripts/build-cores.sh` pins each core to its source revision. The script adapts SMS Plus GX to recognize Game Gear file names and PokeMini to use FreeBIOS and in-memory save RAM. To rebuild the three new WebAssembly cores on Linux, set `WASI_SDK` to the WASI SDK 24 directory and run `sh scripts/build-cores.sh pokemini vb supergrafx`. The Genesis core's license asks that people who play it over a network can get its source, so the key list (F1) links to this project.

`games/catalog.json` gives each game's author, license and source. The CHIP-8 games are from the [Chip8 Community Archive](https://github.com/JohnEarnest/chip8Archive). The accuracy pictures in `test/data` are by Matt Currie (MIT).

## Optional local terminal graphics (TAF 1.6 development)

Use npm start -- --graphics auto for direct xterm-kitty sessions. Explicit --graphics kitty or --graphics sixel --cell 8x16 asserts terminal support. Substitute your actual font cell dimensions. Sixel uses the measured cell size and a bounded palette. Kitty scales to fit. Both use raw whole frames without text-mode blending, brightness or overscan adjustments. Expect more bandwidth. Menus, zoom, notices and --ansi use text.

Hosts calling play can pass graphics: 'auto' with trusted transport caps kittyGraphics or sixel (booleans), plus cellWidth and cellHeight in pixels for Sixel. Automatic detection is opt-in. Standalone Telnet stays in cells. The standalone browser has its own local pixel switch. A BBS can explicitly request raw RGB565 frames and retain responsibility for terminal negotiation.

### TAF 1.6 client controls

Local and Telnet sessions support `--bytes-per-second 64000` for a per-caller
soft output budget and `--diagnostics` for an opt-in end-of-session report.
See [client adoption](W10.9.md) for host options and the IPC boundary.
