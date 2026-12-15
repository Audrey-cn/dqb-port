#!/usr/bin/env python3
"""Scratch: validate the generated audio-aac/_index.json shape."""
import json
import pathlib
from collections import Counter

ROOT = pathlib.Path("/Users/audrey/项目/dqb-port")
idx = ROOT / "pipeline/out/av/audio-aac/_index.json"
data = json.loads(idx.read_text(encoding="utf-8"))
print("schema:", data["schema"])
print("totals:", json.dumps(data["totals"], indent=1))
streams = data["streams"]
print("streams:", len(streams), "errors:", len(data["errors"]))
required = ["path", "aacPath", "aacBytes", "codec", "bitrate", "durationMs"]
missing = [s["path"] for s in streams if any(s.get(k) is None for k in required)]
print("rows missing required field:", len(missing), missing[:5])
print("dupes:", [p for p, n in Counter(s["aacPath"] for s in streams).items() if n > 1])
print("null duration:", sum(1 for s in streams if s["durationMs"] is None))
print("codec set:", Counter(s["codec"] for s in streams))
print("\nsample bgm row:\n", json.dumps(streams[0], ensure_ascii=False, indent=1))
print("\nsample mono se row:\n",
      json.dumps(next(s for s in streams if s["channels"] == 1), ensure_ascii=False, indent=1))
cf = data["codecFallback"]
print("\ncodecFallback keys:", list(cf.keys()))
print("probe:", cf["probe"])
print("variants:", json.dumps(cf["variants"], indent=1)[:700])
# index size / disk totals
files = list((ROOT / "pipeline/out/av/audio-aac").glob("*.m4a"))
disk = sum(p.stat().st_size for p in files)
print("\ndisk m4a count:", len(files), "bytes:", disk)
