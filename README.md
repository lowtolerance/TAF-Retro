# taf-retro

Games for fourteen old consoles in a terminal, as a [TAF](https://github.com/lowtolerance/TAF) application. Colored text characters work by default. The [experimental RBI door](#render-by-instruction-over-a-door) can also send full-resolution gameplay to Relay. Pick a game from the shelf and it starts running beside the list.

| System | Files | Free games included |
| --- | --- | --- |
| Game Boy, Game Boy Color | `.gb` `.gbc` | 9 |
| Game Boy Advance | `.gba` | 9 |
| NES | `.nes` | 4 |
| Super NES | `.sfc` `.smc` | |
| Master System, SG-1000, Game Gear | `.sms` `.sg` `.gg` | |
| Genesis | `.gen` `.md` `.bin` | 2 |
| PC Engine (HuCard) | `.pce` | |
| Atari 2600, 7800 | `.a26` `.bin`, `.a78` | |
| Neo Geo Pocket, WonderSwan | `.ngp` `.ngc`, `.ws` `.wsc` | |
| CHIP-8, SUPER-CHIP, XO-CHIP | `.ch8` | 94 |

No BIOS files are needed.

## Play

You need Node.js 22.5 or newer, and git.

```sh
npm install
npm run get-games     # fetches 118 free games, about 17 MB
npm start             # in this terminal
npm run web           # in the browser, at http://127.0.0.1:3777, with sound
npm run telnet        # for callers, at telnet 127.0.0.1 2424
```

For your own games, put them in `games/`, zipped or not, or name a folder: `npm start -- /path/to/games`. In the browser, press O or drop them on the page. They stay in that browser.

| Option | Effect |
| --- | --- |
| `--blocks half`, `quadrant` or `sextant` | How finely to draw. `quadrant` is the default. `sextant` is sharpest, but needs a font with Unicode 13 block characters |
| `--ansi` | For classic BBS terminals: 16 colors and CP437 blocks. Telnet callers with one get this by themselves |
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

On the shelf, F marks a favorite, `/` searches and Tab changes the system.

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

With `ui.push`, grant what you have: `keyboard` (key releases), `link` (pacing), `sound`, `blocks`, `colors: 16`.

A bulletin board can also run `src/door.js` as a child process that serves all its callers. Its messages are listed at the top of the file. NIGHTLINE's Retro Arcade door works this way. It offers only the free games in `games/catalog.json`, plus a folder you name in `RETRO_GAMES`.

## Render by Instruction over a door

The server runs the same WebAssembly core, input loop and save system for both display modes. With a negotiated RBI1 grant, [Relay](https://github.com/lowtolerance/Relay/tree/experimental/rbi) paints a persistent surface from copies, solid fills and changed spans. The encoder samples the most recent complete RGB565 picture after the usual crop. It preserves the native colors without the ANSI renderer's frame blending. A normal NES picture covers 256 × 224 pixels.

This path works with the stock cores. It does not require the desktop hardware taps in `experiments/general-stream`. The bandwidth of those offline console translators is not a measurement of this path. Sound uses the door's existing optional `stream` channel by default. When both RBI1 and audio have been granted, the host can set `rbiAudio: true` on `open` to send live audio inside the RBI frames. The optional `opusscript@0.1.1` encoder mixes stereo down to mono at 48 kHz, targets 24 kbit/s and sends whole 20 ms packets. It retains at most 120 ms of pending PCM. Each scene starts a new codec history. A missing codec or cell fallback uses the legacy channel only if the host also granted `sound: true`. Relay's own playback permission and mute control still apply.

Use Node 24 or later and install the optional pinned [RBI package](https://github.com/lowtolerance/RBI). Run `node --test test/rbi.test.js test/door.test.js` for the door tests. If the package is omitted the RBI tests skip, and the terminal keeps its ordinary cell renderer.

### Board integration

1. Negotiate [RBI1](https://github.com/lowtolerance/RBI/blob/main/PROTOCOL.md) independently for each caller. Add `rbi: true` to the door's `open` message only when the terminal advertises RBI1 and the caller has permission to use graphics. To open a specific available game, pass its catalog ID as `gameId`. For example, `b7b869f44ef6bfea` selects the included Squirrel Domino. Missing or unknown IDs show the shelf.
2. For each `{ t: 'rbi', id, kind, session, sequence, data }` from the child, forward the ASCII `data` unchanged and in order. It may contain multiple APC chunks. The kinds are `setup`, `frame` and `end`. Send `{ t: 'shown', id }` after each **frame** is accepted for writing. Respect socket backpressure and keep the existing probe/heard exchange. Never discard a packet after encoding.
3. Extract complete ready/reset APCs from terminal input before decoding keys. Return them as `{ t: 'rbi', id, data }`. An unanswered setup falls back to cells after 2.5 seconds. A reset starts a fresh dictionary and redraw. Three closely spaced failures disable RBI for the call.
4. Forward resize and close events as usual. Withdraw the display grant with `{ t: 'rbiOff', id }`. The shelf, menus, help, notices and non-default brightness use cells. Ending or pausing a scene retires its renderer and keeps game state server-side.

For diagnostics only, `rbiState: true` adds a 12-byte snapshot to each RBI frame. It is disabled by default. This records the core input associated with the sampled picture, including held buttons. It contains no save data.

| Byte offset | Little-endian field |
| --- | --- |
| 0 | uint32 core frame counter |
| 4 | uint16 first controller mask from `PAD` |
| 6 | uint16 schema version, currently 1 |
| 8 | uint32 CRC32 of the cropped source in BGRA byte order with alpha 255 |

## Add a system

Each emulator is a [libretro](https://www.libretro.com) core compiled together with `cores/host.c`, a front end of about 130 lines. Add the core to `scripts/build-cores.sh`, then describe the system in `src/systems.js`. Cores that need a graphics card or a BIOS file won't work this way.

## Tested

Every system starts a cartridge, draws it, hears a button and keeps its sound in time, in an automated test. All 118 free games start and show a picture. The dmg-acid2 and cgb-acid2 accuracy pictures come out right on every pixel. Saves, rewind, a dropped line, a slow line, 16 colors, tiny windows, Telnet, and Chrome at desktop and phone sizes were checked by automated play.

**Tried only with a tiny test cartridge, not a whole game:** Super NES, Master System, Game Gear, PC Engine, Atari 2600 and 7800, Neo Geo Pocket and WonderSwan.

Not tested: commercial games, Windows Terminal, SyncTERM, SSH, Safari and real phones.

Known limits:

- One player, and sound only in the browser.
- No CD games, and no Super NES games with extra chips such as Super FX, SA-1 or DSP.
- WonderSwan games that are held sideways are not turned.
- Atari 2600 paddles and keypads, and light guns, are not supported.

## License

GPL-2.0-or-later for what is written here. `src/pixels.js`, `src/keyboard.js` and `src/host.js` come from [TAF-DOOM](https://github.com/lowtolerance/TAF-DOOM). Each file in `cores` is a separate program with a license of its own:

| Core | System | License |
| --- | --- | --- |
| [Gambatte](https://github.com/libretro/gambatte-libretro) | Game Boy | GPL-2.0 |
| [mGBA](https://github.com/libretro/mgba) | Game Boy Advance | MPL-2.0 |
| [FCEUmm](https://github.com/libretro/libretro-fceumm) | NES | GPL-2.0-or-later |
| [LakeSnes](https://github.com/angelo-wf/LakeSnes) | Super NES | MIT |
| [SMS Plus GX](https://github.com/libretro/smsplus-gx) | Master System, Game Gear | GPL-2.0-or-later |
| [clownmdemu](https://github.com/Clownacy/clownmdemu-libretro) | Genesis | AGPL-3.0 |
| [Beetle PCE Fast](https://github.com/libretro/beetle-pce-fast-libretro) | PC Engine | GPL-2.0 |
| [Stella 2014](https://github.com/libretro/stella2014-libretro) | Atari 2600 | GPL-2.0 |
| [ProSystem](https://github.com/libretro/prosystem-libretro) | Atari 7800 | GPL-2.0-or-later |
| [Beetle NeoPop](https://github.com/libretro/beetle-ngp-libretro) | Neo Geo Pocket | GPL-2.0 |
| [Beetle Cygne](https://github.com/libretro/beetle-wswan-libretro) | WonderSwan | GPL-2.0-or-later |
| `cores/chip8` | CHIP-8 | written here |

`scripts/build-cores.sh` has the exact revision of each and makes one change: SMS Plus GX goes by a Game Gear game's file name as well as its header. The Genesis core's license asks that people who play it over a network can get its source, so the key list (F1) links to this project.

`games/catalog.json` gives each game's author, license and source. The CHIP-8 games are from the [Chip8 Community Archive](https://github.com/JohnEarnest/chip8Archive). The accuracy pictures in `test/data` are by Matt Currie (MIT).
