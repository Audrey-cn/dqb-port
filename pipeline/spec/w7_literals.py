# Resolve StringLiteral_<idx> = script.json ScriptString[idx-1] (Il2CppLabel.java is 1-based).
# Run: .venv/bin/python -I pipeline/spec/w7_literals.py
import json

with open('pipeline/out/types/il2cppdumper/script.json') as f:
    data = json.load(f)
strings = data['ScriptString']
want = [5750, 11123, 15444, 15472, 15478, 15484, 15496, 15502, 15508, 15514, 15520]
for w in want:
    e = strings[w - 1]
    v = e.get('Value') or e.get('value')
    print('StringLiteral_%d -> %r' % (w, v))
# also check neighbours of 5750/11123/15444 for context
for base in (5750, 11123, 15444):
    print('--- around', base, '---')
    for idx in range(base - 3, base + 3):
        e = strings[idx - 1]
        v = e.get('Value') or e.get('value')
        print(' ', idx, repr(v))
