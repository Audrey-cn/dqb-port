"""W8-TEX: build a WebP-textured GLB sample set (end-to-end proof).

Rewrites `images[].uri` from `textures/<sha16>.png` to `textures/<sha16>.webp`
for a deterministic sample of 10 textured BGP GLBs (the 10 with the most image
references, ties broken by numeric file name) into
`pipeline/out/art/bgp-webp-sample/`, keeping the GLB JSON chunk
character-identical apart from the uri suffixes and the BIN chunk
byte-identical. Referenced .webp files are copied next to the GLBs
(`bgp-webp-sample/textures/`) so the sample set is self-contained.

Verification performed on every output GLB:
  * GLB header/chunk structure re-parses; declared length == file size
  * JSON chunk parses; every images[].uri ends in .webp and its file exists
  * BIN chunk bytes are identical to the source GLB's BIN chunk
  * JSON text with .webp->.png reversed equals the source JSON text
  * every referenced .webp decodes (Pillow) at the same size as its PNG source

Run:  .venv/bin/python -I pipeline/art/build_bgp_webp_sample.py
"""
from __future__ import annotations

import json
import re
import struct
from pathlib import Path

from PIL import Image

SCRIPT = Path(__file__).resolve()
PIPELINE = SCRIPT.parent.parent
ART = PIPELINE / "out" / "art"

BGP = ART / "bgp"
GLB_DIR = BGP  # <n>.glb live beside textures/
PNG_DIR = BGP / "textures"
WEBP_DIR = BGP / "textures-webp"
OUT_DIR = ART / "bgp-webp-sample"
OUT_TEX = OUT_DIR / "textures"

SAMPLE = 10
URI_RE = re.compile(rb'"uri"\s*:\s*"(textures/[0-9a-f]{16})\.png"')


def parse_glb(data: bytes) -> tuple[dict, str, bytes, bytes]:
    """Return (header, json_text, bin_bytes, original_file_bytes)."""
    if len(data) < 20 or data[:4] != b"glTF":
        raise ValueError("not a GLB file")
    version, total = struct.unpack_from("<II", data, 4)
    if version != 2:
        raise ValueError(f"unsupported GLB version {version}")
    if total != len(data):
        raise ValueError(f"GLB length field {total} != file size {len(data)}")
    json_text = None
    bin_bytes = None
    off = 12
    while off < len(data):
        chunk_len, chunk_type = struct.unpack_from("<II", data, off)
        off += 8
        chunk = data[off:off + chunk_len]
        if len(chunk) != chunk_len:
            raise ValueError("truncated GLB chunk")
        off += chunk_len
        if chunk_type == 0x4E4F534A:  # 'JSON'
            json_text = chunk.decode("utf-8")
        elif chunk_type == 0x004E4942:  # 'BIN\0'
            bin_bytes = chunk
    if json_text is None:
        raise ValueError("GLB has no JSON chunk")
    return {"version": version, "total": total}, json_text, bin_bytes or b"", data


def repack(header: dict, json_text: str, bin_bytes: bytes) -> bytes:
    json_chunk = json_text.encode("utf-8")
    json_pad = (-len(json_chunk)) % 4
    json_chunk = json_chunk + b" " * json_pad  # spec: pad JSON with spaces
    chunks = [struct.pack("<II", len(json_chunk), 0x4E4F534A) + json_chunk]
    if bin_bytes:
        chunks.append(struct.pack("<II", len(bin_bytes), 0x004E4942) + bin_bytes)
    body = b"".join(chunks)
    total = 12 + len(body)
    return b"glTF" + struct.pack("<II", header["version"], total) + body


def image_count(data: bytes) -> int:
    return len(URI_RE.findall(data))


def main() -> None:
    if not WEBP_DIR.is_dir():
        raise SystemExit("run pipeline/art/build_texture_webp.py first (textures-webp/ missing)")
    OUT_TEX.mkdir(parents=True, exist_ok=True)

    glbs = sorted(GLB_DIR.glob("*.glb"), key=lambda p: (int(p.stem) if p.stem.isdigit() else 1 << 30, p.stem))
    ranked = sorted(
        ((image_count(p.read_bytes()), int(p.stem) if p.stem.isdigit() else 1 << 30, p) for p in glbs),
        key=lambda t: (-t[0], t[1]),
    )
    sample = [p for _, _, p in ranked[:SAMPLE]]

    print(f"sample rule: top {SAMPLE} GLBs by image-ref count (ties by numeric name)")
    all_ok = True
    for src_path in sample:
        data = src_path.read_bytes()
        header, json_text, bin_bytes, _ = parse_glb(data)
        # regex on the raw JSON chunk bytes keeps formatting/keys untouched
        raw_json = json_text.encode("utf-8")
        new_raw, n = URI_RE.subn(lambda m: f'"uri":"{m.group(1).decode()}.webp"'.encode(), raw_json)
        if n == 0:
            raise SystemExit(f"{src_path.name}: no texture uris found")
        new_text = new_raw.decode("utf-8")
        out_bytes = repack(header, new_text, bin_bytes)

        # ---- verification ----------------------------------------------------
        o_header, o_json, o_bin, _ = parse_glb(out_bytes)
        checks = []
        checks.append(("bin-identical", o_bin == bin_bytes))
        checks.append(("json-identical-modulo-uri", o_json.replace(".webp", ".png").rstrip() == json_text.rstrip()))
        doc = json.loads(o_json)
        uris = [im.get("uri", "") for im in doc.get("images", [])]
        checks.append(("all-uris-webp", all(u.endswith(".webp") for u in uris) and len(uris) == n))
        files_ok = True
        decode_ok = True
        checked = 0
        for uri in uris:
            name = Path(uri).name
            src_webp = WEBP_DIR / name
            src_png = PNG_DIR / (Path(uri).stem + ".png")
            if not src_webp.is_file() or not src_png.is_file():
                files_ok = False
                continue
            # make the sample self-contained (copy first, then verify the copy)
            (OUT_TEX / name).write_bytes(src_webp.read_bytes())
            with Image.open(OUT_TEX / name) as w, Image.open(src_png) as s:
                checked += 1
                if w.size != s.size:
                    decode_ok = False
        if checked != len(uris):
            files_ok = False
            decode_ok = False
        checks.append(("uri-targets-exist", files_ok))
        checks.append(("webp-decodes-same-size", decode_ok))

        out_path = OUT_DIR / src_path.name
        out_path.write_bytes(out_bytes)
        ok = all(v for _, v in checks)
        all_ok = all_ok and ok
        sizes = f"{len(data):,} -> {len(out_bytes):,}"
        print(f"  {src_path.name:>8}  images={len(uris):<2} uris-rewritten={n:<2} bytes {sizes}  "
              f"{'OK ' + ','.join(k for k, v in checks if v) if ok else 'FAIL ' + str(checks)}")

    # ---- bundle a tiny in-browser loader harness (three r187, no build step) --
    (OUT_DIR / "verify.html").write_text(
        """<!doctype html><html><head><meta charset="utf-8"><title>W8-TEX webp GLB verify</title>
<script type="importmap">
{"imports":{"three":"/engine/node_modules/three/build/three.module.js",
"three/addons/":"/engine/node_modules/three/examples/jsm/"}}
</script></head><body><pre id="out">running…</pre>
<script type="module" src="./verify.js"></script></body></html>
""",
        encoding="utf-8",
    )
    (OUT_DIR / "verify.js").write_text(
        """import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
const out = document.getElementById('out');
const names = NGLBS;
const loader = new GLTFLoader();
const rows = [];
for (const name of names) {
  try {
    const gltf = await loader.loadAsync('./' + name);
    let maps = 0, decoded = 0;
    gltf.scene.traverse((o) => {
      const mats = Array.isArray(o.material) ? o.material : (o.material ? [o.material] : []);
      for (const m of mats) {
        for (const key of ['map', 'alphaMap', 'emissiveMap', 'normalMap']) {
          if (m[key]) { maps += 1; const img = m[key].image; if (img && (img.width > 0 || img.bitmap)) decoded += 1; }
        }
      }
    });
    rows.push(`${name}: GLTFLoader OK, ${maps} texture map(s), ${decoded} decoded`);
  } catch (e) {
    rows.push(`${name}: FAIL ${e}`);
  }
}
out.textContent = rows.join('\\n');
""".replace("NGLBS", json.dumps([p.name for p in sample])),
        encoding="utf-8",
    )

    print(f"\noutputs in {OUT_DIR.relative_to(PIPELINE.parent)}: "
          f"{len(sample)} GLBs + {len(list(OUT_TEX.glob('*.webp')))} webp textures + verify.html/verify.js")
    print("verify: ALL CHECKS PASS" if all_ok else "verify: FAILURES PRESENT")
    if not all_ok:
        raise SystemExit(1)


if __name__ == "__main__":
    main()
