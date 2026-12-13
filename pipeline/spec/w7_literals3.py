# Resolve SaveDataManager..cctor string literals (1-based ScriptString).
# Run: .venv/bin/python -I pipeline/spec/w7_literals3.py
import json

with open('pipeline/out/types/il2cppdumper/script.json') as f:
    strings = json.load(f)['ScriptString']

want = [11746, 11753, 11760, 11767, 11984, 12446, 12453, 12460,
        13636, 13643, 4755, 3210, 3216, 3222, 3228, 3234, 3240, 4611, 7466]
for w in want:
    v = strings[w - 1].get('Value') or strings[w - 1].get('value')
    print('StringLiteral_%d -> %r' % (w, v))
