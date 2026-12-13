"""Compare local browser encodes to decoded HCA, without storing any audio.
Useful to catch decoders that succeed but return the wrong waveform. Tests the
start of all BGM tracks and representative gameplay sounds. Optional earlier
encodes are diagnostic only. Run after sync from the repo root.
"""
import argparse
import array
from concurrent.futures import ThreadPoolExecutor
import json
import math
from pathlib import Path
import subprocess
import sys
import tempfile

sys.path.insert(0, str(Path(__file__).resolve().parent))
import cri_parse
from extract_audio import build_decoder, BIN, FFMPEG, BANKS, BUNDLE_DIR, REPO


def signal(args, start=0):
    # Identical mono, 12 kHz comparison band for all decoders. Match the
    # encoder's lead-in when testing files from the untrimmed W18 pipeline.
    result = subprocess.check_output([FFMPEG,'-loglevel','error','-nostdin',*args,
        '-ss',str(start),'-t','8','-ar','12000','-ac','1','-f','f32le','pipe:1'])
    samples = array.array('f')
    samples.frombytes(result)
    return samples


def correlation(a,b):
    n = min(len(a),len(b))
    a, b = a[:n], b[:n]
    energy = math.sqrt(math.sumprod(a,a) * math.sumprod(b,b))
    if not energy or n < 100:
        raise ValueError('Empty comparison window')
    return round(math.sumprod(a,b) / energy, 5)


def measure(job):
    stem, hca, folder, old = job
    with tempfile.TemporaryDirectory() as tmp:
        src = Path(tmp)/'in.hca'
        pcm = Path(tmp)/'out.f32'
        src.write_bytes(hca)
        info = json.loads(subprocess.check_output([BIN,src,pcm]))
        ref = signal(['-f','f32le','-ar',str(info['rate']),'-ac',str(info['channels']),'-i',pcm])
        row = {}
        for ext in ('opus','m4a'):
            dst = folder / (stem+'.'+ext)
            row[ext] = correlation(ref,signal(['-i',dst]))
        if old:
            prior = signal(['-i',old / (stem+'.opus')], info['delay']/info['rate'])
            row['oldOpus'] = correlation(ref,prior)
        return stem,row


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--out',type=Path,required=True)
    parser.add_argument('--old-opus',type=Path)
    parser.add_argument('--audio',type=Path,default=Path(REPO)/'engine/dist/assets/real/audio')
    args = parser.parse_args()
    build_decoder()
    jobs = []
    for bank,filename,*_ in BANKS:
        raw = (Path(BUNDLE_DIR)/filename).read_bytes()
        index = cri_parse.parse_afs2(raw,cri_parse.find_afs2(raw))
        for i,cue in enumerate(index.ids):
            if bank == 'bgm' or cue in (115,172,256,257,342,345,396):
                jobs.append((f'{bank}_{cue}',index.stream_slice(raw,i),args.audio,args.old_opus))
    with ThreadPoolExecutor(max_workers=3) as pool:
        result = dict(pool.map(measure,jobs))
    args.out.write_text(json.dumps(result,indent=2)+'\n')
    for k in ('opus','m4a','oldOpus'):
        rows = sorted((r[k],name) for name,r in result.items() if k in r)
        if rows:
            print(k, len(rows), 'lowest',rows[:5],'median',rows[len(rows)//2], 'best',rows[-1])
    if len(result) != 67 or any(min(r['opus'],r['m4a']) < 0.85 for r in result.values()):
        raise SystemExit('Inspect divergent tracks before approving the audio')


if __name__ == '__main__':
    main()
