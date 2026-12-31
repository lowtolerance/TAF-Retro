#!/bin/sh
# Build a desktop mGBA with a tap on its picture and sound hardware. Needs git and a C compiler.
set -e
here=$(cd "$(dirname "$0")" && pwd); root=$(cd "$here/../.." && pwd); work="$root/build/general-stream"; core="$work/mgba"
mkdir -p "$work/obj-gba"
fetch() { [ -d "$1/.git" ] || { git init -q "$1"; git -C "$1" remote add origin "$2"; }; git -C "$1" fetch -q --depth 1 origin "$3"; git -C "$1" checkout -qf FETCH_HEAD; }
fetch "$core" https://github.com/libretro/mgba 0756cfb071bf1031b60777cfa02efa360a015c32
fetch "$work/libretro-common" https://github.com/libretro/libretro-common 0dba3604873f41c37cd166dfb700a335743cc343
git -C "$core" apply "$here/mgba-tap.patch"
# The list of files is the one TAF-Retro's own core build uses.
M="$core/src"
named() { for f in $3; do echo "$1/$2/$f.c"; done; }
sed -n '/wanted mgba/,/^fi/p' "$root/scripts/build-cores.sh" | grep -o '$(named "$M" [^)]*)' | sed 's/^$(//; s/)$//' > "$work/gba-files"
files="$(. "$work/gba-files") $M/third-party/inih/ini.c $(ls "$M"/platform/libretro/*.c) $here/gba-tap.c $root/cores/mgba/version.c"
flags="-O2 -w -fno-strict-aliasing -fwrapv -D__LIBRETRO__ -I$here -I$work/libretro-common/include -I$core/include -I$M -I$M/platform/libretro -DM_CORE_GBA -DM_CORE_GB -DMINIMAL_CORE=2 -DDISABLE_THREADING -DHAVE_LOCALE -DHAVE_STRDUP -DHAVE_STRNDUP -DHAVE_LOCALTIME_R -DM_PI=3.14159265358979323846 -DCOLOR_16_BIT -DCOLOR_5_6_5 -D_GNU_SOURCE"
rm -f "$work"/obj-gba/*.o
for f in $files; do echo "${CC:-cc} $flags -c $f -o $work/obj-gba/$(echo "$f" | tr / _).o"; done | xargs -P "$(nproc 2>/dev/null || echo 2)" -I{} sh -c '{}'
${CC:-cc} "$work"/obj-gba/*.o -lm -o "$work/gbatap"
echo "Built $work/gbatap"
