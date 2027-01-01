#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-2.0-or-later
# Put packets, sound and the client into one page: page.py packets.bin sound.m4a name out.html [start seconds]
import base64, json, os, re, sys
d = os.path.dirname(os.path.abspath(__file__)); pk, snd, name, out = sys.argv[1:5]
code = '\n'.join(re.sub(r'^export ', '', open(f'{d}/{f}').read(), flags=re.M) for f in ('scene.js', 'view.js'))
b = lambda p: base64.b64encode(open(p, 'rb').read()).decode()
data = {'name': name, 'packets': b(pk), 'sound': b(snd) if snd != '-' else None, 'soundRate': 'about 4 KB a second as Opus' if snd != '-' else 'none', 'start': float(sys.argv[5]) if len(sys.argv) > 5 else 0}
open(out, 'w').write(open(f'{d}/replay.html').read().replace('/*CODE*/', 'const { Scene, View } = (() => {' + code + '\nreturn { Scene, View }; })();').replace('/*DATA*/', json.dumps(data)))
