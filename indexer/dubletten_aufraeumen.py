# Notenmappe – © 2026 Helmut Seitz und Mitwirkende – AGPL-3.0-or-later, siehe LICENSE und NOTICE.md
"""Exakte Dubletten aufräumen: pro Inhalt eine Datei behalten, die anderen löschen.
Die Ordner/Namen der gelöschten Kopien werden in data/user.db (Tabelle merged) beim Original vermerkt,
damit die App das Stück weiterhin in diesen Ordnern zeigt und unter dem alten Namen findet.

Aufruf:  python dubletten_aufraeumen.py            (Probelauf, löscht nichts)
         python dubletten_aufraeumen.py --loeschen  (führt aus)
"""
import json
import os
import re
import sqlite3
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
cfg = json.load(open(os.path.join(HERE, 'config.json'), encoding='utf-8'))
ROOTS = {s['key']: s['path'] for s in cfg['sources']}
IDX = os.path.join(HERE, '..', 'data', 'index.db')
UDB = os.path.join(HERE, '..', 'data', 'user.db')
LOG = os.path.join(HERE, '..', 'data', 'dubletten_geloescht.log')
INBOX = re.compile(r'(^|/)(downloads?|upload|gescannt|scaneingang|a a a|neu|eingang)(/|$)', re.I)
UGLY = re.compile(r'\(\d+\)|kopie|copy|\d{4}-\d{2}-\d{2}|\d{2}_\d{2}_\d{2}|_\d{3,4}\b', re.I)
DO = '--loeschen' in sys.argv

d = sqlite3.connect(IDX)
rows = d.execute("select uid, src, relpath, folder, name, size, sha1 from files "
                 "where parent is null and kind != 'video'").fetchall()
folder_size = {}
for r in rows:
    folder_size[r[3]] = folder_size.get(r[3], 0) + 1
groups = {}
for r in rows:
    groups.setdefault(r[6], []).append(r)
groups = {k: v for k, v in groups.items() if len(v) > 1}


def score(r):
    """kleiner = besser behalten"""
    uid, src, rel, folder, name, size, sha = r
    return (1 if INBOX.search(folder) else 0,          # nicht im Eingangsordner
            1 if UGLY.search(name) else 0,               # sauberer Name
            -folder_size.get(folder, 0),                 # größere (Haupt-)Sammlung
            -len(name), uid.lower())


plan = []
for sha, g in groups.items():
    g = sorted(g, key=score)
    plan.append((sha, g[0], g[1:]))

n_del = sum(len(x[2]) for x in plan)
mb = sum(x[1][5] * len(x[2]) for x in plan) / 1e6
print(f'{len(plan)} Gruppen, zu löschen: {n_del} Dateien ({mb:.0f} MB)')
import random
random.seed(5)
for sha, keep, rm in random.sample(plan, min(15, len(plan))):
    print(f'  behalten: {keep[0]}')
    for r in rm:
        print(f'     löschen: {r[0]}')

if not DO:
    print('\nProbelauf – nichts gelöscht. Ausführen mit --loeschen')
    sys.exit()

u = sqlite3.connect(UDB)
u.execute("""create table if not exists merged(sha1 text, keeper_uid text, removed_uid text primary key,
             removed_folder text, removed_name text, at text)""")
ok = miss = 0
with open(LOG, 'a', encoding='utf-8') as log:
    log.write(f'\n=== {time.strftime("%Y-%m-%d %H:%M")} Dubletten gelöscht ===\n')
    for sha, keep, rm in plan:
        kp = os.path.join(ROOTS[keep[1]], keep[2].replace('/', os.sep))
        if not os.path.exists(kp) or os.path.getsize(kp) != keep[5]:
            log.write(f'ÜBERSPRUNGEN (Original fehlt/geändert): {keep[0]}\n')
            miss += 1
            continue
        for r in rm:
            p = os.path.join(ROOTS[r[1]], r[2].replace('/', os.sep))
            if not os.path.exists(p) or os.path.getsize(p) != r[5]:
                log.write(f'ÜBERSPRUNGEN (Kopie fehlt/geändert): {r[0]}\n')
                miss += 1
                continue
            u.execute('insert or replace into merged values(?,?,?,?,?,?)',
                      (sha, keep[0], r[0], r[3], r[4], time.strftime('%Y-%m-%d %H:%M')))
            u.commit()
            os.remove(p)
            ok += 1
            log.write(f'GELÖSCHT {r[0]}   (Original: {keep[0]})\n')
print(f'gelöscht: {ok}, übersprungen: {miss}. Protokoll: {os.path.normpath(LOG)}')
