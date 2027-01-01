#!/bin/sh
# SPDX-License-Identifier: GPL-2.0-or-later
# Build vAmiga's core with the tap. Needs git, cmake, python3 and a C++20 compiler.
set -e
here=$(cd "$(dirname "$0")" && pwd); root=$(cd "$here/../.." && pwd); work="$root/build/amiga-stream"; mkdir -p "$work"
[ -d "$work/vAmiga/.git" ] || { git init -q "$work/vAmiga"; git -C "$work/vAmiga" remote add origin https://github.com/dirkwhoffmann/vAmiga; git -C "$work/vAmiga" config core.sparseCheckout true; echo Core/ > "$work/vAmiga/.git/info/sparse-checkout"; }
git -C "$work/vAmiga" fetch -q --depth 1 --filter=blob:none origin ed25c800e3a30627004692690714d3c6ea6fde30
git -C "$work/vAmiga" checkout -qf FETCH_HEAD
cp "$here/tap.h" "$work/vAmiga/Core/"; python3 "$here/hook.py" "$work/vAmiga/Core"
cmake -S "$work/vAmiga/Core" -B "$work/core" -DCMAKE_BUILD_TYPE=Release > "$work/build.log"
cmake --build "$work/core" -j"$(nproc)" --target VACore >> "$work/build.log" 2>&1
dirs=$(find "$work/vAmiga/Core" -type d | grep -v 'Tests\|/docs' | sed 's/^/-I/')
${CXX:-c++} -std=c++20 -O2 -w -fconcepts -fno-access-control $dirs "$here/tap.cpp" -Wl,--start-group $(find "$work/core" -name '*.a') -Wl,--end-group -lz -lpthread -o "$work/tap"
echo "Built $work/tap"
