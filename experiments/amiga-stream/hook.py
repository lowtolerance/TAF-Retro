#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-2.0-or-later
# Put the tap's calls into a copy of vAmiga's Core folder: hook.py Core
import re, sys
root = sys.argv[1]
def ed(f, *ps):
    p = f'{root}/{f}'; s = open(p).read()
    if 'tap.h' in s: return
    for a, b in ps:
        assert s.count(a) == 1, (f, a, s.count(a)); s = s.replace(a, b)
    s = s.replace('#include "vaconfig.h"', '#include "vaconfig.h"\n#include "tap.h"', 1); open(p, 'w').write(s)
ed('Components/Agnus/Blitter/Blitter.cpp', ('    auto level = config.accuracy;\n\n    if (bltconLINE()) {', '    auto level = config.accuracy;\n    tap_blit(*this);\n\n    if (bltconLINE()) {'))
ed('Components/Denise/Denise.cpp',
   ('        // Translate bitplane data to color register indices\n        translate();\n', '        // Translate bitplane data to color register indices\n        tap_control(*this);\n        translate();\n'),
   ('        // Draw sprites\n        drawSprites();\n', '        // Draw sprites\n        drawSprites();\n        tap_line(*this, vpos);\n'),
   ('            ssrb[sprite1] = loadSSR(sprdatb[sprite1], sprdatbExt[sprite1]);\n', '            ssrb[sprite1] = loadSSR(sprdatb[sprite1], sprdatbExt[sprite1]);\n            tap_sprite(sprite1, hpos, attached, sprdata[sprite1], sprdatb[sprite1]);\n'),
   ('            ssrb[sprite2] = loadSSR(sprdatb[sprite2], sprdatbExt[sprite2]);\n', '            ssrb[sprite2] = loadSSR(sprdatb[sprite2], sprdatbExt[sprite2]);\n            tap_sprite(sprite2, hpos, attached, sprdata[sprite2], sprdatb[sprite2]);\n'),
   ('Denise::drawOdd(Pixel offset)\n{', 'Denise::drawOdd(Pixel offset)\n{\n    tap_draw(0, agnus.pos.pixel() + offset + 4);'),
   ('Denise::drawEven(Pixel offset)\n{    \n', 'Denise::drawEven(Pixel offset)\n{\n    tap_draw(1, agnus.pos.pixel() + offset + 4);\n'),
   ('Denise::drawBoth(Pixel offset)\n{', 'Denise::drawBoth(Pixel offset)\n{\n    tap_draw(2, agnus.pos.pixel() + offset + 4);'))
ed('Components/Agnus/AgnusDma.cpp', ('            bpldatNext[bitplane] = mem.peek16<Accessor::AGNUS>(bplpt[bitplane]);\n            bpldatNextValid[bitplane] = 0;', '            bpldatNext[bitplane] = mem.peek16<Accessor::AGNUS>(bplpt[bitplane]);\n            tap_fetch(bitplane, bplpt[bitplane] & ptrMask, (u16)bpldatNext[bitplane]);\n            bpldatNextValid[bitplane] = 0;'))
ed('Components/Agnus/Agnus.cpp', ('Agnus::eofHandler()\n{\n', 'Agnus::eofHandler()\n{\n    tap_frame(amiga);\n'))
ed('Components/Agnus/AgnusRegs.cpp',
   ('    audlc[x] = REPLACE_HI_WORD(audlc[x], value);\n', '    audlc[x] = REPLACE_HI_WORD(audlc[x], value);\n    tap_sound(amiga, x * 8 + 0, value);\n'),
   ('    audlc[x] = REPLACE_LO_WORD(audlc[x], value & 0xFFFE);\n', '    audlc[x] = REPLACE_LO_WORD(audlc[x], value & 0xFFFE);\n    tap_sound(amiga, x * 8 + 1, value);\n'),
   ('    paula.pokeDMACON(value);\n', '    paula.pokeDMACON(value);\n    tap_sound(amiga, 32, value);\n'))
p = f'{root}/Components/Paula/Audio/StateMachineRegs.cpp'; s = open(p).read()
if 'tap.h' not in s:
    for i, n in enumerate(('LEN', 'PER', 'VOL', 'DAT')): s, k = re.subn(r'(::pokeAUDx' + n + r'\(u16 value\)\n\{\n)', r'\1    tap_sound(amiga, nr * 8 + ' + str(i + 2) + ', value);\n', s); assert k == 1
    open(p, 'w').write(s.replace('#include "vaconfig.h"', '#include "vaconfig.h"\n#include "tap.h"', 1))
p = f'{root}/CMakeLists.txt'; s = open(p).read().replace('-Wall -Werror', '-w'); open(p, 'w').write(s)
