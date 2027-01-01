"""Summarize a single Relay rbi-internet session from its output directory."""
import csv, json, sys, math
from pathlib import Path

def summary(folder):
    def read(name):
        with (Path(folder)/name).open(encoding='utf-8-sig') as f:
            return [{k:float(v) for k,v in row.items() if k!='state_hex'} for row in csv.DictReader(f)]
    frames=read('frames.csv')
    keys=read('keys.csv')
    assert len({f['session'] for f in frames})==1
    assert all(b['sequence']>a['sequence'] for a,b in zip(frames,frames[1:]))
    def percentile(values,p):
        return round(sorted(values)[math.ceil(p*len(values))-1],2) if values else None
    def stats(fs):
        duration=(fs[-1]['paint_ms']-fs[0]['paint_ms'])/1000
        return dict(paints=len(fs), seconds=round(duration,3),
            fps=round((len(fs)-1)/duration,2),
            missing_between=int(fs[-1]['sequence']-fs[0]['sequence']+1-len(fs)),
            bytes_s=round((fs[-1]['received_bytes']-fs[0]['received_bytes'])/duration),
            mismatches=sum(f['pixel_crc32']!=f['expected_crc32'] for f in fs),
            p95_gap_ms=percentile([b['paint_ms']-a['paint_ms'] for a,b in zip(fs,fs[1:])],.95))
    result=stats(frames)
    times=[]
    presses=0
    for i,k in enumerate(keys):
        bit=int(k['pad_bit'])
        if k['up'] or not bit or int(k['previous_pad'])&bit: continue
        presses+=1
        stop=next((a['send_ms'] for a in keys[i+1:] if a['up'] and a['pad_bit']==bit),float('inf'))
        found=next((f for f in frames if k['send_ms']<=f['paint_ms']<stop and int(f['pad'])&bit),None)
        if found: times.append(found['paint_ms']-k['send_ms'])
    result.update(presses=presses,matched=len(times),p50_pad_ms=percentile(times,.5),p95_pad_ms=percentile(times,.95))
    flight=[f for f in frames if f['paint_ms']>=frames[0]['paint_ms']+15000]
    if len(flight)>1: result['after_15s']=stats(flight)
    return result

if __name__=='__main__':
    print(json.dumps(summary(sys.argv[1]),indent=2))
