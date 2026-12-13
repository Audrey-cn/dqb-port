#!/usr/bin/env python3
"""Scratch: summarize index (duration total, channel/rate histogram, names)."""
import json
import pathlib
from collections import Counter

ROOT = pathlib.Path("/Users/audrey/项目/dqb-port")
data = json.loads((ROOT / "pipeline/out/av/audio/_index.json").read_text(encoding="utf-8"))
print("bitrates:", data["bitrates"])
streams = data["streams"]
print("streams:", len(streams))
print("channels:", Counter(s["channels"] for s in streams))
print("rate/ch:", Counter((s["sampleRate"], s["channels"]) for s in streams))
print("bank:", Counter(s["bank"] for s in streams))
tot_ms = sum(s["durationMs"] for s in streams)
print("total duration: %.2f h (%d ms), bytes=%.2f MB" % (tot_ms / 3600000, tot_ms,
      sum(s["bytes"] for s in streams) / 1e6))
# name patterns
names = [pathlib.PurePosixPath(s["path"]).name for s in streams]
print("name prefixes:", Counter(n.split("_")[0] for n in names))
print("basename collisions:", [k for k, v in Counter(n[:-5] for n in names).items() if v > 1][:10])
print("longest 5:", sorted(((s["durationMs"], s["path"]) for s in streams), reverse=True)[:5])
print("total bytes from disk: %.2f MB" % (sum((ROOT / "pipeline/out" / s["path"]).stat().st_size for s in streams) / 1e6))
print("bitrates detail:", json.dumps(data["bitrates"])[:400])
