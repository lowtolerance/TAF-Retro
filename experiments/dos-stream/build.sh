#!/bin/sh
# Build DOSBox with a tap on its picture and sound hardware. Needs git, make, a C and a C++ compiler, SDL 1.2, SDL_net 1.2 and ALSA headers.
set -e
here=$(cd "$(dirname "$0")" && pwd); root=$(cd "$here/../.." && pwd); work="$root/build/dos-stream"; core="$work/dosbox"
mkdir -p "$work"
[ -d "$core/.git" ] || { git init -q "$core"; git -C "$core" remote add origin https://github.com/libretro/dosbox-svn; }
git -C "$core" fetch -q --depth 1 origin cde336e86fb71a036a560912f6fa19aa6aa3ac41
git -C "$core" checkout -qf FETCH_HEAD
git -C "$core" submodule update -q --init --depth 1 libretro/deps/common libretro/deps/embedded_sdl
git -C "$core" apply "$here/dosbox-tap.patch"
mkdir -p "$work/tap"; cp "$here"/dos-tap.* "$work/tap/"
CPATH="$work/tap" make -s -C "$core/libretro" -j"$(nproc 2>/dev/null || echo 2)" platform=unix DOSTAP="$work/tap" > "$work/build.log" 2>&1 || { tail -20 "$work/build.log"; exit 1; }
${CC:-cc} -O2 -w -I"$core/libretro/deps/common/include" "$here/dos-run.c" -o "$work/dos-run" -ldl
echo "Built $work/dos-run"
