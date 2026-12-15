"""Compare every local HCA with both web variants, full length and all channels.

Use the HCA sampling rate and interleaving, compensating for decoder tail
padding only. No phase search, trimming of leading silence or normalization.
"""
import argparse
import array
from concurrent.futures import ThreadPoolExecutor
import json
import math
from pathlib import Path
import statistics
import subprocess
import sys
import tempfile

sys.path.insert(0, str(Path(__file__).resolve().parent))
from extract_audio import BIN, BANKS, BUNDLE_DIR, FFMPEG, REPO, build_decoder, cri_parse


def measure(job):
    stem, hca, folder = job
    row = {}
    with tempfile.TemporaryDirectory() as scratch:
        source = Path(scratch) / 'bank.hca'
        pcm = Path(scratch) / 'reference.f32'
        source.write_bytes(hca)
        info = json.loads(subprocess.check_output([BIN, source, pcm]))
        channels, rate, samples = (info[k] for k in ('channels','rate','samples'))
        row.update(channels=channels, rate=rate, samples=samples)
        ref = array.array('f')
        with pcm.open('rb') as f:
            ref.fromfile(f, samples*channels)
        for codec in ('opus','m4a'):
            raw = array.array('f')
            raw.frombytes(subprocess.check_output([FFMPEG, '-v','error','-xerror','-nostdin',
                '-i',folder/(stem+'.'+codec),'-ar',str(rate),'-f','f32le','pipe:1']))
            tail = len(raw)//channels-samples
            if abs(tail)>math.ceil(rate*0.050):
                raise ValueError(f'{stem} {codec}: check channel count or duration ({tail} samples)')
            n = min(len(ref),len(raw))
            aa=bb=ab=0.0
            per_channel=[]
            for c in range(channels):
                x,y=ref[c:n:channels],raw[c:n:channels]
                xx,yy,xy=math.sumprod(x,x),math.sumprod(y,y),math.sumprod(x,y)
                if xx>1e-14 and yy>1e-14:
                    per_channel.append(round(xy/math.sqrt(xx*yy),6))
                else:
                    per_channel.append(None)
                aa,bb,ab=aa+xx,bb+yy,ab+xy
            row[codec]=dict(tailSamples=tail,byChannel=per_channel,
                cosine=round(ab/math.sqrt(aa*bb),6) if aa*bb>1e-28 else None,
                referenceDb=round(10*math.log10(max(aa/n,1e-15)),2),
                outputDb=round(10*math.log10(max(bb/n,1e-15)),2))
    return stem,row


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('--audio',type=Path,default=Path(REPO)/'engine/dist/assets/real/audio')
    parser.add_argument('--out',type=Path,required=True)
    args=parser.parse_args()
    build_decoder()
    jobs=[]
    for bank,filename,*_ in BANKS:
        raw=(Path(BUNDLE_DIR)/filename).read_bytes()
        index=cri_parse.parse_afs2(raw,cri_parse.find_afs2(raw))
        for i,cue in enumerate(index.ids):
            jobs.append((f'{bank}_{cue}', index.stream_slice(raw,i),args.audio))
    with ThreadPoolExecutor(max_workers=3) as pool:
        rows=dict(pool.map(measure,jobs))
    if len(rows)!=702:
        raise ValueError('missing bank records')
    summary={}
    for bank in ('bgm','se'):
        group={k:r for k,r in rows.items() if k.startswith(bank+'_')}
        summary[bank]={'streams':len(group),'seconds':round(sum(r['samples']/r['rate'] for r in group.values()),3)}
        for codec in ('opus','m4a'):
            scores=sorted((r[codec]['cosine'],k) for k,r in group.items() if r[codec]['cosine'] is not None)
            summary[bank][codec]=dict(lowest=scores[:5],median=statistics.median(s for s,k in scores),
                maxTailMs=round(max(abs(1000*r[codec]['tailSamples']/r['rate']) for r in group.values()),3),
                silent=[k for k,r in group.items() if r[codec]['cosine'] is None],
                below085=[k for s,k in scores if s<.85])
    print(json.dumps(summary))
    args.out.write_text(json.dumps(dict(summary=summary,rows=rows),indent=2)+'\n')
    for name,row in rows.items():
        for codec in ('opus','m4a'):
            r=row[codec]
            if r['referenceDb']>-80 and (r['cosine'] is None or r['cosine']<.85):
                raise SystemExit('Inspect '+name+' '+codec)


if __name__=='__main__':
    main()
