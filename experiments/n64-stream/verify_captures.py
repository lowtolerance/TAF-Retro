"""Check sampled Windows captures against the advertised RGB555 display CRC."""
from pathlib import Path
import csv,sys,zlib
from PIL import Image
folder=Path(sys.argv[1])
with (folder/'frames.csv').open(encoding='utf-8-sig') as f:
    checks={int(row['sequence']):int(row['expected_crc32']) for row in csv.DictReader(f)}
for path in sorted(folder.glob('frame-*.png')):
    seq=int(path.stem.split('-')[-1])
    with Image.open(path) as im:
        assert im.size==(960,720)
        raw=im.convert('RGB').tobytes()
        buf=bytearray()
        for y in range(1,720,3):
            for x in range(1,960,3):
                i=(y*960+x)*3
                buf.extend(raw[i:i+3][::-1]);buf.append(255)
        actual=zlib.crc32(buf)
        print(path.name,actual,checks[seq],actual==checks[seq])
        assert actual==checks[seq]
