# Notenmappe – © 2026 Helmut Seitz und Mitwirkende – AGPL-3.0-or-later, siehe LICENSE und NOTICE.md
"""Vorfilter: aus dem erkannten Text (Index) je Blatt die Zeilen oben herausziehen, die
Komponist, Bearbeiter oder Quelle sein könnten. Ergebnis zum Durchsehen:
data/komponisten_kandidaten.tsv  (key, uid, titel, kandidaten durch ' ‖ ' getrennt)

Aufruf: python tools/komponisten_kandidaten.py
"""
import re
import sqlite3
import sys
import unicodedata
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DB = ROOT / 'data' / 'index.db'
OUT = ROOT / 'data' / 'komponisten_kandidaten.tsv'
TOP_LINES = 14          # nur der Kopf des Blattes

LABEL = re.compile(r"\b(musik|melodie|weise|worte|text|komp\w*|satz|bearb\w*|arr\w*|volks\w*|trad\w*|"
                   r"überliefert|uberliefert|aufgezeichnet|gesetzt|sammlung|quelle|nach\s|aus\s|von\s|"
                   r"griffschrift\s+von|umsetzung|copyright|landesverein|verlag)\b|©|\b[MTW]\s*[:.]", re.I)
WORD = re.compile(r"[A-Za-zÄÖÜäöüß][A-Za-zÄÖÜäöüß'\-]*\.?")


def norm(s):
    s = unicodedata.normalize('NFKD', s.lower())
    s = ''.join(c for c in s if not unicodedata.combining(c)).replace('ß', 'ss')
    return re.sub(r'[^a-z0-9]+', ' ', s).strip()


def junk(t):
    """Griffschrift-Zeichen, Takte, OCR-Müll."""
    letters = sum(c.isalpha() for c in t)
    if letters < 4 or letters / max(1, len(t.replace(' ', ''))) < 0.7:
        return True
    toks = t.split()
    if len(toks) >= 3 and sum(len(x) <= 2 for x in toks) / len(toks) > 0.4:
        return True
    if not re.search(r"[aeiouäöüy]{1}", t.lower()) or not re.search(r"[A-Za-zÄÖÜäöü]{3}", t):
        return True
    return False


def namelike(t):
    """2–5 Wörter, alle groß geschrieben oder Initialen (z. B. „V. & S. Avsenik“, „Carl Michael Ziehrer“)."""
    t2 = re.sub(r"[&+,/]|\bund\b|\bu\.", ' ', t)
    ws = WORD.findall(t2)
    if not 2 <= len(ws) <= 5 or len(t) > 45:
        return False
    if re.search(r"\d", t):
        return False
    return all(w[0].isupper() for w in ws) and any(len(w.rstrip('.')) >= 4 for w in ws)


def candidates(text, title):
    nt = norm(title)
    out = []
    for raw in (text or '').splitlines()[:TOP_LINES]:
        t = raw.strip(" *•·-_|\t")
        if not 4 <= len(t) <= 80 or junk(t):
            continue
        n = norm(t)
        if not n or n == nt or (len(n) > 5 and (n in nt or nt in n)):
            continue
        if LABEL.search(t) or namelike(t):
            out.append(t)
    # Dubletten raus, Reihenfolge behalten
    seen, res = set(), []
    for t in out:
        if norm(t) not in seen:
            seen.add(norm(t))
            res.append(t)
    return res[:5]


def main():
    db = sqlite3.connect(DB)
    db.row_factory = sqlite3.Row
    rows = []
    done = set()
    # ganze Dateien (Hefte mit Inhaltsverzeichnis nicht: dort je Stück unten)
    hefte = {r[0] for r in db.execute('select distinct parent from files where parent is not null')}
    for r in db.execute("select uid, sha1, title, text, src from files where parent is null and src != 'videos' order by src, title"):
        if r['uid'] in hefte or r['sha1'] in done:
            continue
        done.add(r['sha1'])
        c = candidates(r['text'], r['title'])
        if c:
            rows.append((r['sha1'], r['uid'], r['title'], c))
    # Stücke in Heften: Text der Startseite
    pt = db.execute('select sha1, page, text from pagetext')
    pages = {}
    for s, p, t in pt:
        pages[(s, p)] = t
    for r in db.execute('select uid, sha1, key, title, page_from from files where parent is not null order by uid'):
        k = r['key'] or f"{r['sha1']}#{r['page_from']}"
        if k in done:
            continue
        done.add(k)
        c = candidates(pages.get((r['sha1'], r['page_from']), ''), r['title'])
        if c:
            rows.append((k, r['uid'], r['title'], c))
    with OUT.open('w', encoding='utf-8') as f:
        for k, uid, title, c in rows:
            f.write(f"{k}\t{uid}\t{title}\t{' ‖ '.join(c)}\n")
    print(f'{len(rows)} Blätter mit Kandidaten → {OUT}', file=sys.stderr)


if __name__ == '__main__':
    main()
