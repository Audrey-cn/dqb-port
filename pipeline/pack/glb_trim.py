# Pure-Python GLB animation trim: keep only selected clips, drop orphan
# accessors/bufferViews and compact the BIN chunk. Mesh/skin/bones/textures and
# every non-animation reference are preserved. No third-party deps.
#
# Used by build_ch1.py; also usable standalone:
#   .venv/bin/python -I pipeline/pack/glb_trim.py <in.glb> <out.glb>
import json
import struct
import sys

# Clip keep rule (documented in spec/pack.md): the base-rig locomotion/action
# core the engine's name-picker actually binds (clipsFor() takes the FIRST name
# matching /walk|run|id0|atk|dmg|ded/ and every human GLB lists cbbm_* first).
# Dropped: retarget variants (cbem_/cbnm_/*@human — never first-match), carry
# variants (bp_/sht_), run_away, and non-core monster states (enco/notice/
# skill_/sleep/faint/repelled).
_DROP = ('bp_walk', 'bp_run', 'sht_', 'run_away', 'enco', 'notice', 'skill_',
         'sleep', 'faint', 'repelled')
_KEEP = ('id0', 'idle', 'wait', 'walk', 'run', 'atk', 'attack', 'dmg', 'damage',
         'ded', 'dead', 'death')


def keep_clip_name(name):
    n = (name or '').lower()
    if '@' in n or any(s in n for s in _DROP):
        return False
    if not n.startswith('cbbm_'):
        return False
    return any(s in n for s in _KEEP)


def read_glb(path):
    with open(path, 'rb') as f:
        data = f.read()
    if len(data) < 20:
        raise ValueError('too small for GLB: %s' % path)
    magic, version, length = struct.unpack_from('<4sII', data, 0)
    if magic != b'glTF':
        raise ValueError('bad magic in %s' % path)
    if version != 2:
        raise ValueError('unsupported GLB version %d' % version)
    if length != len(data):
        raise ValueError('GLB length field %d != file size %d' % (length, len(data)))
    off = 12
    json_chunk = None
    bin_chunk = b''
    while off < len(data):
        clen, ctype = struct.unpack_from('<I4s', data, off)
        payload = data[off + 8:off + 8 + clen]
        if clen % 4 != 0:
            raise ValueError('chunk length %d not 4-aligned' % clen)
        if ctype == b'JSON':
            json_chunk = payload
        elif ctype == b'BIN\x00':
            bin_chunk = payload
        else:
            raise ValueError('unknown chunk type %r' % ctype)
        off += 8 + clen
    if json_chunk is None:
        raise ValueError('missing JSON chunk')
    doc = json.loads(json_chunk.decode('utf-8'))
    return doc, bin_chunk


def write_glb(doc, bin_chunk):
    json_bytes = json.dumps(doc, ensure_ascii=False, separators=(',', ':')).encode('utf-8')
    json_pad = (-len(json_bytes)) % 4
    json_bytes += b' ' * json_pad
    parts = [struct.pack('<4sII', b'glTF', 2, 0), struct.pack('<I4s', len(json_bytes), b'JSON'),
             json_bytes]
    if bin_chunk:
        bin_pad = (-len(bin_chunk)) % 4
        parts.append(struct.pack('<I4s', len(bin_chunk) + bin_pad, b'BIN\x00'))
        parts.append(bin_chunk + b'\x00' * bin_pad)
    blob = b''.join(parts)
    blob = blob[:8] + struct.pack('<I', len(blob)) + blob[12:]
    return blob


def trim_glb(doc, bin_chunk, keep_name=keep_clip_name):
    """Return (new_doc, new_bin, report). Only clip selection + orphan pruning
    + BIN compaction; everything else passes through untouched."""
    anims = list(doc.get('animations') or [])
    kept = [a for a in anims if keep_name(a.get('name', ''))]
    dropped = [a.get('name', '?') for a in anims if a not in kept]

    acc_refs = set()

    def add_acc(i):
        if i is not None:
            acc_refs.add(int(i))

    for mesh in doc.get('meshes') or []:
        for prim in mesh.get('primitives') or []:
            for v in (prim.get('attributes') or {}).values():
                add_acc(v)
            add_acc(prim.get('indices'))
            for tgt in prim.get('targets') or []:
                for v in tgt.values():
                    add_acc(v)
    for skin in doc.get('skins') or []:
        add_acc(skin.get('inverseBindMatrices'))
    for anim in kept:
        for s in anim.get('samplers') or []:
            add_acc(s.get('input'))
            add_acc(s.get('output'))

    accessors = list(doc.get('accessors') or [])
    view_refs = set()

    def add_view(i):
        if i is not None:
            view_refs.add(int(i))

    for ai in sorted(acc_refs):
        if ai >= len(accessors):
            raise ValueError('accessor %d out of range' % ai)
        a = accessors[ai]
        add_view(a.get('bufferView'))
        sp = a.get('sparse')
        if sp:
            add_view((sp.get('indices') or {}).get('bufferView'))
            add_view((sp.get('values') or {}).get('bufferView'))
    for img in doc.get('images') or []:
        add_view(img.get('bufferView'))

    views = list(doc.get('bufferViews') or [])
    keep_views = sorted(view_refs)
    view_map = {old: new for new, old in enumerate(keep_views)}
    keep_accs = sorted(acc_refs)
    acc_map = {old: new for new, old in enumerate(keep_accs)}

    new_bin = bytearray()
    new_views = []
    for vi in keep_views:
        if vi >= len(views):
            raise ValueError('bufferView %d out of range' % vi)
        src = views[vi]
        src_off = int(src.get('byteOffset', 0))
        src_len = int(src['byteLength'])
        while len(new_bin) % 4:
            new_bin.append(0)
        dst = dict(src)
        dst['byteOffset'] = len(new_bin)
        new_bin += bin_chunk[src_off:src_off + src_len]
        new_views.append(dst)

    new_accessors = []
    for ai in keep_accs:
        a = dict(accessors[ai])
        if 'bufferView' in a:
            a['bufferView'] = view_map[a['bufferView']]
        sp = a.get('sparse')
        if sp:
            sp = dict(sp)
            if 'indices' in sp and 'bufferView' in sp['indices']:
                idx = dict(sp['indices'])
                idx['bufferView'] = view_map[idx['bufferView']]
                sp['indices'] = idx
            if 'values' in sp and 'bufferView' in sp['values']:
                val = dict(sp['values'])
                val['bufferView'] = view_map[val['bufferView']]
                sp['values'] = val
            a['sparse'] = sp
        new_accessors.append(a)

    for mesh in doc.get('meshes') or []:
        for prim in mesh.get('primitives') or []:
            for k, v in list((prim.get('attributes') or {}).items()):
                prim['attributes'][k] = acc_map[v]
            if prim.get('indices') is not None:
                prim['indices'] = acc_map[prim['indices']]
            for tgt in prim.get('targets') or []:
                for k, v in list(tgt.items()):
                    tgt[k] = acc_map[v]
    for skin in doc.get('skins') or []:
        if skin.get('inverseBindMatrices') is not None:
            skin['inverseBindMatrices'] = acc_map[skin['inverseBindMatrices']]
    for anim in kept:
        for s in anim.get('samplers') or []:
            if s.get('input') is not None:
                s['input'] = acc_map[s['input']]
            if s.get('output') is not None:
                s['output'] = acc_map[s['output']]
    for img in doc.get('images') or []:
        if img.get('bufferView') is not None:
            img['bufferView'] = view_map[img['bufferView']]

    new_doc = dict(doc)
    if kept:
        new_doc['animations'] = kept
    else:
        new_doc.pop('animations', None)
    new_doc['accessors'] = new_accessors
    new_doc['bufferViews'] = new_views
    bufs = list(doc.get('buffers') or [{'byteLength': 0}])
    buf0 = dict(bufs[0])
    buf0['byteLength'] = len(new_bin)
    new_doc['buffers'] = [buf0] + bufs[1:]

    report = {
        'clipsIn': len(anims),
        'clipsKept': [a.get('name', '?') for a in kept],
        'clipsDropped': dropped,
        'accessorsIn': len(accessors),
        'accessorsKept': len(new_accessors),
        'viewsIn': len(views),
        'viewsKept': len(new_views),
        'binIn': len(bin_chunk),
        'binOut': len(new_bin),
    }
    return new_doc, bytes(new_bin), report


def joints_of(doc):
    return sum(len(skin.get('joints') or []) for skin in doc.get('skins') or [])


def trim_file(src, dst):
    doc, bin_chunk = read_glb(src)
    new_doc, new_bin, report = trim_glb(doc, bin_chunk)
    blob = write_glb(new_doc, new_bin)
    with open(dst, 'wb') as f:
        f.write(blob)
    report['bytesIn'] = len(open(src, 'rb').read())
    report['bytesOut'] = len(blob)
    report['jointsIn'] = joints_of(doc)
    report['jointsOut'] = joints_of(new_doc)
    return report


if __name__ == '__main__':
    if len(sys.argv) != 3:
        print('usage: glb_trim.py <in.glb> <out.glb>')
        sys.exit(2)
    rep = trim_file(sys.argv[1], sys.argv[2])
    print(json.dumps(rep, ensure_ascii=False, indent=2))
