# Notenmappe – © 2026 Helmut Seitz und Mitwirkende – AGPL-3.0-or-later, siehe LICENSE und NOTICE.md
"""Einmalig: TIF-Originale in OneDrive in PNG umwandeln (Browser können TIF nicht anzeigen).

Das PNG kommt in denselben Ordner (gleicher Name, Endung .png, gleiches Änderungsdatum).
Das TIF wird nach data/tif_originale/ gesichert und dann aus OneDrive entfernt.
Zuordnung alt → neu: data/tif_umwandlung.json (zum Nachziehen von Mappen, Bewertungen usw.).
"""
import hashlib
import json
import os
import shutil
import sqlite3
import sys

from PIL import Image

sys.stdout.reconfigure(encoding='utf-8')
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
db = sqlite3.connect(os.path.join(ROOT, 'data', 'index.db'))
cfg = json.load(open(os.path.join(ROOT, 'indexer', 'config.json'), encoding='utf-8'))
src = {s['key']: s['path'] for s in cfg['sources']}
bak = os.path.join(ROOT, 'data', 'tif_originale')
log = []
rows = db.execute("select uid, src, relpath, sha1 from files where lower(ext) in ('.tif','.tiff') and parent is null").fetchall()
for uid, s, rel, sha in rows:
    p = os.path.join(src[s], rel)
    if not os.path.exists(p):
        print('fehlt:', p)
        continue
    png = os.path.splitext(p)[0] + '.png'
    if os.path.exists(png):
        print('PNG gibt es schon, übersprungen:', png)
        continue
    im = Image.open(p)
    im.seek(0)
    size = im.size
    if im.mode not in ('1', 'L', 'RGB', 'RGBA'):
        im = im.convert('RGB')
    im.save(png, 'PNG', optimize=True)
    chk = Image.open(png)
    chk.load()
    assert chk.size == size, png
    st = os.stat(p)
    os.utime(png, (st.st_atime, st.st_mtime))
    dst = os.path.join(bak, s, rel)
    os.makedirs(os.path.dirname(dst), exist_ok=True)
    shutil.copy2(p, dst)
    os.remove(p)
    newrel = (os.path.splitext(rel)[0] + '.png').replace(os.sep, '/')
    with open(png, 'rb') as fh:
        nsha = hashlib.sha1(fh.read()).hexdigest()
    log.append({'old_uid': uid, 'new_uid': f'{s}/{newrel}', 'old_sha': sha, 'new_sha': nsha})
    print('ok', uid)
json.dump(log, open(os.path.join(ROOT, 'data', 'tif_umwandlung.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
print(len(log), 'umgewandelt')
