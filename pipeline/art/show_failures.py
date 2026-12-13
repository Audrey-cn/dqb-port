"""Print recorded failure tracebacks from characters/_index.json (read-only)."""
import json
import os

p = os.path.join(os.path.dirname(__file__), "..", "out", "art", "characters", "_index.json")
d = json.load(open(p))
for f in d.get("failures", [])[:3]:
    print("=== %s" % f["prefab"])
    print(f.get("traceback", f.get("error")))
