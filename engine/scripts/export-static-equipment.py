"""Recover static renderers missing from the initial local GLB export.

Read the original Chara bundle via the existing art pipeline. Write only the
requested weapon prefabs to a sync-owned temporary directory.
"""
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[2] / 'pipeline'))
from art.export_characters import CONTAINER_ROOT, Exporter


class EquipmentExporter(Exporter):
    def materials_for(self, builder, renderer, material_map):
        # The older static MeshRenderer path passed an ObjectReader. It has
        # no m_Materials until parsed, so all its primitives were discarded.
        if callable(getattr(renderer, 'read', None)):
            renderer = renderer.read()
        return super().materials_for(builder, renderer, material_map)


def main():
    output = pathlib.Path(sys.argv[1]).resolve()
    exporter = EquipmentExporter(0, 1.0, True)
    exporter.clip_readers = []  # rigid attachments follow their parent bone
    for path in sys.argv[2:]:
        if not path.startswith('gra/chara/weapon/') or '..' in path:
            raise ValueError(path)
        prefab = CONTAINER_ROOT + path + '.prefab'
        root = exporter.env.container[prefab].deref()
        info, _ = exporter.export_prefab(prefab, root, str(output))
        if not info['renderers'] or not info['checks']['glb_images']:
            raise RuntimeError('Missing equipment geometry or texture in ' + prefab)


if __name__ == '__main__':
    main()
