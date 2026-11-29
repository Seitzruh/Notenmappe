# Notenmappe – © 2026 Helmut Seitz und Mitwirkende – AGPL-3.0-or-later, siehe LICENSE und NOTICE.md
"""Dubletten-Bericht für die Notenmappe (liest nur index.db, verändert nichts).

Ordnet exakte Kopien (gleicher Inhalt) in Gruppen ein:
  A  gleicher Ordner, nur anderer Name ("(1)", "Kopie" …)      → vermutlich versehentlich
  B  eine Kopie liegt in einem Eingangs-/Ablageordner           → vermutlich Rest vom Einsortieren
  C  verschiedene Ordner                                        → vermutlich Spielliste (behalten)
"""
import collections
import json
import os
import re
import sqlite3
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
DB = os.path.join(HERE, '..', 'data', 'index.db')
OUT = os.path.join(HERE, '..', 'data', 'dubletten.json')
INBOX = re.compile(r'(^|/)(downloads?|upload|gescannt|scaneingang|a a a|neu|eingang)(/|$)', re.I)

d = sqlite3.connect(DB)
rows = d.execute("select uid, src, folder, name, size, sha1, kind from files where parent is null and kind != 'video'").fetchall()
by = collections.defaultdict(list)
for r in rows:
    by[r[5]].append(r)
groups = [g for g in by.values() if len(g) > 1]

res = {'A': [], 'B': [], 'C': []}
for g in groups:
    folders = {x[2] for x in g}
    entry = {'size': g[0][4], 'files': [x[0] for x in g]}
    if len(folders) == 1:
        res['A'].append(entry)
    elif any(INBOX.search(x[2]) for x in g) and not all(INBOX.search(x[2]) for x in g):
        res['B'].append(entry)
    else:
        res['C'].append(entry)

def mb(lst):
    return sum(e['size'] * (len(e['files']) - 1) for e in lst) / 1e6

print(f'Dateien (ohne Videos): {len(rows)}, Gruppen mit exakt gleichem Inhalt: {len(groups)}, überzählige Kopien: {sum(len(g) - 1 for g in groups)}')
for k, label in (('A', 'gleicher Ordner, anderer Name'), ('B', 'eine Kopie in Eingangs-/Ablageordner'), ('C', 'verschiedene Ordner (Spielliste?)')):
    print(f'  {k}: {label}: {len(res[k])} Gruppen, {sum(len(e["files"]) - 1 for e in res[k])} Kopien, {mb(res[k]):.0f} MB')

# Welche Ordnerpaare teilen sich am meisten Dateien?
pairs = collections.Counter()
for e in res['C']:
    fs = sorted({f.rsplit('/', 1)[0] for f in e['files']})
    for i in range(len(fs)):
        for j in range(i + 1, len(fs)):
            pairs[(fs[i], fs[j])] += 1
print('\nOrdnerpaare mit den meisten gemeinsamen Dateien:')
for (a, b), n in pairs.most_common(15):
    print(f'  {n:4}  {a}  <->  {b}')

inbox = collections.Counter()
for e in res['B']:
    for f in e['files']:
        m = INBOX.search(f.rsplit('/', 1)[0])
        if m:
            inbox[f.rsplit('/', 1)[0].split('/')[0] + '/…' + m.group(2)] += 1
print('\nKopien in Eingangsordnern:', dict(inbox.most_common()))
print('\nBeispiele A (gleicher Ordner):')
for e in res['A'][:8]:
    print('  ', ' | '.join(f.rsplit('/', 1)[1] for f in e['files']), '  in', e['files'][0].rsplit('/', 1)[0])

json.dump(res, open(OUT, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
print('\nVollständige Liste:', os.path.normpath(OUT))
