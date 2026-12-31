#!/bin/sh
# Build a desktop ClownMDEmu with a tap on its picture and sound chips. Needs git and gcc or clang.
set -e
here=$(cd "$(dirname "$0")" && pwd); mkdir -p "$here/../../build/general-stream"; work=$(cd "$here/../../build/general-stream" && pwd); core="$work/clownmdemu"
[ -d "$core/.git" ] || git clone -q https://github.com/Clownacy/clownmdemu-libretro "$core"
git -C "$core" checkout -q a4e557c73258e890fd94542d88c6249d8d98ed75
git -C "$core" submodule update -q --init --recursive --depth 1
git -C "$core/common/core" checkout -q . && git -C "$core/common/core" apply "$here/clownmdemu-tap.patch"
${CC:-cc} -std=gnu11 -O2 -w -D__LIBRETRO__ -DCC_RESAMPLER -I"$here" -I"$core/libretro-common/include" -I"$core" -I"$core/common/core/source" "$core/unity.c" "$here/md-tap.c" -lm -o "$work/mdtap"
echo "Built $work/mdtap"
