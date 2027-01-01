#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-2.0-or-later
# Put packets and the client into one page: page.py packets.bin name out.html
import base64, json, os, re, sys
d = os.path.dirname(os.path.abspath(__file__)); pk, name, out = sys.argv[1:4]
code = '\n'.join(re.sub(r'^export ', '', open(f'{d}/{f}').read(), flags=re.M) for f in ('inflate.js', 'draw.js'))
page = open(f'{d}/replay.html').read().replace('/*CODE*/', 'const { Client, Inflate, WIDTH, LEFT } = (() => {' + code + '\nreturn { Client, Inflate, WIDTH, LEFT }; })();')
open(out, 'w').write(page.replace('/*DATA*/', json.dumps({'name': name, 'packets': base64.b64encode(open(pk, 'rb').read()).decode()})))
