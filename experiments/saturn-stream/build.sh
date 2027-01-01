#!/bin/sh
# Build the Saturn emulator Yabause with a tap on its picture chips and its divider. Needs git, make and a C and C++ compiler.
# With "demos", also build Jo Engine's free sample discs (64-bit Intel Linux, needs genisoimage).
set -e
here=$(cd "$(dirname "$0")" && pwd); root=$(cd "$here/../.." && pwd); work="$root/build/saturn-stream"; core="$work/core"; jobs=$(nproc 2>/dev/null || echo 2)
get() { mkdir -p "$1"; [ -d "$1/.git" ] || { git init -q "$1"; git -C "$1" remote add origin "$2"; }; git -C "$1" fetch -q --depth 1 origin "$3"; git -C "$1" checkout -qf FETCH_HEAD; }
get "$core" https://github.com/libretro/yabause 80f30ebb54f5799b5eab577cef4fffb94c9f5ece
git -C "$core" apply --whitespace=nowarn "$here/yabause-tap.patch"
src="$core/yabause/src"
# The library itself cannot be linked without the tap, so its last step fails. Only the compiled parts are needed.
CPATH="$here" make -C "$src/libretro" -k -j"$jobs" platform=unix HAVE_SSE=0 SATTAP=1 > "$work/build.log" 2>&1 || true
! grep "error:" "$work/build.log" | grep -v collect2 || exit 1
${CC:-cc} -O2 -w -DNO_CLI -D__LIBRETRO__ -DHAVE_STDINT_H=1 -DVERSION='"0.9.15"' -DHAVE_SYS_TIME_H -DHAVE_GETTIMEOFDAY -I"$src" -I"$src/libretro" -I"$src/libretro/libretro-common/include" -I"$here" -c "$here/sat-tap.c" -o "$work/sat-tap.o"
${CXX:-c++} $(find "$src" -name '*.c.o') "$work/sat-tap.o" -o "$work/sattap" -lm -lpthread
echo "Built $work/sattap"
[ "$1" = demos ] || exit 0
jo="$work/joengine"; get "$jo" https://github.com/johannes-fetz/joengine 3b3e89b97135cee3b14579a6dd17407c3a0360c0; chmod -R +x "$jo/Compiler/LINUX"
for d in "$jo"/Samples/*/; do [ -f "$d/makefile" ] || continue; name=$(basename "$d" | tr -cs 'A-Za-z0-9\n' '-' | sed 's,-$,,'); (cd "$d" && make all > /dev/null 2>&1) || true; [ -f "$d/game.cue" ] || { echo "No disc for $name"; continue; }; mkdir -p "$work/discs/$name"; for f in "$d"/game.* "$d"/*.wav; do [ -f "$f" ] && cp "$f" "$work/discs/$name/"; done; done
echo "Discs are in $work/discs"
