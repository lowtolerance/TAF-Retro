#!/bin/sh
# Build the PlayStation emulator PCSX ReARMed with a tap on its drawing, 3D and sound hardware. Needs git, make and a C compiler, on a 64-bit ARM machine.
set -e
here=$(cd "$(dirname "$0")" && pwd); root=$(cd "$here/../.." && pwd); work="$root/build/psx-stream"; core="$work/core"
mkdir -p "$work"
[ -d "$core/.git" ] || { git init -q "$core"; git -C "$core" remote add origin https://github.com/libretro/pcsx_rearmed; }
git -C "$core" fetch -q --depth 1 origin e18c57469424764a191275868fa292da5899cb42
git -C "$core" checkout -qf FETCH_HEAD
git -C "$core" submodule update -q --init --depth 1
git -C "$core" apply "$here/pcsx-tap.patch"
# The library itself cannot be linked without the tap, so its last step fails. Only the compiled parts are needed.
CPATH="$here" make -C "$core" -f Makefile.libretro -k -j"$(nproc 2>/dev/null || echo 2)" platform=unix DYNAREC=0 BUILTIN_GPU=neon > "$work/build.log" 2>&1 || true
! grep "error:" "$work/build.log" | grep -v collect2 || exit 1
cd "$core"
${CC:-cc} -O2 -w -Ideps/libretro-common/include -I. -Iinclude -Ifrontend -Ilibpcsxcore -I"$here" -c "$here/psx-tap.c" -o "$work/psx-tap.o"
${CC:-cc} -Wl,--gc-sections $(find obj -name '*.o') "$work/psx-tap.o" -o "$work/psxtap" -lm -lz -lpthread -ldl -lrt
echo "Built $work/psxtap"
