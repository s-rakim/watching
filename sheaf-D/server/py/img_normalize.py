"""Reads any image Pillow understands and writes a plain JPEG or PNG.

Applies the EXIF rotation so phone photos land the right way up, scales 16-bit and
32-bit pictures down to 8 bits (a plain convert clips them, which turns a 16-bit
greyscale scan almost entirely white), and flattens transparency onto white for JPEG
output.
"""
import sys

from PIL import Image, ImageOps


def eight_bit(img: Image.Image) -> Image.Image:
    if img.mode in ("I;16", "I;16B", "I;16L", "I;16N", "I"):
        img = img.convert("I")
        lo, hi = img.getextrema()
        # 16-bit files keep values up to 65535; scale those, leave 8-bit-range "I" data alone.
        return img.point(lambda v: v * (1 / 256)).convert("L") if hi > 255 else img.convert("L")
    if img.mode == "F":
        lo, hi = img.getextrema()
        scale = 255 / hi if hi > 1 else 255
        return img.point(lambda v: v * scale).convert("L")
    return img


def main() -> None:
    src, dst, fmt = sys.argv[1], sys.argv[2], sys.argv[3].lower()
    img = Image.open(src)
    img = ImageOps.exif_transpose(img)
    img = eight_bit(img)
    if fmt == "png":
        if img.mode not in ("RGB", "RGBA", "L", "LA"):
            img = img.convert("RGBA")
        img.save(dst, "PNG")
        return
    if img.mode in ("RGBA", "LA", "P", "PA"):
        rgba = img.convert("RGBA")
        canvas = Image.new("RGB", rgba.size, (255, 255, 255))
        canvas.paste(rgba, mask=rgba.split()[-1])
        img = canvas
    elif img.mode != "RGB":
        img = img.convert("RGB")
    img.save(dst, "JPEG", quality=92)


if __name__ == "__main__":
    main()
