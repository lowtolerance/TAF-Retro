#!/bin/sh
# Build a desktop LakeSnes with a tap on its picture and sound chips. Needs git and gcc or clang.
set -e
here=$(cd "$(dirname "$0")" && pwd); mkdir -p "$here/../../build/general-stream"; work=$(cd "$here/../../build/general-stream" && pwd); core="$work/lakesnes"
[ -d "$core/.git" ] || { git init -q "$core"; git -C "$core" remote add origin https://github.com/angelo-wf/LakeSnes; }
git -C "$core" fetch -q --depth 1 origin 9db90b86e46a377609305e298dd92d71cd1d4c8a
git -C "$core" checkout -qf FETCH_HEAD && git -C "$core" apply "$here/lakesnes-tap.patch"
${CC:-cc} -O2 -w -I"$here" -I"$core/snes" "$core"/snes/*.c "$here/snes-tap.c" "$here/superfx.c" -lm -o "$work/snestap"
echo "Built $work/snestap"
