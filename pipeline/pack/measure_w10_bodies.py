# W10-PACK2: dry-measure trimmed bytes for the missing owner bodies. Writes
# only to /tmp (never to the pack) so the inclusion decision can be made
# before touching manifest/distribution.
# Run: .venv/bin/python -I pipeline/pack/measure_w10_bodies.py
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from glb_trim import read_glb, write_glb, trim_glb, joints_of  # noqa: E402

ART = 'pipeline/out/art/characters'
TMP = '/tmp/w10/trim'
BODIES = [
    ('ch4', 'gra/chara/human/c003/e005/e005'),
    ('ch4', 'gra/chara/human/c003/e301/e301'),
    ('ch4', 'gra/chara/human/c003/e305/e305'),
    ('ch4', 'gra/chara/human/c004/e301/e301'),
    ('ch4', 'gra/chara/human/c004/e302/e302'),
    ('ch4', 'gra/chara/human/c004/e303/e303'),
    ('ch3', 'gra/chara/human/c003/e006/e006'),
    ('ch2', 'gra/chara/human/c003/e303/e303'),
    ('knight', 'gra/chara/monster/m012/e003/e003'),
]

os.makedirs(TMP, exist_ok=True)
total_in = total_out = 0
for label, body in BODIES:
    src = os.path.join(ART, body + '.glb')
    doc, binc = read_glb(src)
    new_doc, new_bin, rep = trim_glb(doc, binc)
    out = os.path.join(TMP, body.replace('/', '_') + '.glb')
    with open(out, 'wb') as f:
        f.write(write_glb(new_doc, new_bin))
    size_in = os.path.getsize(src)
    size_out = os.path.getsize(out)
    total_in += size_in
    total_out += size_out
    print('%-7s %-40s %8d -> %8d (%5.1f%%) clips %d->%d joints %d->%d images %d->%d' % (
        label, body, size_in, size_out, 100.0 * size_out / size_in,
        rep['clipsIn'], len(rep['clipsKept']),
        joints_of(doc), joints_of(new_doc),
        len(doc.get('images') or []), len(new_doc.get('images') or [])))
print('TOTAL in=%d out=%d (%.2f MiB trimmed)' % (total_in, total_out, total_out / 1048576.0))
