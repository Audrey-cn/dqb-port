"""Player-only animation selection. Does not replace the general character catalog."""
import json
import os
import sys
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from art import unity
from art.export_characters import Exporter, CONTAINER_ROOT
from common import game

# AnimationKindAsset separates weapon and block carrying poses even when
# their clip names, skeletons, lengths and number of bindings are identical.
# Hammer 18/23 and axe 15/22 share pick1/jpick controllers. Ground shovel
# uses 47, while its jumping Action 71 selects the sword jump timeline.
PLAYER_KINDS = (1, 3, 4, 5, 6, 7, 8, 9, 11, 12, 15, 21, 22, 27, 28,
                34, 35, 47, 48, 109, 110,
                # Combo finisher, charged slash and both charged hammer stages.
                13, 26, 165, 167)


def player_timelines(env):
    archive = next(o for p, o in game.assets(env) if p == CONTAINER_ROOT + 'TimeArchive.asset')
    result = {}
    for row in archive.parse_as_dict()['m_Archives']:
        tracks = sorted(row['m_Track']['m_Clips'], key=lambda item: item['m_StartTime'])
        result[row['m_Key']] = {
            'file': row['m_Name'],
            'kinds': [c['m_Id'] for c in tracks if c['m_Type'] == 0],
        }
    return result


class PlayerExporter(Exporter):
    def select_player_clips(self):
        data = unity.read_json(os.path.join(game.OUT_DIR, 'data/gop/AnimationKindAsset.json'))
        kinds = {row['_SelfId']: row for row in data['assetList']}
        selected = {}
        for kind in PLAYER_KINDS:
            path = os.path.splitext(kinds[kind]['_Path'])[0]
            name = os.path.basename(path)
            controller = CONTAINER_ROOT + 'gra/' + path + '.controller'
            candidates = [r for r in self.clip_readers if controller in self.clip_origins.get(r.path_id, ())]
            if len(candidates) != 1 or name in selected:
                raise ValueError(f'Expected one distinct clip for {controller}: {len(candidates)}')
            reader = candidates[0]
            info = self.clip(reader)
            dc = info['clip']
            if not dc or dc.name != name or dc.stop_time <= 0.05:
                raise ValueError(f'Invalid player action {controller}, id {reader.path_id}')
            # Prefer the specific action controller over the shared a000
            # controller in both GLB extras and the machine-readable sidecar.
            info['origins'] = [controller]
            selected[name] = reader
        self.clip_readers = list(selected.values())

    def channels(self, dc, nodes, by_hash, stats):
        result = super().channels(dc, nodes, by_hash, stats)
        # Unity can store a held pose with all keys at t=0. glTF derives its
        # duration from the final key. Repeat the same sample at stop time so
        # jump_1_lp and jump_2_lp retain the original three-frame duration.
        if result and all(len(c['times']) == 1 and c['times'][0] == 0 for c in result):
            first = result[0]
            first['times'] = [0.0, dc.length]
            first['values'] = list(first['values']) * 2
        return result


def main():
    game.require_game()
    ex = PlayerExporter(len(PLAYER_KINDS), 0.90, True)
    timelines = player_timelines(ex.env)
    if sys.argv[1:] == ['--timelines']:
        print(json.dumps(timelines))
        return
    if sys.argv[1:]:
        raise SystemExit('Usage: export_player.py [--timelines]')
    # Animation rows 18/23 alias 15/22, but the native hammer timelines
    # really do reference 15/22. Check the complete deployed set by ID.
    used = (1, 4, 5, 6, 10, 11, 12, 13, 17, 19, 21, 22, 26, 27, 28, 47,
            55, 56, 57, 58, 121, 677, 683, 18, 25, 29, 678, 761)
    if {k for t in used for k in timelines[t]['kinds']} != set(PLAYER_KINDS):
        raise ValueError('Player animation selection is out of sync with Chara/TimeArchive.asset')
    ex.select_player_clips()
    with unity.Staging("player") as out:
        for body in ("c001", "c002"):
            path = CONTAINER_ROOT + "gra/chara/human/" + body + "/e001/e001.prefab"
            root = next(o for p, o in game.assets(ex.env) if p == path)
            meta, rel = ex.export_prefab(path, root, out.dir)
            unity.write_json(os.path.join(out.dir, rel + ".json"), meta)
            names = {c['name'] for c in meta['clips']}
            print(body, [(c["name"], round(c["length"], 3)) for c in meta["clips"]])
            missing = {ex.clip(r)['clip'].name for r in ex.clip_readers} - names
            if missing:
                raise ValueError("Missing player clips " + str(missing))


if __name__ == '__main__':
    main()
