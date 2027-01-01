#!/bin/sh
# Records a game: record.sh game out.log pictures [every] [keys.txt]. With "every", each so many pictures is drawn by Dolphin too.
# keys.txt holds "picture buttons x y cx cy" lines, each lasting until the next. Sticks run from 0 to 255 and rest at 128.
here=$(cd "$(dirname "$0")" && pwd); home=$(mktemp -d); trap 'rm -rf "$home"' EXIT
draw=Null; [ "${4:-0}" = 0 ] || draw=OGL; [ -z "$5" ] || export RBI_KEYS="$5"
RBI_TAP="$2" RBI_END="$3" RBI_EVERY="${4:-0}" EGL_PLATFORM=surfaceless "${GAMECUBE_TAP:-$here/../../build/gamecube-scene/dolphin/build/Binaries/dolphin-emu-nogui}" -u "$home" -p headless -v $draw -C Dolphin.Core.CPUThread=False -C Dolphin.Core.EmulationSpeed=0 -C "Dolphin.DSP.Backend=No Audio Output" -C Dolphin.Interface.UsePanicHandlers=False -C Graphics.Hacks.EFBAccessEnable=True -e "$1" > /dev/null 2>&1
