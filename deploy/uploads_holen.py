# Notenmappe – © 2026 Helmut Seitz und Mitwirkende – AGPL-3.0-or-later, siehe LICENSE und NOTICE.md
"""Im Browser hochgeladene Noten vom Webspace in die Sammlung am PC holen (z. B. OneDrive).

Ablauf beim Aktualisieren ("Alles aktualisieren.bat"):
  1. dieses Skript   – legt jede hochgeladene Datei in den passenden Sammlungsordner:
                       <Hauptordner>\\<gewählter Ordner>\\<Titel>.pdf  – genau dort, wo es in der App einsortiert ist
  2. Einlesen        – nimmt sie in den Index auf
  3. Hochladen       – danach hängt die App am Server Mappen, Favoriten, Korrekturen usw. auf die
                       eingelesene Datei um und entfernt den Upload (public/stimmen.php: adopt_uploads)

Schon geholte Dateien werden nicht noch einmal geholt (deploy/uploads_geholt.local.json). Wer eine
geholte Datei am PC löscht, bekommt sie also nicht wieder – sie verschwindet beim nächsten Hochladen
auch am Server.

Aufruf:  python deploy/uploads_holen.py [--probe]
"""
import argparse
import hashlib
import json
import os
import re
import shutil
import sqlite3
import sys
import tempfile
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import hochladen as H   # noqa: E402  (Server-Zugang wie beim Hochladen)

DONE_FILE = H.DEPLOY / 'uploads_geholt.local.json'
BAD = re.compile(r'[<>:"/\\|?*\x00-\x1f]+')


def safe(name: str) -> str:
    s = BAD.sub(' ', name).strip().rstrip('. ')
    return re.sub(r'\s+', ' ', s)[:120] or 'Upload'


def sha1_of(p: Path) -> str:
    h = hashlib.sha1()
    with open(p, 'rb') as fh:
        for b in iter(lambda: fh.read(1 << 20), b''):
            h.update(b)
    return h.hexdigest()


def known_sha1s() -> set:
    """sha1 aller Dateien, die schon in der Sammlung (Index am PC) sind."""
    db = H.DATA / 'index.db'
    if not db.exists():
        return set()
    c = sqlite3.connect(f'file:{db}?mode=ro', uri=True)
    try:
        return {r[0] for r in c.execute("select sha1 from files where parent is null")}
    finally:
        c.close()


def target_for(u, sources):
    """Zielordner am PC für einen Upload (oder None, wenn kein passender Hauptordner)."""
    segs = [s for s in (u['folder'] or '').split('/') if s]
    cat = segs[0] if segs else (u['cat'] or '')
    src = sources.get(cat)
    if not src:
        return None, cat
    # gewählter Ordner; „direkt in <Hauptordner>“ (oder alter Upload ohne Ordner) = oberste Ebene
    return Path(src['path']).joinpath(*[safe(s) for s in segs[1:]]), cat


def main():
    sys.stdout.reconfigure(encoding='utf-8', errors='replace')
    ap = argparse.ArgumentParser(description='Hochgeladene Noten vom Webspace in die Sammlung am PC holen')
    ap.add_argument('--probe', action='store_true', help='nur anzeigen, nichts holen')
    a = ap.parse_args()

    cfg = json.loads(H.INDEX_CFG.read_text(encoding='utf-8-sig')) if H.INDEX_CFG.exists() else {'sources': []}
    # alle Sammlungsordner, auch solche, die nur am PC liegen (z. B. Lernvideos, "copy": false) –
    # ein dort hochgeladenes Video bleibt dann zusätzlich online (der Server übernimmt nur, was er selbst zeigen kann)
    sources = {s['key']: s for s in cfg.get('sources', []) if os.path.isdir(s.get('path', ''))}
    if not sources:
        print('Keine Sammlungsordner am PC eingerichtet – Uploads bleiben nur am Server.')
        return
    z = H.load_ziel()
    print(f"Verbinde ({z['methode'].upper()}) mit {z['host']} …")
    t = H.SshZiel(z) if z['methode'] == 'ssh' else H.FtpZiel(z)
    tmp = Path(tempfile.mkdtemp(prefix='nm_uploads_'))
    try:
        # user.db samt WAL holen (die neuesten Einträge stehen oft noch im WAL)
        if not t.fetch('_data/user.db', tmp / 'user.db'):
            print('Am Server gibt es noch keine Datenbank – nichts zu holen.')
            return
        if not t.fetch('_data/user.db-wal', tmp / 'user.db-wal'):
            (tmp / 'user.db-wal').unlink(missing_ok=True)
        c = sqlite3.connect(tmp / 'user.db')
        c.row_factory = sqlite3.Row
        # was in der App im Papierkorb liegt, nicht holen (Spalte „deleted“ fehlt in älteren Datenbanken)
        trash = any(r['name'] == 'deleted' for r in c.execute('pragma table_info(uploads)'))
        ups = c.execute('select * from uploads' + (' where deleted is null' if trash else '') + ' order by id').fetchall()
        c.close()
        if not ups:
            print('Keine hochgeladenen Noten am Server.')
            return

        done = json.loads(DONE_FILE.read_text(encoding='utf-8')) if DONE_FILE.exists() else {}
        have = known_sha1s()
        got = skipped = 0
        for u in ups:
            sha, label = u['sha1'], f"„{u['title']}“"
            if sha in have:
                continue   # liegt schon in der Sammlung – Server übernimmt es nach dem Hochladen
            if sha in done:
                if not Path(done[sha]).exists():
                    print(f'  – {label}: wurde am PC gelöscht, wird nicht noch einmal geholt')
                continue   # geholt, noch nicht eingelesen
            folder, cat = target_for(u, sources)
            if folder is None:
                print(f'  ! {label}: Hauptordner „{cat}“ gibt es am PC nicht – bleibt nur am Server')
                skipped += 1
                continue
            dest = folder / (safe(u['title'] or Path(u['name']).stem) + u['ext'])
            i = 2
            while dest.exists():
                if sha1_of(dest) == sha:
                    break
                dest = folder / f"{safe(u['title'] or Path(u['name']).stem)} ({i}){u['ext']}"
                i += 1
            print(f'  + {label} → {dest}')
            if a.probe:
                continue
            if not dest.exists():
                part = tmp / f'{sha}{u["ext"]}'
                rp = f"_data/uploads/{sha[:2]}/{sha}{u['ext']}"
                if not t.fetch(rp, part) or sha1_of(part) != sha:
                    print(f'  ! {label}: Datei am Server fehlt oder ist unvollständig – übersprungen')
                    skipped += 1
                    continue
                folder.mkdir(parents=True, exist_ok=True)
                shutil.move(str(part), dest)
                try:   # Datum des Uploads als Änderungsdatum
                    ts = datetime.strptime(u['created'], '%Y-%m-%d %H:%M:%S').replace(tzinfo=timezone.utc).timestamp()
                    os.utime(dest, (ts, ts))
                except (TypeError, ValueError):
                    pass
            done[sha] = str(dest)
            DONE_FILE.write_text(json.dumps(done, ensure_ascii=False, indent=1), encoding='utf-8')
            got += 1
        if a.probe:
            print('Probelauf – nichts geholt.')
        else:
            print(f'Geholt: {got}' + (f', übersprungen: {skipped}' if skipped else '') +
                  ('  → jetzt einlesen und hochladen' if got else ''))
    finally:
        t.close()
        shutil.rmtree(tmp, ignore_errors=True)


if __name__ == '__main__':
    try:
        main()
    except KeyboardInterrupt:
        sys.exit('\nAbgebrochen.')
