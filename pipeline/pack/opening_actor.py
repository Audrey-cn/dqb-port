"""Build a separate seated actor for stage 40, retaining exact texture pixels."""
from io import BytesIO
from pathlib import Path
import sys

from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parent))
from glb_trim import read_glb, trim_glb, write_glb, joints_of


def build(src, dst, *, seated=True):
    doc, data = read_glb(src)
    # Replace the four embedded views. trim_glb compacts them together with
    # the vertex data and only the animation used by this specific stage.
    packed = bytearray(data)
    for image in doc['images']:
        view = doc['bufferViews'][image['bufferView']]
        start = view.get('byteOffset', 0)
        original = Image.open(BytesIO(data[start:start + view['byteLength']])).convert('RGBA')
        output = BytesIO()
        original.save(output, format='WEBP', lossless=True, method=6, exact=True)
        restored = Image.open(BytesIO(output.getvalue())).convert('RGBA')
        if original.size != restored.size or original.tobytes() != restored.tobytes():
            raise ValueError('Opening texture changed')
        image['mimeType'] = 'image/webp'
        view.update(byteOffset=len(packed), byteLength=output.tell())
        packed.extend(output.getvalue())
    for texture in doc['textures']:
        texture.setdefault('extensions', {})['EXT_texture_webp'] = {'source': texture.pop('source')}
    for key in ('extensionsUsed', 'extensionsRequired'):
        doc.setdefault(key, []).append('EXT_texture_webp')
    result, blob, report = trim_glb(doc, packed, lambda name: not seated or name == 'cbbm_th_id0')
    expected = ['cbbm_th_id0'] if seated else [a.get('name', '') for a in doc.get('animations', [])]
    if report['clipsKept'] != expected or joints_of(result) != joints_of(doc):
        raise ValueError('Missing actor clip or joints')
    Path(dst).write_bytes(write_glb(result, blob))


if __name__ == '__main__':
    build(*sys.argv[1:])
