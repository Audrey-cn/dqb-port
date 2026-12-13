"""Read the original Chara controllers and both hero prefabs. Never stage or export."""
import json
import math
from collections import Counter, defaultdict
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'pipeline'))
from art.export_characters import CONTAINER_ROOT
from art.export_player import PlayerExporter
from common import game


def measure(ex, dc, nodes):
    by_hash = {n.path_hash: n.index for n in nodes}
    by_name = {n.name: n for n in nodes}
    stats = dict(unresolved_bindings=0, unresolved_paths=set(), non_transform_bindings=0,
                 empty_tracks=0, rest_constant_dropped=0, rotation_keys=0,
                 quaternion_norm_min=9., quaternion_norm_max=0.)
    channels = ex.channels(dc, nodes, by_hash, stats)
    if not channels or not all(math.isfinite(v) for c in channels for v in c['times'] + c['values']):
        raise ValueError('Invalid animation curves: ' + dc.name)
    if stats['quaternion_norm_min'] < 1e-6:
        raise ValueError('Degenerate rotation: ' + dc.name)
    binds = {(b.path, b.kind): b for b in dc.bindings}
    missing = defaultdict(list)
    for b in dc.bindings:
        if b.path not in by_hash:
            curves = dc.curves[b.first:b.first+b.count]
            changes = any(max(c.values)-min(c.values)>1.e-6 for c in curves)
            missing[b.path].append(dict(kind=b.kind,animated=changes))
    def values(name, kind, t):
        n = by_name[name]
        b = binds.get((n.path_hash, kind))
        if b is None:
            return n.t if kind=='translation' else n.s
        return [c.at(t) for c in dc.curves[b.first:b.first + b.count]]
    samples = {dc.start_time, dc.stop_time}
    for b in dc.bindings:
        if b.path not in by_hash:
            continue
        name = nodes[by_hash[b.path]].name
        if name.startswith('n_buki') or name in ('e_te_l','e_te_r'):
            for c in dc.curves[b.first:b.first+b.count]:
                samples.update(c.times)
    distances = {}
    for item, ref in [('n_buki_r','e_te_r'),('n_buki_l','e_te_l'),('n_buki_tate_l',None),('n_buki_sebo',None)]:
        if ref:
            assert by_name[item].parent == by_name[ref].parent
        pairs = [(values(item,'translation',t), values(ref,'translation',t) if ref else [0,0,0]) for t in samples]
        distances[item] = round(max(math.dist(v,w) for v,w in pairs),6)
    scales = {}
    for n in nodes:
        if not n.name.startswith('n_buki'):
            continue
        v = [axis for t in samples for axis in values(n.name,'scale',t)]
        if min(v)<.999 or max(v)>1.001:
            scales[n.name] = [round(min(v),6),round(max(v),6)]
    return dict(bindings=len(dc.bindings), unresolved=stats['unresolved_bindings'], missing=missing,
                empty=stats['empty_tracks'], other=stats['non_transform_bindings'],
                channels=len(channels), samples=len(samples), distances=distances, scales=scales)


def audit():
    ex = PlayerExporter(0, .9, False)
    prefabs = dict(game.assets(ex.env))
    actors = {hero:ex.hierarchy(prefabs[CONTAINER_ROOT+'gra/chara/human/'+hero+'/e001/e001.prefab'])
              for hero in ('c001','c002')}
    kinds = json.loads((Path(game.OUT_DIR)/'data/gop/AnimationKindAsset.json').read_text())['assetList']
    grouped = defaultdict(list)
    for r in kinds:
        if r['_jlabel'].startswith('PC') and r['_Path']:
            grouped[Path(r['_Path']).with_suffix('').as_posix()].append(r['_SelfId'])
    archive = prefabs[CONTAINER_ROOT+'TimeArchive.asset'].parse_as_dict()['m_Archives']
    timelines = {row['m_Key']:row['m_Track']['m_Clips'] for row in archive}
    clips = []
    for path, ids in grouped.items():
        controller = CONTAINER_ROOT+'gra/'+path+'.controller'
        reader, = [r for r in ex.clip_readers if controller in ex.clip_origins.get(r.path_id, ())]
        dc = ex.clip(reader)['clip']
        if dc is None or dc.length<=0:
            raise ValueError(controller)
        report = {hero:measure(ex,dc,nodes) for hero,nodes in actors.items()}
        linked = {t:tracks for t,tracks in timelines.items()
                  if any(c['m_Type']==0 and c['m_Id'] in ids for c in tracks)}
        # ClipTypeDatabaseId 4=hide weapon, 6=system weapon, 11/12=attach/scale.
        commands = [dict(timeline=t,type=c['m_Type'],start=c['m_StartTime'],end=c['m_EndTime'],id=c['m_Id'])
                    for t,tracks in linked.items() for c in tracks if c['m_Type'] in (4,6,11,12)]
        clips.append(dict(ids=ids, controller=path, pathId=str(reader.path_id), clip=dc.name,
                          group=path.split('/')[-2], timelines=list(linked),commands=commands,
                          actors=report))
    assert len(set(r['pathId'] for r in clips))==len(grouped)
    summary = {}
    for hero in actors:
        records = [r['actors'][hero] for r in clips]
        summary[hero] = {k:sum(a[k] for a in records) for k in ('bindings','unresolved','empty','other','channels','samples')}
        summary[hero]['scaled'] = sum(bool(a['scales']) for a in records)
        summary[hero]['outsideGrip'] = sum(a['distances']['n_buki_r'] > .06 for a in records)
        summary[hero]['unmappedHashes'] = Counter(h for r in records for h in r['missing'])
        summary[hero]['unmappedAnimated'] = Counter(h for r in records for h,l in r['missing'].items()
                                                        for b in l if b['animated'])
        summary[hero]['hide'] = sum(any(c['type']==4 for c in r['commands']) for r in clips)
        summary[hero]['system'] = sum(any(c['type']==6 for c in r['commands']) for r in clips)
    return dict(count=len(clips),groups=Counter(r['group'] for r in clips),summary=summary,clips=clips)


if __name__ == '__main__':
    print(json.dumps(audit(),ensure_ascii=False,indent=2,allow_nan=False))
