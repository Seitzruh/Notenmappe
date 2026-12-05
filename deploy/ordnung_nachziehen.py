# Notenmappe – © 2026 Helmut Seitz und Mitwirkende – AGPL-3.0-or-later, siehe LICENSE und NOTICE.md
"""In der App geänderte Ordnung in der Sammlung am PC nachziehen (z. B. OneDrive).

Wer in der App Stücke verschiebt oder löscht oder Ordner umbenennt, sieht das dort sofort. Für Stücke aus
der Sammlung am PC merkt sich der Server die Änderung (Tabelle fileops in user.db, siehe public/ordnen.php).
Dieses Skript holt die Merkliste und macht am PC dasselbe mit den echten Dateien:

  file   Datei in einen anderen Ordner verschieben
  dir    Ordner umbenennen oder verschieben (samt Inhalt)
  del    Datei in den Ordner „_Papierkorb“ des Hauptordners verschieben
  rmdir  leeren Ordner entfernen

Es wird NIE eine Datei gelöscht oder überschrieben: „Löschen“ heißt verschieben nach „_Papierkorb“
(den liest die Notenmappe nicht ein), bei gleichem Namen am Ziel bekommt die Datei einen Zusatz „(2)“.
Entfernt werden nur Ordner, die ganz leer sind. Alles bleibt innerhalb der eingerichteten Hauptordner.

Läuft bei „Alles aktualisieren.bat“ als erster Schritt. Danach wird eingelesen und hochgeladen; der Server
streicht dann von selbst, was erledigt ist. Ein zweiter Lauf schadet nicht (schon Erledigtes wird übersprungen).

Aufruf:  python deploy/ordnung_nachziehen.py [--probe]
"""
import argparse
import json
import os
import shutil
import sqlite3
import sys
import tempfile
from datetime import datetime
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import hochladen as H   # noqa: E402  (Server-Zugang wie beim Hochladen)

TRASH = '_Papierkorb'
LOG = H.DATA / 'ordnung_nachziehen.log'


class Ordner:
    """Übersetzt Ordner der App („gs/Polka/Alt“) in Pfade am PC und führt die Änderungen aus."""

    def __init__(self, sources, probe, out=print):
        self.roots = {k: Path(s['path']).resolve() for k, s in sources.items()}
        self.probe = probe
        self.out = out
        self.renamed = []   # (alter Ordner, neuer Ordner) in der Reihenfolge der Aufträge
        self.moved = {}     # in diesem Lauf verschobene Dateien: uid → (neuer Platz, ab welcher Umbenennung weiterrechnen)
        self.n = 0

    def path(self, vpath):
        """Pfad am PC zu „hauptordner/unter/ordner[/datei]“ – None, wenn außerhalb der Sammlung."""
        segs = [s for s in (vpath or '').split('/')]
        if not segs or segs[0] not in self.roots or any(s in ('', '.', '..') for s in segs):
            return None
        root = self.roots[segs[0]]
        p = root.joinpath(*segs[1:])
        try:
            p.resolve().relative_to(root)
        except ValueError:
            return None
        return p

    def now(self, vpath):
        """Wo liegt das jetzt, nachdem frühere Aufträge Ordner umbenannt haben?"""
        vpath, start = self.moved.get(vpath, (vpath, 0))
        for old, new in self.renamed[start:]:
            if vpath == old or vpath.startswith(old + '/'):
                vpath = new + vpath[len(old):]
        return vpath

    @staticmethod
    def free(dest):
        """Freier Name am Ziel: „Titel.pdf“, sonst „Titel (2).pdf“ …"""
        if not dest.exists():
            return dest
        i = 2
        while True:
            cand = dest.with_name(f'{dest.stem} ({i}){dest.suffix}')
            if not cand.exists():
                return cand
            i += 1

    def _move(self, src, dest):
        if not self.probe:
            dest.parent.mkdir(parents=True, exist_ok=True)
            shutil.move(str(src), str(dest))
        self.n += 1

    def file(self, uid, to):
        src_v = self.now(uid)
        src, folder = self.path(src_v), self.path(to)
        if src is None or folder is None:
            return self.out(f'  ! {uid}: liegt nicht in einem eingerichteten Hauptordner – übersprungen')
        if not src.is_file():
            return   # schon verschoben (oder am PC nicht mehr da)
        if src.parent == folder:
            return
        dest = self.free(folder / src.name)
        self.out(f'  → {src_v}  nach  {to}' + (f'  (als „{dest.name}“)' if dest.name != src.name else ''))
        self._move(src, dest)
        self.moved[uid] = (f'{to}/{dest.name}', len(self.renamed))

    def trash(self, uid):
        src_v = self.now(uid)
        src = self.path(src_v)
        if src is None:
            return self.out(f'  ! {uid}: liegt nicht in einem eingerichteten Hauptordner – übersprungen')
        if not src.is_file():
            return
        segs = src_v.split('/')
        dest = self.free(self.roots[segs[0]].joinpath(TRASH, *segs[1:]))
        self.out(f'  🗑 {src_v}  in den Papierkorb ({TRASH})')
        self._move(src, dest)

    def dir(self, old, new):
        src, dest = self.path(old), self.path(new)
        if src is None or dest is None or len(old.split('/')) < 2 or len(new.split('/')) < 2:
            return self.out(f'  ! Ordner {old}: nicht in einem eingerichteten Hauptordner – übersprungen')
        self.renamed.append((old, new))   # gilt für spätere Aufträge, auch wenn hier nichts mehr zu tun ist
        if not src.is_dir():
            return
        same = os.path.normcase(str(src)) == os.path.normcase(str(dest))   # nur Groß-/Kleinschreibung
        if not dest.exists() or same:
            self.out(f'  📁 {old}  heißt jetzt  {new}')
            if not self.probe:
                dest.parent.mkdir(parents=True, exist_ok=True)
                os.rename(src, dest)
            self.n += 1
            return
        # Ziel gibt es schon (z. B. vorher ein Stück dorthin verschoben): Inhalt dazulegen, nichts überschreiben
        self.out(f'  📁 {old}  wird mit  {new}  zusammengelegt')
        self._merge(src, dest)
        self.n += 1

    def _merge(self, src, dest):
        for child in sorted(src.iterdir()):
            target = dest / child.name
            if child.is_dir() and target.is_dir():
                self._merge(child, target)
            elif not self.probe:
                shutil.move(str(child), str(self.free(target)))
        if not self.probe:
            try:
                src.rmdir()
            except OSError:
                pass

    def rmdir(self, old):
        p = self.path(old)
        if p is None or len(old.split('/')) < 2 or not p.is_dir():
            return
        if any(p.iterdir()):
            return self.out(f'  – Ordner {old}: am PC nicht leer, bleibt stehen')
        self.out(f'  ✕ leerer Ordner {old} entfernt')
        if not self.probe:
            p.rmdir()
        self.n += 1

    def run(self, ops):
        for op in ops:
            kind = op['kind']
            if kind == 'file':
                self.file(op['uid'], op['dst'])
            elif kind == 'del':
                self.trash(op['uid'])
            elif kind == 'dir':
                self.dir(op['src_folder'], op['dst'])
            elif kind == 'rmdir':
                self.rmdir(op['src_folder'])
        return self.n


def load_ops(db: Path):
    c = sqlite3.connect(db)
    c.row_factory = sqlite3.Row
    try:
        if not c.execute("select 1 from sqlite_master where type='table' and name='fileops'").fetchone():
            return []
        return [dict(r) for r in c.execute('select * from fileops order by id')]
    finally:
        c.close()


def main():
    sys.stdout.reconfigure(encoding='utf-8', errors='replace')
    ap = argparse.ArgumentParser(description='In der App geänderte Ordnung am PC nachziehen')
    ap.add_argument('--probe', action='store_true', help='nur anzeigen, nichts ändern')
    a = ap.parse_args()

    cfg = json.loads(H.INDEX_CFG.read_text(encoding='utf-8-sig')) if H.INDEX_CFG.exists() else {'sources': []}
    sources = {s['key']: s for s in cfg.get('sources', []) if os.path.isdir(s.get('path', ''))}
    if not sources:
        print('Keine Sammlungsordner am PC eingerichtet – nichts nachzuziehen.')
        return
    z = H.load_ziel()
    print(f"Verbinde ({z['methode'].upper()}) mit {z['host']} …")
    t = H.SshZiel(z) if z['methode'] == 'ssh' else H.FtpZiel(z)
    tmp = Path(tempfile.mkdtemp(prefix='nm_ordnung_'))
    try:
        # user.db samt WAL holen (die neuesten Einträge stehen oft noch im WAL)
        if not t.fetch('_data/user.db', tmp / 'user.db'):
            print('Am Server gibt es noch keine Datenbank – nichts nachzuziehen.')
            return
        if not t.fetch('_data/user.db-wal', tmp / 'user.db-wal'):
            (tmp / 'user.db-wal').unlink(missing_ok=True)
        ops = load_ops(tmp / 'user.db')
    finally:
        t.close()
        shutil.rmtree(tmp, ignore_errors=True)
    if not ops:
        print('Keine Änderungen aus der App nachzuziehen.')
        return

    lines = []

    def out(s):
        print(s)
        lines.append(s)

    n = Ordner(sources, a.probe, out).run(ops)
    if a.probe:
        print(f'Probelauf – nichts geändert ({n} Änderungen stünden an).')
        return
    if lines:
        with open(LOG, 'a', encoding='utf-8') as fh:
            fh.write(f'--- {datetime.now():%Y-%m-%d %H:%M}\n' + '\n'.join(lines) + '\n')
    print(f'Nachgezogen: {n}' if n else 'Alles war schon nachgezogen.')


if __name__ == '__main__':
    try:
        main()
    except KeyboardInterrupt:
        sys.exit('\nAbgebrochen.')
