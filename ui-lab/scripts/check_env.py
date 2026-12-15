"""Environment probe for the ui-lab ingest (Pillow availability)."""
import sys

print(sys.version)
try:
    import PIL
    from PIL import Image
    print("Pillow", PIL.__version__)
    im = Image.new("RGBA", (4, 4))
    print("PIL basic op ok")
except Exception as e:  # noqa: BLE001
    print("PIL unavailable:", repr(e))
