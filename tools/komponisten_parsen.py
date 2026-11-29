# Notenmappe – © 2026 Helmut Seitz und Mitwirkende – AGPL-3.0-or-later, siehe LICENSE und NOTICE.md
"""Schritt 2: Kandidaten-Zeilen (komponisten_kandidaten.tsv) in Komponist/Quelle zerlegen.

- gekennzeichnete Zeilen (Musik:, Komponist:, Text und Musik:, M.u.T., Volksweise …) → Komponist
- Bearb./Bearbeitet/Satz/Arr./Griffschrift:/gesetzt von → Quelle
- Zeilen nur mit Namen → je nach Rolle aus data/komponisten_rollen.tsv (Name → komponist|quelle|-)
- OCR-Schreibvarianten werden auf häufige Schreibweisen vereinheitlicht

Ausgabe: data/komponisten_ergebnis.tsv (key, uid, titel, komponist, quelle)
         data/komponisten_namen_offen.tsv (Namen ohne Rolle, mit Häufigkeit – zum Einordnen)
"""
import difflib
import re
import sys
import unicodedata
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
IN = ROOT / 'data' / 'komponisten_kandidaten.tsv'
ROLLEN = ROOT / 'data' / 'komponisten_rollen.tsv'
OUT = ROOT / 'data' / 'komponisten_ergebnis.tsv'
OFFEN = ROOT / 'data' / 'komponisten_namen_offen.tsv'

NAME = r"([A-ZÄÖÜ][^|:;()\[\]0-9]{2,60})"
SRC_RX = re.compile(r"(?i:Griffschrift\s*(?:Bearb\w*\.?)?|Bearbeitung|Bearbeitet|Bearbeiter|Bearb\.?|Satz|Arrangement|Arr\.?|"
                    r"gesetzt von|in der Bearbeitung von|Umsetzung)\s*(?i:von)?\s*[:.]?\s*" + NAME)
AUT_RX = re.compile(r"(?i:Text,?\s*(?:&|und|u\.)\s*Musik(?:\s*und\s*Satz)?|Musik\s*(?:&|und|u\.)\s*Text|Worte\s*und\s*Musik|"
                    r"Komponist|Komposition|Komp\.?|Musik|Melodie|Weise|M\.?\s*(?:u\.?|/|\+|&)\s*T\.?|M)\s*[:.]\s*" + NAME)
FOLK_RX = re.compile(r"\b(volksweise|volkslied|volkswcisc|überliefert|uberliefert|traditionell|traditional|trad\.)", re.I)
STOP = re.compile(r"\s*[•·].*$|\s+(?:-|–)\s+|\s+(?:Text|Bearb\w*|Satz|Verlag|Besetzung|Musikstil|Musikart|Arrangement|Griffschrift|"
                  r"Dur-|Harmonika|Einleitung|Vor-|Seite|Teil)\b.*$|\s+\d{1,2}\.\d{1,2}\.\d{2,4}.*$|\s+\d{4}.*$", re.I)
BAD_NAME = re.compile(r"^(?:Dur|Moll|Harmonika|Seite|Teil|Trio|Einleitung|Intro|Volks|Walzer|Polka|Marsch|Landler|"
                      r"Boarisch|Steirische|Griffschrift|Tempo|Langs|Lngs|Mit |Musikstil|Musikart|Verlag|Referat|Copyright)", re.I)


def norm(s):
    s = unicodedata.normalize('NFKD', s.lower())
    s = ''.join(c for c in s if not unicodedata.combining(c)).replace('ß', 'ss')
    return re.sub(r'[^a-z0-9]+', ' ', s).strip()


def clean(n):
    n = STOP.sub('', n).strip(" .,;:-–/'\"„“")
    n = re.sub(r"\s{2,}", ' ', n)
    if re.search(r"www|\.com|\.at|\.de|AKKORDEON|Klavier", n):
        return ''
    if len(n) < 4 or BAD_NAME.match(n) or not re.search(r"[A-Za-zÄÖÜäöü]{3}", n):
        return ''
    if sum(c.isalpha() for c in n) / max(1, len(n.replace(' ', ''))) < 0.8:
        return ''
    # Namen sind groß geschrieben – Liedzeilen („Wenn wir erklimmen“) nicht
    ws = [w for w in re.findall(r"[A-Za-zÄÖÜäöüß][\w'.-]*", n) if w.lower() not in ('und', 'von', 'van', 'der', 'de', 'u.', 'jun', 'sen')]
    if not ws or sum(w[0].isupper() for w in ws) / len(ws) < 0.75:
        return ''
    return n


def parse(cands):
    aut, src, bare = [], [], []
    for c in cands:
        hit = False
        for m in SRC_RX.finditer(c):
            n = clean(m.group(1))
            if n:
                src.append(n)
                hit = True
        c2 = SRC_RX.sub('', c)
        for m in AUT_RX.finditer(c2):
            n = clean(m.group(1))
            if n and not FOLK_RX.search(n):
                aut.append(n)
                hit = True
        if FOLK_RX.search(c):
            aut.append('Volksweise')
            hit = True
        if not hit and not re.search(r"[:]", c):
            n = clean(c)
            if n and 2 <= len(n.split()) <= 5 and all(w[0].isupper() for w in re.findall(r"[^\s&/,+]+", n) if w[0].isalpha()):
                bare.append(n)
    return aut, src, bare


def main():
    rows = [l.rstrip('\n').split('\t') for l in IN.open(encoding='utf-8')]
    rollen = {}
    if ROLLEN.exists():
        for l in ROLLEN.open(encoding='utf-8'):
            if '\t' in l and not l.startswith('#'):
                parts = l.rstrip('\n').split('\t')
                n, r = parts[:2]
                # 3. Spalte: einheitliche Schreibweise; Rolle „alias“ = nur Schreibweise
                rollen[norm(n)] = (parts[2] if len(parts) > 2 and parts[2] else n, r.strip())
    parsed = []
    cnt = Counter()
    for key, uid, title, c in rows:
        a, s, b = parse(c.split(' ‖ '))
        parsed.append((key, uid, title, a, s, b))
        for n in a + s + b:
            cnt[n] += 1
    # Schreibweisen vereinheitlichen: seltene Varianten → häufige Form (oder Form aus der Rollenliste)
    common = [n for n, k in cnt.most_common() if k >= 3] + [v[0] for v in rollen.values()]
    cnorm = {norm(n): n for n in reversed(common)}

    def canon(n):
        nn = norm(n)
        if nn in rollen:
            return rollen[nn][0]
        if nn in cnorm:
            return cnorm[nn]
        m = difflib.get_close_matches(nn, list(cnorm), n=1, cutoff=0.86)
        return cnorm[m[0]] if m else n

    offen = Counter()
    out = []
    for key, uid, title, a, s, b in parsed:
        a = [canon(x) for x in a]
        s = [canon(x) for x in s]
        for n in b:
            n = canon(n)
            r = rollen.get(norm(n), (n, ''))[1]
            if r == 'komponist':
                a.append(n)
            elif r == 'quelle':
                s.append(n)
            elif r == '':
                offen[n] += 1
        # Volksweise nur, wenn kein echter Name
        names = [x for x in a if x != 'Volksweise']
        aut = ', '.join(dict.fromkeys(names)) if names else ('Volksweise' if a else '')
        src = ', '.join(dict.fromkeys(x for x in s if norm(x) not in {norm(y) for y in names}))
        if aut or src:
            out.append((key, uid, title, aut[:120], src[:120]))
    with OUT.open('w', encoding='utf-8') as f:
        for r in out:
            f.write('\t'.join(r) + '\n')
    with OFFEN.open('w', encoding='utf-8') as f:
        for n, k in offen.most_common():
            f.write(f'{n}\t{k}\n')
    print(f'{len(out)} Blätter mit Ergebnis, {len(offen)} Namen ohne Rolle → {OFFEN}', file=sys.stderr)


if __name__ == '__main__':
    main()
