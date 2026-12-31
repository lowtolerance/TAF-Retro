#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-2.0-or-later
# Run Peter Lemon's Super FX programs and compare each with its reference picture. Needs numpy and Pillow.
#   git clone https://github.com/PeterLemon/SNES && python3 check-superfx.py SNES/CHIP/GSU
import glob, os, subprocess, sys, tempfile
import numpy as np
from PIL import Image
tap = os.path.join(os.path.dirname(os.path.abspath(__file__)), '../../build/general-stream/snestap')
good, bad = 0, []
with tempfile.TemporaryDirectory() as d:
    keys, pic, snd = (os.path.join(d, n) for n in 'kps')
    open(keys, 'w').write('1 0\n')
    for rom in sorted(glob.glob(sys.argv[1] + '/**/*.sfc', recursive=True)):
        subprocess.run([tap, rom, keys, '900', pic, snd], stdout=subprocess.DEVNULL, check=True)
        log, i, mine = open(pic, 'rb').read(), 0, np.zeros((224, 256), '<u2')
        while i < len(log):
            k = log[i:i + 1]; i += 1
            if k == b'P':
                if log[i] < 224: mine[log[i]] = np.frombuffer(log, '<u2', 256, i + 1)
                i += 513
            elif k == b'M': i += 4 + log[i + 3]
            elif k == b'L': i += 160
        rgb = np.stack([mine & 31, mine >> 5 & 31, mine >> 10 & 31], -1)
        wrong = int((rgb != np.asarray(Image.open(rom[:-3] + 'png').convert('RGB')) >> 3).any(-1).sum())
        if wrong: bad.append(f'{os.path.basename(rom)}: {wrong} pixels')
        else: good += 1
print(good, 'match exactly.', *bad, sep='\n')
