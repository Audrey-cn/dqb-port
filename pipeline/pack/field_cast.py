"""Lossless WebP + gzip for lazily fetched cast. Verify all clip names, joints
and texture pixels through the same pipeline used by the seated opening actor."""
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from tempfile import TemporaryDirectory
import gzip
import json
import sys
sys.path.insert(0,str(Path(__file__).resolve().parent))
from opening_actor import build

def compress(src):
    src = Path(src)
    dst = Path(str(src)+'.gz')
    if not dst.exists() or dst.stat().st_mtime_ns < max(
            src.stat().st_mtime_ns, Path(__file__).stat().st_mtime_ns,
            Path(__file__).with_name('opening_actor.py').stat().st_mtime_ns):
        with TemporaryDirectory() as temp:
            glb = Path(temp)/'body.glb'
            build(src, glb, seated=False)
            raw = glb.read_bytes()
            result = gzip.compress(raw, compresslevel=8, mtime=0)
            if gzip.decompress(result) != raw:
                raise ValueError('cast gzip round trip failed')
            dst.write_bytes(result)
    return dst.stat().st_size

if __name__ == '__main__':
    with ThreadPoolExecutor(max_workers=4) as pool:
        print(json.dumps(list(pool.map(compress,json.load(sys.stdin)))))
