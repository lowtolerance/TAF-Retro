#!/bin/sh
# Builds the Dreamcast emulator Flycast with a tap on its drawing lists, and the programs that use it.
# Needs git, CMake, Ninja, a C++20 compiler, and development files for curl, EGL and OpenGL. About ten minutes on two cores.
set -e
here=$(cd "$(dirname "$0")" && pwd); root=$(cd "$here/../.." && pwd); work="$root/build/dreamcast-scene"; core="$work/flycast"; jobs=$(nproc 2>/dev/null || echo 2)
mkdir -p "$work"
[ -d "$core/.git" ] || { git init -q "$core"; git -C "$core" remote add origin https://github.com/flyinghead/flycast.git; }
git -C "$core" fetch -q --depth 1 origin fca27f0acddac84e997ecf4bfb2e6e12a8df8ecc
git -C "$core" checkout -qf FETCH_HEAD
# Only the parts a libretro build uses. Some are pinned to old commits that a shallow fetch cannot reach, so those are fetched whole.
for part in asio basis_universal libchdr libjuice luabridge rcheevos tinygettext websocketpp xbyak; do
  git -C "$core" submodule update -q --init --recursive --depth 1 "core/deps/$part" 2>/dev/null || git -C "$core" submodule update -q --init --recursive "core/deps/$part"
done
git -C "$core" apply "$here/flycast.patch"
cp "$here/rbi_tap.h" "$core/core/hw/pvr/"
cmake -S "$core" -B "$core/build" -G Ninja -DLIBRETRO=ON -DUSE_VULKAN=OFF -DUSE_OPENMP=OFF -DCMAKE_BUILD_TYPE=Release > "$work/build.log"
ninja -C "$core/build" -j"$jobs" >> "$work/build.log"
cp "$core/build/flycast_libretro.so" "$work/"
cxx=${CXX:-c++}
$cxx -std=c++20 -O2 -I"$core/core/deps/libretro-common/include" "$here/tap.cpp" -o "$work/tap" -ldl -lEGL -lGL
$cxx -std=c++20 -O2 "$here/recover.cpp" -o "$work/recover"
$cxx -std=c++20 -O2 "$here/recover.test.cpp" -o "$work/recover.test"
"$work/recover.test"
echo "Built $work/tap"
