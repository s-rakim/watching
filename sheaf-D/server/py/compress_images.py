"""Shrinks the pictures in a PDF and leaves everything else as it is.

Compress normally runs the whole file through Ghostscript, which gives the smallest files
but rewrites every font. With some fonts that loses the map from glyphs back to letters
(ligatures such as "fi" come back as other characters, or text can't be copied at all).
When that happens Compress uses this instead: fonts and text are untouched, only the
pictures are downsampled and re-encoded.

    python3 compress_images.py in.pdf out.pdf DPI QUALITY
"""
import sys

import pymupdf


def main() -> None:
    src, dst, dpi, quality = sys.argv[1], sys.argv[2], int(sys.argv[3]), int(sys.argv[4])
    doc = pymupdf.open(src)
    if doc.needs_pass:
        sys.exit("encrypted")
    doc.rewrite_images(dpi_threshold=int(dpi * 1.1), dpi_target=dpi, quality=quality, lossless=True, bitonal=False)
    doc.save(dst, garbage=3, deflate=True, deflate_images=True, deflate_fonts=True, use_objstms=1)


if __name__ == "__main__":
    main()
