#!/bin/sh
# Builds the GameCube emulator Dolphin, without a window, with a tap on its drawing commands.
# Needs git, CMake, Ninja, a C++23 compiler, and development files for EGL, OpenGL, udev, libusb, curl and bzip2. About half an hour on two cores.
set -e
here=$(cd "$(dirname "$0")" && pwd); root=$(cd "$here/../.." && pwd); work="$root/build/gamecube-scene"; core="$work/dolphin"; jobs=$(nproc 2>/dev/null || echo 2)
mkdir -p "$work"
[ -d "$core/.git" ] || { git init -q "$core"; git -C "$core" remote add origin https://github.com/dolphin-emu/dolphin.git; }
git -C "$core" fetch -q --depth 1 origin c0e9ed325a686c258f027355a357ca069d0a6229
git -C "$core" checkout -qf FETCH_HEAD
# Parts this build never uses are left out. bzip2 comes from the system.
for part in $(git -C "$core" config -f .gitmodules --get-regexp 'submodule\..*\.path' | cut -d' ' -f2 | grep -v -E 'FFmpeg-bin|gtest|/wil$|libadrenotools|mGBA|Qt|bzip2'); do git -C "$core" submodule update -q --init --recursive --depth 1 "$part"; done
git -C "$core" apply "$here/dolphin.patch"
cp "$here/rbi_tap.h" "$here/rbi_tap.cpp" "$core/Source/Core/VideoCommon/"
off=; for o in ENABLE_QT ENABLE_TESTS ENABLE_VULKAN ENABLE_LLVM ENABLE_CUBEB ENABLE_ALSA ENABLE_PULSEAUDIO ENABLE_AUTOUPDATE ENABLE_ANALYTICS ENABLE_X11 ENABLE_BLUEZ ENABLE_EVDEV ENCODE_FRAMEDUMPS USE_UPNP USE_DISCORD_PRESENCE USE_MGBA USE_RETRO_ACHIEVEMENTS; do off="$off -D$o=OFF"; done
cmake -S "$core" -B "$core/build" -G Ninja -DCMAKE_BUILD_TYPE=Release -DENABLE_NOGUI=ON -DENABLE_HEADLESS=ON -DENABLE_EGL=ON $off > "$work/build.log"
ninja -C "$core/build" -j"$jobs" dolphin-nogui >> "$work/build.log"
echo "Built $core/build/Binaries/dolphin-emu-nogui"
