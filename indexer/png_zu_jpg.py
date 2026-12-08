# Notenmappe – © 2026 Helmut Seitz und Mitwirkende – AGPL-3.0-or-later, siehe LICENSE und NOTICE.md
"""Große PNG-Scans der Sammlung in JPG umwandeln (gleiche Auflösung, viel kleinere Datei).

Ohne Angabe läuft nur ein PROBELAUF: Er liest jedes PNG, schreibt nichts in die Sammlung und berichtet,
wie groß das Bild ist, warum, und wie viel ein JPG sparen würde (Bericht: data/png_bericht.tsv,
mit --ordner: data/png_bericht_<ordner>.tsv).

Umgewandelt wird nur, was sich lohnt: Das JPG muss deutlich kleiner sein als das PNG. Reine
Schwarz-Weiß-Scans sind als PNG meist schon klein und schärfer – die bleiben, wie sie sind.

Mit --umwandeln:
  - das JPG kommt in denselben Ordner (gleicher Name, Endung .jpg, gleiches Änderungsdatum, gleiche dpi)
  - das PNG wird NICHT gelöscht, sondern nach data/png_originale/<Hauptordner>/… verschoben
    (erst nachdem das JPG geprüft und die Sicherung mit dem Original verglichen ist)
  - Zuordnung alt → neu: data/png_umwandlung.json

ACHTUNG: Ein umgewandeltes Bild ist für die App eine neue Datei (anderer Inhalt). Mappen, Favoriten,
Bewertungen usw. müssen danach am Server mit data/png_umwandlung.json auf die neue Datei umgehängt werden.

Aufruf:  python indexer/png_zu_jpg.py [--umwandeln] [--qualitaet 88] [--ab-mb 0.3] [--ordner gitarre/chords]
"""
import argparse
import hashlib
import io
import json
import os
import shutil
import sqlite3
import sys

from PIL import Image

Image.MAX_IMAGE_PIXELS = None   # sehr große Scans nicht als „Bombe“ abweisen
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, 'data')
LOHNT = 0.6                     # umwandeln nur, wenn das JPG höchstens 60 % des PNG groß ist


def sha1_of(path):
    h = hashlib.sha1()
    with open(path, 'rb') as fh:
        for b in iter(lambda: fh.read(1 << 20), b''):
            h.update(b)
    return h.hexdigest()


def to_rgb(im):
    """Bild für JPG vorbereiten: Durchsichtiges auf Weiß legen, Graustufen bleiben Graustufen."""
    if im.mode in ('RGBA', 'LA') or (im.mode == 'P' and 'transparency' in im.info):
        im = im.convert('RGBA')
        bg = Image.new('RGB', im.size, (255, 255, 255))
        bg.paste(im, mask=im.split()[-1])
        return bg
    if im.mode in ('L', 'RGB'):
        return im
    if im.mode in ('1', 'I;16', 'I', 'F'):
        return im.convert('L')
    return im.convert('RGB')


def why(im, size, w, h, dpi):
    """In Worten, warum die Datei groß ist."""
    out = []
    mp = w * h / 1e6
    if dpi and dpi > 320:
        out.append(f'mit {dpi:.0f} dpi gescannt')
    longest = max(w, h)
    if longest > 3600:
        out.append(f'{mp:.0f} Millionen Bildpunkte (A4 mit 300 dpi hat 8,7)')
    if im.mode in ('RGBA', 'LA'):
        out.append('mit Durchsichtigkeit gespeichert')
    if im.mode in ('I;16', 'I'):
        out.append('16 Bit je Farbe')
    if im.mode in ('RGB', 'RGBA', 'P'):
        out.append('Farbe')
    elif im.mode == 'L':
        out.append('Graustufen')
    elif im.mode == '1':
        out.append('reines Schwarz-Weiß')
    return ', '.join(out)


def main():
    sys.stdout.reconfigure(encoding='utf-8', errors='replace')
    ap = argparse.ArgumentParser(description='Große PNG-Scans in JPG umwandeln (ohne --umwandeln nur Probelauf)')
    ap.add_argument('--umwandeln', action='store_true', help='wirklich umwandeln (sonst nur berichten)')
    ap.add_argument('--qualitaet', type=int, default=88, help='JPG-Qualität 1–95 (Vorgabe 88)')
    ap.add_argument('--ab-mb', type=float, default=0.3, help='nur PNGs ab dieser Größe in MB ansehen (Vorgabe 0,3)')
    ap.add_argument('--ordner', default='', help='nur dieser Ordner samt Unterordnern, z. B. gitarre/chords')
    a = ap.parse_args()

    cfg = json.load(open(os.path.join(ROOT, 'indexer', 'config.json'), encoding='utf-8-sig'))
    src = {s['key']: s['path'] for s in cfg['sources']}
    db = sqlite3.connect(f"file:{os.path.join(DATA, 'index.db')}?mode=ro", uri=True)
    rows = db.execute("select uid, src, relpath, sha1, size, folder from files where lower(ext)='.png' and parent is null "
                      "order by size desc").fetchall()
    db.close()
    pre = a.ordner.strip('/').replace('\\', '/')
    rows = [r for r in rows if r[1] in src and r[4] >= a.ab_mb * 1048576
            and (not pre or r[5] == pre or str(r[5]).startswith(pre + '/'))]
    print(f"{len(rows)} PNG-Dateien ab {a.ab_mb} MB" + (f' in {pre}' if pre else '') +
          (' – UMWANDELN' if a.umwandeln else ' – Probelauf, es wird nichts geändert'))

    bak = os.path.join(DATA, 'png_originale')
    map_file = os.path.join(DATA, 'png_umwandlung.json')
    log = json.load(open(map_file, encoding='utf-8')) if os.path.exists(map_file) else []
    report = ['Datei\tMB\tBreite\tHöhe\tdpi\tArt\tJPG MB\tErsparnis %\tErgebnis\tWarum groß']
    n_do = n_keep = 0
    mb_png = mb_jpg = 0.0
    for uid, s, rel, sha, size, _folder in rows:
        p = os.path.join(src[s], rel)
        if not os.path.isfile(p):
            report.append(f'{uid}\t\t\t\t\t\t\t\tfehlt am PC\t')
            continue
        try:
            im = Image.open(p)
            im.load()
        except Exception as e:   # beschädigte Datei: nicht anfassen
            report.append(f'{uid}\t{size / 1048576:.2f}\t\t\t\t\t\t\tnicht lesbar: {e}\t')
            continue
        w, h = im.size
        dpi = im.info.get('dpi', (0, 0))[0] or 0
        size = os.path.getsize(p)
        rgb = to_rgb(im)
        buf = io.BytesIO()
        kw = {'quality': a.qualitaet, 'optimize': True}
        if dpi:
            kw['dpi'] = (round(dpi), round(dpi))
        rgb.save(buf, 'JPEG', **kw)
        jsize = buf.tell()
        good = jsize <= size * LOHNT
        jpg = os.path.splitext(p)[0] + '.jpg'
        verdict = 'umwandeln' if good else 'bleibt PNG (JPG wäre kaum kleiner)'
        if good and os.path.exists(jpg):
            good, verdict = False, 'bleibt PNG (gleichnamiges JPG gibt es schon)'
        report.append(f'{uid}\t{size / 1048576:.2f}\t{w}\t{h}\t{dpi:.0f}\t{im.mode}\t{jsize / 1048576:.2f}\t'
                      f'{100 - 100 * jsize / size:.0f}\t{verdict}\t{why(im, size, w, h, dpi)}')
        if not good:
            n_keep += 1
            continue
        n_do += 1
        mb_png += size / 1048576
        mb_jpg += jsize / 1048576
        if not a.umwandeln:
            continue
        # 1. JPG schreiben und prüfen
        with open(jpg, 'wb') as fh:
            fh.write(buf.getvalue())
        chk = Image.open(jpg)
        chk.load()
        assert chk.size == (w, h), jpg
        st = os.stat(p)
        os.utime(jpg, (st.st_atime, st.st_mtime))
        # 2. PNG sichern, Sicherung mit dem Original vergleichen, erst dann aus der Sammlung nehmen
        dst = os.path.join(bak, s, rel)
        os.makedirs(os.path.dirname(dst), exist_ok=True)
        if os.path.exists(dst) and sha1_of(dst) != sha1_of(p):
            os.remove(jpg)
            report[-1] += '\tSicherung mit anderem Inhalt vorhanden – übersprungen'
            n_do -= 1
            continue
        shutil.copy2(p, dst)
        assert sha1_of(dst) == sha1_of(p), dst
        im.close()
        os.remove(p)
        newrel = (os.path.splitext(rel)[0] + '.jpg').replace(os.sep, '/')
        log.append({'old_uid': uid, 'new_uid': f'{s}/{newrel}', 'old_sha': sha, 'new_sha': sha1_of(jpg)})
        json.dump(log, open(map_file, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
        print('  ok', uid)

    # Bericht für einen einzelnen Ordner eigens ablegen, damit der Gesamtbericht stehen bleibt
    rep = os.path.join(DATA, 'png_bericht' + ('_' + pre.replace('/', '_') if pre else '') + '.tsv')
    with open(rep, 'w', encoding='utf-8-sig') as fh:
        fh.write('\n'.join(report) + '\n')
    print(f"{'Umgewandelt' if a.umwandeln else 'Lohnt sich'}: {n_do} Dateien, {mb_png:.0f} MB → {mb_jpg:.0f} MB "
          f"(spart {mb_png - mb_jpg:.0f} MB). Bleiben PNG: {n_keep}.")
    print('Bericht:', rep)
    if a.umwandeln and n_do:
        print('Sicherung der PNGs:', bak)
        print('Zuordnung alt → neu:', map_file, '– damit am Server Mappen, Favoriten usw. umhängen, dann neu einlesen.')


if __name__ == '__main__':
    try:
        main()
    except KeyboardInterrupt:
        sys.exit('\nAbgebrochen.')
