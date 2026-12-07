"""Unpacks a LaTeX project zip without letting any entry escape the target folder.

    python3 unzip_safe.py project.zip target/
Prints the path of the main .tex file (relative to target), or exits 2 if there is none.
"""
import os
import re
import sys
import zipfile

MAX_FILES = 2000
MAX_BYTES = 300 * 1024 * 1024


def main() -> None:
    src, dst = sys.argv[1], os.path.realpath(sys.argv[2])
    os.makedirs(dst, exist_ok=True)
    total = 0
    with zipfile.ZipFile(src) as z:
        infos = [i for i in z.infolist() if not i.is_dir()]
        if len(infos) > MAX_FILES:
            sys.exit('too many files')
        for info in infos:
            name = info.filename.replace('\\', '/')
            if name.startswith('__MACOSX/') or '/.' in '/' + name:
                continue
            target = os.path.realpath(os.path.join(dst, name))
            if not target.startswith(dst + os.sep):
                continue  # ../ or an absolute path: skip it
            total += info.file_size
            if total > MAX_BYTES:
                sys.exit('too big')
            os.makedirs(os.path.dirname(target), exist_ok=True)
            with z.open(info) as fi, open(target, 'wb') as fo:
                fo.write(fi.read())
    # The main file: main.tex if there is one, else the shallowest .tex with \documentclass.
    found = []
    for root, _, files in os.walk(dst):
        for f in files:
            if f.lower().endswith('.tex'):
                p = os.path.join(root, f)
                with open(p, 'rb') as fh:
                    head = fh.read(200_000).decode('utf-8', 'replace')
                if re.search(r'^[^%\n]*\\documentclass', head, re.M):
                    rel = os.path.relpath(p, dst)
                    found.append((f.lower() != 'main.tex', rel.count(os.sep), rel))
    if not found:
        sys.exit(2)
    print(sorted(found)[0][2])


if __name__ == '__main__':
    main()
