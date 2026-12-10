# Notenmappe – © 2026 Helmut Seitz und Mitwirkende – AGPL-3.0-or-later, siehe LICENSE und NOTICE.md
"""Notenmappe – Index-Skript.

Liest die konfigurierten Quellordner (z. B. OneDrive) ein, kopiert die Dateien
in die Bibliothek (Spiegel, der später auf den Webspace geht), liest
Eigenschaften und Text (PDF-Textebene bzw. OCR) aus, erzeugt Vorschaubilder und
schreibt eine SQLite-Datenbank (index.db), die die PHP-App nur noch liest.

Aufruf:  python notenindex.py [--no-copy] [--no-ocr] [--workers N] [--config config.json]

Die Originalordner werden NIE verändert. Gelöscht wird nur in der Bibliothek
(Spiegel), wenn eine Datei im Original nicht mehr existiert.
"""
import argparse
import concurrent.futures as cf
import hashlib
import json
import os
import re
import shutil
import sqlite3
import sys
import time
import unicodedata

HERE = os.path.dirname(os.path.abspath(__file__))
CACHE_VERSION = 3
HEFT_VERSION = 1

DOC_EXT = {".pdf"}
IMG_EXT = {".jpg", ".jpeg", ".png", ".gif", ".webp", ".bmp", ".tif", ".tiff"}
VID_EXT = {".mp4", ".mov", ".m4v", ".webm"}
AUD_EXT = {".mp3", ".m4a", ".wav", ".ogg"}

# ---------------------------------------------------------------- Normalisierung
# Muss mit norm() in public/lib.php übereinstimmen!
CHARMAP = {
    "ä": "a", "ö": "o", "ü": "u", "ß": "ss", "à": "a", "á": "a", "â": "a",
    "è": "e", "é": "e", "ê": "e", "ë": "e", "ì": "i", "í": "i", "î": "i",
    "ï": "i", "ò": "o", "ó": "o", "ô": "o", "ù": "u", "ú": "u", "û": "u",
    "ç": "c", "ñ": "n", "č": "c", "š": "s", "ž": "z", "ř": "r", "ě": "e",
    "ý": "y", "ů": "u", "å": "a", "ø": "o", "æ": "ae", "œ": "oe",
}


def norm(s):
    s = (s or "").lower()
    s = "".join(CHARMAP.get(c, c) for c in s)
    s = unicodedata.normalize("NFKD", s)
    s = "".join(c for c in s if not unicodedata.combining(c))
    s = re.sub(r"[^a-z0-9]+", " ", s)
    return s.strip()


# ---------------------------------------------------------------- Tanzarten
DANCES = [  # (Anzeige, Muster auf normalisiertem Text)
    ("Walzer", r"walzer|waltz"),
    ("Polka", r"polka"),
    ("Boarischer", r"boarisch|bayrisch(er)? polka|bairisch"),
    ("Landler", r"landler"),
    ("Marsch", r"marsch|march\b"),
    ("Plattler", r"plattler"),
    ("Schottisch", r"schottisch"),
    ("Mazurka", r"mazurka"),
    ("Galopp", r"galopp"),
    ("Zwiefacher", r"zwiefach"),
    ("Rheinländer", r"rheinlander"),
    ("Jodler", r"jodler|jodl\b"),
    ("Foxtrott", r"foxtrott|\bfox\b"),
    ("Tango", r"\btango"),
    ("Ragtime", r"ragtime|\brag\b"),
    ("Menuett", r"menuett"),
]
DANCE_RE = [(n, re.compile(p)) for n, p in DANCES]
TAG_RULES = [
    ("Weihnachten", re.compile(r"weihnacht|advent|christkind|krippe|stille nacht|\bxmas\b|christmas")),
    ("Lied", re.compile(r"\blied|singa|singen|gsunga|gstanzl")),
    ("Böhmisch", re.compile(r"bohmisch")),
]


def find_dances(text):
    return [n for n, rx in DANCE_RE if rx.search(text)]


# ---------------------------------------------------------------- Titel/Stück
def make_title(name):
    t = os.path.splitext(name)[0]
    t = t.replace("_", " ")
    t = re.sub(r"\(\d{3,4}p(?: with [\d.]+ ?fps)?\)", " ", t, flags=re.I)   # "(720p with 25fps)"
    t = re.sub(r"\.(mp4|mov|pdf|jpe?g|png)\b", " ", t, flags=re.I)
    t = re.sub(r"\s*Ziachfuchs\s*-\s*Steirische Harmonika lernen online.*$", "", t, flags=re.I)
    t = re.sub(r"\s*\(\d+\)\s*$", "", t)          # "Bergvagabunden (25)"
    t = re.sub(r"\s+0\d{2,3}$", "", t)             # "bergvagabunden 0001"
    t = re.sub(r"\s+", " ", t).strip(" -.")
    if t and t[0].islower():
        t = t[0].upper() + t[1:]
    return t or name


NOISE = {"wichtig", "wichtigf", "langsam", "original", "kopie", "copy", "neu", "scan",
         "seiten", "seite", "teil", "tempo", "ubung", "uben", "u", "final", "version",
         "pdf", "jpg", "png", "gescannt", "nr", "no"}


# Varianten bei Lernvideos (Ziachfuchs: langsam, Ü-Tempo, 1. Teil, Basslauf …)
VARIANTS = [
    (re.compile(r"\b(1|erster|erste)\s+teil\b"), "1. Teil"),
    (re.compile(r"\b(2|zweiter|zweite)\s+teil\b"), "2. Teil"),
    (re.compile(r"\b(3|dritter|dritte)\s+teil\b"), "3. Teil"),
    (re.compile(r"\bu+e?\s*tempo\b|\btempo\b"), "Ü-Tempo"),
    (re.compile(r"\blangsam\b"), "langsam"),
    (re.compile(r"\boriginal\b"), "Original"),
    (re.compile(r"\bwichtigf?\b"), "wichtig"),
    (re.compile(r"\b(nur\s+(zua\s+)?)?bass\s*l(a|ae)uf(e)?\b"), "Basslauf"),
    (re.compile(r"\beinleitung\b"), "Einleitung"),
    (re.compile(r"\bmoll\s+tipp\b"), "Moll-Tipp"),
    (re.compile(r"\b(\d)\s+finger\b"), "Finger"),
]


def piece_key(title):
    """→ (Stück-Schlüssel, Variante). Gleicher Schlüssel = gleiches Stück (Griffschrift, Text, Video …)."""
    t = re.sub(r"\(.*?\)|\[.*?\]", " ", title)
    parts = re.split(r"\s+[-–]\s+", t)
    # "Titel - Interpret": Interpret abschneiden, wenn Titel oder Interpret aus mehreren Wörtern besteht
    if len(parts) > 1 and (len(norm(parts[0]).split()) >= 2 or len(norm(" ".join(parts[1:])).split()) >= 2):
        t = parts[0]
    n = norm(t)
    variant = []
    for rx, label in VARIANTS:
        m = rx.search(n)
        if m:
            variant.append(label if label != "Finger" else f"{m.group(1)} Finger")
            n = rx.sub(" ", n)
    words = [w for w in n.split() if not w.isdigit() and w not in NOISE]
    key = " ".join(words)
    return (key or norm(title)), " · ".join(variant)


def instrument_for(src, rel_dir):
    """Instrument laut config: 'instrument' je Quelle, 'instrument_rules' je Unterordner (Präfix)."""
    rules = src.get("instrument_rules", {})
    low = rel_dir.replace("\\", "/").lower()
    for prefix, inst in sorted(rules.items(), key=lambda x: -len(x[0])):
        p = prefix.lower().strip("/")
        if low == p or low.startswith(p + "/"):
            return inst
    return src.get("instrument", "")


# ---------------------------------------------------------------- Dateisuche
def kind_of(ext):
    if ext in DOC_EXT:
        return "pdf"
    if ext in IMG_EXT:
        return "image"
    if ext in VID_EXT:
        return "video"
    if ext in AUD_EXT:
        return "audio"
    return None


def walk_source(src):
    root = src["path"]
    excl = [e.replace("/", os.sep).lower() for e in src.get("exclude", [])]
    for dp, dns, fns in os.walk(root):
        rel_dir = os.path.relpath(dp, root)
        rel_dir = "" if rel_dir == "." else rel_dir
        if any((rel_dir.lower() + os.sep).startswith(e + os.sep) for e in excl):
            dns[:] = []
            continue
        # „_Papierkorb“: in der App gelöschte Stücke (deploy/ordnung_nachziehen.py) – nicht einlesen
        dns[:] = [d for d in dns if not d.startswith(".") and d != "_Papierkorb"]
        for fn in fns:
            ext = os.path.splitext(fn)[1].lower()
            k = kind_of(ext)
            if not k or fn.startswith("~$") or fn.lower().startswith("lilypond-tmp"):
                continue
            yield os.path.join(dp, fn), os.path.join(rel_dir, fn).replace(os.sep, "/"), k, ext


def sha1_file(path):
    h = hashlib.sha1()
    with open(path, "rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


# ---------------------------------------------------------------- Extraktion (Worker)
def _clean_meta(v):
    if not v:
        return ""
    v = str(v).replace("\x00", "").strip()
    low = v.lower()
    if " " not in v and len(v) > 12 and re.search(r"\d", v):   # technische IDs wie DRNB2280-...
        return ""
    if low in ("untitled", "unbenannt", "titel", "title", "none", "null") or low.startswith("microsoft word - "):
        return "" if low in ("untitled", "unbenannt", "titel", "title", "none", "null") else v[17:].strip()
    return v


def _img_meta(img):
    meta = {}
    try:
        exif = img.getexif()
        tags = {0x010E: "subject", 0x013B: "author", 0x9C9B: "title", 0x9C9C: "comment",
                0x9C9D: "author", 0x9C9E: "keywords", 0x9C9F: "subject"}
        for tag, key in tags.items():
            v = exif.get(tag)
            if v is None:
                continue
            if isinstance(v, (bytes, bytearray)):
                try:
                    v = bytes(v).decode("utf-16-le")
                except Exception:
                    v = ""
            v = _clean_meta(v)
            if v:
                meta[key] = (meta.get(key, "") + " " + v).strip()
    except Exception:
        pass
    for k in ("Title", "Description", "Comment", "Author", "Keywords"):
        v = img.info.get(k)
        if isinstance(v, str) and v.strip():
            meta[k.lower()] = _clean_meta(v)
    return meta


def extract(job):
    """Läuft im Worker-Prozess. job = dict(path, sha1, kind, thumb_path, ocr, ocr_max_pages)."""
    import pymupdf
    from PIL import Image, ImageOps
    out = {"sha1": job["sha1"], "pages": None, "width": None, "height": None, "meta": {},
           "text": "", "text_source": "", "thumb": "", "error": ""}
    ocr = None
    if job["ocr"]:
        try:
            import ocr_win
            ocr = ocr_win if ocr_win.available() else None
        except Exception:
            ocr = None
    thumb_w = 360
    try:
        if job["kind"] == "pdf":
            doc = pymupdf.open(job["path"])
            out["pages"] = doc.page_count
            md = doc.metadata or {}
            for k in ("title", "author", "subject", "keywords"):
                v = _clean_meta(md.get(k))
                if v:
                    out["meta"][k] = v
            texts = []
            for i, page in enumerate(doc):
                if i >= 30:
                    break
                texts.append(page.get_text("text"))
            text = "\n".join(texts)
            if len(re.sub(r"\s", "", text)) >= 40:
                out["text"], out["text_source"] = text, "pdf"
            elif ocr:
                parts = []
                for i in range(min(job["ocr_max_pages"], doc.page_count)):
                    pix = doc[i].get_pixmap(matrix=pymupdf.Matrix(2.2, 2.2))
                    img = Image.frombytes("RGB", (pix.width, pix.height), pix.samples)
                    parts.append(ocr.ocr_pil(img))
                out["text"], out["text_source"] = "\n".join(parts), "ocr"
            if doc.page_count:
                p0 = doc[0]
                out["width"], out["height"] = int(p0.rect.width), int(p0.rect.height)
                z = thumb_w / max(p0.rect.width, 1)
                pix = p0.get_pixmap(matrix=pymupdf.Matrix(z, z))
                img = Image.frombytes("RGB", (pix.width, pix.height), pix.samples)
                os.makedirs(os.path.dirname(job["thumb_path"]), exist_ok=True)
                img.save(job["thumb_path"], "JPEG", quality=72)
                out["thumb"] = True
            doc.close()
        elif job["kind"] == "image":
            img = Image.open(job["path"])
            out["meta"] = _img_meta(img)
            img = ImageOps.exif_transpose(img)
            img = img.convert("RGB")
            out["width"], out["height"] = img.size
            out["pages"] = 1
            if ocr:
                out["text"], out["text_source"] = ocr.ocr_pil(img), "ocr"
            th = img.copy()
            th.thumbnail((thumb_w, thumb_w * 2))
            os.makedirs(os.path.dirname(job["thumb_path"]), exist_ok=True)
            th.save(job["thumb_path"], "JPEG", quality=72)
            out["thumb"] = True
    except Exception as e:  # defekte Dateien dürfen den Lauf nicht stoppen
        out["error"] = f"{type(e).__name__}: {e}"[:300]
    out["text"] = (out["text"] or "")[:30000]
    return out


# ---------------------------------------------------------------- Hefte: Seiten einzeln lesen
HEFT_MIN_PAGES = 4
HEAD_JUNK = re.compile(r"^(spielfolge|musik|text|m\s*u\s*t|m\s|t\s|bearb|satz|arr|worte|weise|volksweise|griffschrift|"
                       r"steirische|harmonika|seite|inhalt|copyright|c\s|alle rechte|komp|komposition|tonart|"
                       r"walzer|polka|boarischer|landler|marsch|ziehharmonika|diatonische)\b")


def _good_head(t):
    t = t.strip(" *•·-_.,:;|'\"")
    n = norm(t)
    if len(n) < 4 or len(t) > 70 or HEAD_JUNK.match(n):
        return ""
    if n.startswith("inhalt") or n.startswith("vorwort") or n.startswith("index"):
        return ""
    # typischer OCR-Müll bei Zierschrift: Sonderzeichen, Ziffern in Wörtern, ß am Wortanfang, ZZ…
    if re.search(r"[@()\[\]{}|\\/<>=+#$%&~^!?]", t) or re.search(r"[A-Za-zäöüÄÖÜ]\d|\d[A-Za-zäöüÄÖÜ]", t):
        return ""
    if re.search(r"(^|\s)\S?ß|[A-ZÄÖÜ]{2}[a-zäöü]|[a-zäöü][A-ZÄÖÜ]|[åøæçñ]", t):
        return ""
    toks = t.split()
    if len(toks) >= 3 and sum(len(x) <= 2 for x in toks) / len(toks) > 0.4:   # Griffschrift-Zeichen statt Titel
        return ""
    letters = sum(c.isalpha() for c in t)
    if letters < 4 or letters / max(1, len(t.replace(" ", ""))) < 0.75:
        return ""
    if not re.search(r"[aeiouäöüAEIOUÄÖÜ]", t) or not re.search(r"[A-Za-zÄÖÜäöü]{3}", t):
        return ""
    # Wörter ohne Vokal oder mit wilden Groß-/Kleinwechseln deuten auf OCR-Müll
    words = re.findall(r"[A-Za-zÄÖÜäöüß]+", t)
    bad = sum(1 for w in words if len(w) > 3 and (not re.search(r"[aeiouyäöü]", w.lower()) or len(re.findall(r"[a-zäöü][A-ZÄÖÜ]", w)) > 1))
    if bad > len(words) / 3:
        return ""
    t = re.sub(r"^\d{1,3}[.)]?\s+", "", t)   # "7. I hab a Diandl gliabt"
    return t.strip()


def _page_head(lines, page_h):
    """lines = [(text, y, h)] → wahrscheinlicher Stücktitel oben auf der Seite ('' = Fortsetzung)."""
    if not lines:
        return ""
    hs = sorted(l[2] for l in lines)
    med = hs[len(hs) // 2]
    top = [l for l in lines if l[1] < page_h * 0.28 and l[2] >= med * 1.3]
    for t, y, h in sorted(top, key=lambda l: -l[2]):
        g = _good_head(t)
        if g:
            return g
    return ""


def extract_pages(job):
    """Worker: alle Seiten eines Hefts lesen → Text, Titelkandidat, Vorschaubild je Seite, Lesezeichen."""
    import pymupdf
    from PIL import Image
    out = {"sha1": job["sha1"], "pages": [], "toc": [], "error": ""}
    try:
        import ocr_win
        ocr = ocr_win if job["ocr"] and ocr_win.available() else None
    except Exception:
        ocr = None
    try:
        doc = pymupdf.open(job["path"])
        out["toc"] = [(lvl, t.strip(), p) for lvl, t, p in doc.get_toc(simple=True) if t.strip() and p > 0]
        for i, page in enumerate(doc):
            ph = page.rect.height
            lines = []
            d = page.get_text("dict")
            for b in d.get("blocks", []):
                for ln in b.get("lines", []):
                    spans = ln.get("spans", [])
                    txt = "".join(s["text"] for s in spans).strip()
                    if txt:
                        lines.append((txt, ln["bbox"][1], max(s["size"] for s in spans)))
            text = "\n".join(l[0] for l in lines)
            src = "pdf"
            if len(re.sub(r"\s", "", text)) < 40 and ocr:
                z = 2.2
                pix = page.get_pixmap(matrix=pymupdf.Matrix(z, z))
                img = Image.frombytes("RGB", (pix.width, pix.height), pix.samples)
                ol = ocr.ocr_lines(img)
                lines = [(t, y / z, h / z) for t, x, y, w, h in ol]
                text = "\n".join(l[0] for l in lines)
                src = "ocr"
            head = _page_head(lines, ph)
            # Vorschaubild der Seite
            tp = os.path.join(job["thumbs_root"], job["sha1"][:2], f"{job['sha1']}_p{i + 1}.jpg")
            if not os.path.exists(tp):
                zz = 240 / max(page.rect.width, 1)
                pix = page.get_pixmap(matrix=pymupdf.Matrix(zz, zz))
                os.makedirs(os.path.dirname(tp), exist_ok=True)
                Image.frombytes("RGB", (pix.width, pix.height), pix.samples).save(tp, "JPEG", quality=70)
            out["pages"].append((i + 1, text[:6000], head, src))
        doc.close()
    except Exception as e:
        out["error"] = f"{type(e).__name__}: {e}"[:300]
    return out


def parse_toc_page(pages, npages):
    """Gedrucktes Inhaltsverzeichnis auf einer der ersten Seiten erkennen → [(titel, pdf_seite)] oder []."""
    allents, tocpages = [], []
    for pno, text, _, _ in pages[:10]:
        ents, nums = [], []
        pending = False
        for l in text.splitlines():
            l = re.sub(r"\s+", " ", l).strip()
            if re.fullmatch(r"\d{1,3}", l):
                nums.append(int(l))
                continue
            if re.fullmatch(r"\d{1,3}[.)]", l):      # Nummer und Titel auf zwei Zeilen
                pending = True
                continue
            if pending and re.search(r"[A-Za-zÄÖÜäöü]{3}", l):
                pending = False
                ents.append([l, None])
                continue
            m = re.match(r"^(?:\d{1,3}[.)]\s*)?(.*?[A-Za-zÄÖÜäöü].*?)(?:[\s.·…_-]{2,}|\s)(\d{1,3})$", l)
            if m and len(norm(m.group(1))) >= 3:
                ents.append([m.group(1).strip(" .·…_-"), int(m.group(2))])
                continue
            m = re.match(r"^\d{1,3}[.)]\s*(.*[A-Za-zÄÖÜäöü]{3}.*)$", l)
            if m:
                ents.append([m.group(1).strip(), None])
        nop = [e for e in ents if e[1] is None]
        if nop and len(nop) == len(nums):
            for e, n in zip(nop, nums):
                e[1] = n
        ents = [e for e in ents if e[1] is not None]
        if len(ents) < 5:
            continue
        ps = [e[1] for e in ents]
        if sum(1 for a, b in zip(ps, ps[1:]) if b >= a) < len(ps) * 0.8 or max(ps) > npages + 10:
            continue
        allents += ents            # Inhaltsverzeichnis kann über mehrere Seiten gehen
        tocpages.append(pno)
    if len(allents) < 5:
        return []
    # Versatz gedruckte → PDF-Seite: über lesbare Titel prüfen, sonst 0
    diffs = []
    for t, n in allents:
        w = [x for x in norm(t).split() if len(x) >= 4]
        if not w:
            continue
        for p2, tx, _, _ in pages:
            if p2 not in tocpages and all(x in norm(tx[:300]) for x in w):
                diffs.append(p2 - n)
                break
    off = max(set(diffs), key=diffs.count) if diffs else 0
    res = [(t, n + off) for t, n in allents if 1 <= n + off <= npages]
    return res if len(res) >= 5 else []


def toc_titles(pages):
    """Titel einer Inhaltsseite ohne Seitenzahlen (Nummern stehen oft in einer eigenen Spalte)."""
    stop = {"zu", "heft", "nr", "seite", "inhalt", "zu heft", "heft nr"}
    for pno, text, _, _ in pages[:4]:
        lines = [re.sub(r"\s+", " ", l).strip() for l in text.splitlines()]
        if not any(norm(l).replace(" ", "").startswith(("inhaltsverz", "inhalt")) for l in lines):
            continue
        out = []
        for l in lines:
            n = norm(l)
            if not re.search(r"[A-Za-zÄÖÜäöü]{3}", l) or n in stop or n.replace(" ", "").startswith("inhalt"):
                continue
            if re.fullmatch(r"(hef ?t|heft)( nr)?( \d+)?", n):
                continue
            if len(l) > 45:     # Grußzeile o. ä., kein Titel
                continue
            out.append(re.sub(r"^\d{1,3}[.)]\s*", "", l).strip())
        if len(out) >= 4:
            return out, pno
    return [], 0


def _fuzzy(title, text):
    """Ähnlichkeit 0..1: bester Treffer des Titels irgendwo im (verstümmelten) Seitentext."""
    import difflib
    a = norm(title).replace(" ", "")
    b = norm(text[:400]).replace(" ", "")
    if len(a) < 4 or not b:
        return 0.0
    best = 0.0
    sm = difflib.SequenceMatcher(None, a, "", autojunk=False)
    for i in range(0, max(1, len(b) - len(a) + 1), 2):
        sm.set_seq2(b[i:i + len(a) + 2])
        r = sm.ratio()
        if r > best:
            best = r
    return best


def align_titles(titles, pages, first=2):
    """Titel (in Reihenfolge) den Seiten zuordnen: Startseiten aufsteigend, Summe der Textähnlichkeit maximal."""
    P = [p for p, *_ in pages if p >= first]
    txt = {p: t for p, t, _, _ in pages}
    n, m = len(titles), len(P)
    if n == 0 or m == 0 or n > m * 2:
        return [], 0.0
    S = [[_fuzzy(t, txt[p]) for p in P] for t in titles]
    NEG = -1e9
    f = [[NEG] * m for _ in range(n)]
    back = [[-1] * m for _ in range(n)]
    for j in range(m):
        f[0][j] = S[0][j] - 0.02 * j          # früher Beginn leicht bevorzugt
    for i in range(1, n):
        best, bj = NEG, -1
        for j in range(m):
            # Vorgänger auf früherer Seite (oder gleicher Seite mit Abzug)
            if j - 1 >= 0 and f[i - 1][j - 1] > best:
                best, bj = f[i - 1][j - 1], j - 1
            same = f[i - 1][j] - 0.35
            cand, cj = (best, bj) if best >= same else (same, j)
            if cj >= 0 and cand > NEG / 2:
                f[i][j] = cand + S[i][j]
                back[i][j] = cj
    j = max(range(m), key=lambda k: f[n - 1][k])
    total = f[n - 1][j]
    res = []
    for i in range(n - 1, -1, -1):
        res.append(P[j])
        j = back[i][j] if i > 0 else j
    res.reverse()
    out, used = [], set()
    for t, p in zip(titles, res):
        if p not in used:
            used.add(p)
            out.append((t, p))
    return out, total / n


def numbered_songs(pages):
    """Liederbücher: Kopfzeile "Titel" + nächste Zeile "Liednummer" (aufsteigend) → [(titel, seite)]."""
    out, last = [], 0
    for p, text, _, _ in pages:
        lines = [l.strip() for l in text.splitlines()]
        # Inhaltsverzeichnis-Seiten (viele "12.Titel"-Zeilen) überspringen
        if sum(1 for l in lines if re.match(r"^\d{1,4}\.\s?\S", l)) > 8:
            continue
        found = []
        for i in range(len(lines) - 1):
            t, nx = lines[i], lines[i + 1]
            if not re.fullmatch(r"\d{1,4}", nx) or not (3 <= len(t) <= 70) or not re.search(r"[A-Za-zÄÖÜäöü]{3}", t):
                continue
            if re.match(r"^\d", t) or t.endswith((",", ";", ".")) or t[0].islower():
                continue
            n = int(nx)
            after = lines[i + 2] if i + 2 < len(lines) else ""
            verse = bool(re.match(r"^1\s?\.", after))
            seq = 0 < last and last < n <= last + 3
            if (verse and last < n <= last + 60) or seq:
                found.append((t, p, n))
        if len(found) > 6:          # so viele "Titel+Zahl" auf einer Seite = Inhaltsverzeichnis
            continue
        for t, pg, n in found:
            if n > last:
                out.append((t, pg))
                last = n
    return out


def heft_entries(pages, toc, title):
    """→ [(titel, startseite, quelle)] oder [] wenn kein mehrteiliges Heft erkennbar."""
    ents = _heft_entries_raw(pages, toc, title)
    # Füllzeichen und Seitenzahl aus Inhaltsverzeichnissen entfernen ("Bärentanz……7")
    ents = [(re.sub(r"\s*[.·…_]{2,}\s*\d*\s*$", "", t).strip() or t, p, s_) for t, p, s_ in ents]
    # Titel, die sich ständig wiederholen ("CD-Nr", Kopfzeilen), sind keine Stücktitel
    cnt = {}
    for t, _, _ in ents:
        cnt[norm(t)] = cnt.get(norm(t), 0) + 1
    ents = [e for e in ents if not (cnt[norm(e[0])] >= 3 and cnt[norm(e[0])] > len(ents) * 0.2)]
    return ents if len(ents) >= 2 else []


def _heft_entries_raw(pages, toc, title):
    ns = numbered_songs(pages)
    if len(ns) >= 20:
        n_heads = sum(1 for p in pages if p[2] and _good_head(p[2]))
        if len(ns) >= max(n_heads, len(toc)):
            return [(t, p, "auto") for t, p in ns]
    tp = parse_toc_page(pages, len(pages))
    n_auto = sum(1 for p in pages if p[2] and _good_head(p[2]))
    if tp and not toc and len(tp) >= n_auto * 0.6:   # unvollständiges Verzeichnis → lieber Titel je Seite
        out, used = [], set()
        for t, p in sorted(tp, key=lambda e: e[1]):
            if p not in used:   # zwei Stücke auf einer Seite: erstes gewinnt
                used.add(p)
                out.append((t, p, "inhaltsseite"))
        return out
    # Lesezeichen nur verwenden, wenn sie echte Titel enthalten (nicht nur "01", "02" …)
    if toc and sum(1 for t in toc if re.search(r"[A-Za-zÄÖÜäöü]{3}", t[1])) < len(toc) * 0.6:
        toc = []
    # … und nur, wenn sie nicht viel lückenhafter sind als die Überschriften auf den Seiten
    n_heads = sum(1 for p in pages if p[2] and _good_head(p[2]))
    if toc and n_heads > len({t[2] for t in toc}) * 2:
        toc = []
    if toc:
        lvl1 = [t for t in toc if t[0] == 1]
        use = lvl1 if len(lvl1) >= 2 else toc
        ents, seen = [], set()
        for lvl, t, p in use:
            if p not in seen:
                ents.append((t, p, "lesezeichen"))
                seen.add(p)
        if len(ents) >= 2:
            return sorted(ents, key=lambda e: e[1])
    # Griffschrift-Hefte: "Spielfolge: AABB…" steht am Anfang jedes Stücks → sicheres Startzeichen
    sf = [p for p, t, _, _ in pages if re.search(r"spiel\s*\w{1,3}lge\b", norm(t[:600]))]
    # ebenso: Bearbeiter-Vermerk ("Griffschrift Bearb.: …") steht nur auf der ersten Seite eines Stücks
    bb = [p for p, t, _, _ in pages if re.search(r"\bbearb", norm(t[:700]))]
    if len(bb) > len(sf) and len(bb) < len(pages):
        sf = bb
    hd = {p: _good_head(h) for p, _, h, _ in pages if h}
    if len(sf) >= 3 and len(sf) >= sum(1 for v in hd.values() if v) * 0.6:
        # Titelliste ohne Seitenzahlen im Heft? Gleiche Anzahl → der Reihe nach zuordnen
        tt, _ = toc_titles(pages)
        if len(tt) == len(sf):
            return [(t, p, "inhaltsseite") for t, p in zip(tt, sf)]
        return [(hd.get(p) or f"Stück auf Seite {p}", p, "auto") for p in sf]
    # Titelliste im Heft und genau ein Stück pro Seite nach Titel-/Inhaltsseiten
    tt, tocp = toc_titles(pages)
    m = re.search(r"\b(\d{1,3})\s+(volkst|st[uü]ck|polka|walzer|boarisch|lieder|tanz|hits)", title.lower())
    if m and len(tt) > int(m.group(1)):      # mehr Titel als das Heft laut Name hat → OCR hat Zeilen zerrissen
        tt = []
    if len(tt) >= 4:
        al, q = align_titles(tt, pages, tocp + 1)
        if al and q >= 0.4:
            return [(t, p, "inhaltsseite") for t, p in al]
    heads = [(p, _good_head(h)) for p, _, h, _ in pages if h]
    heads = [(p, h) for p, h in heads if h]
    if not heads:
        return []
    # Kopfzeilen, die auf vielen Seiten gleich sind (Hefttitel), sind keine Stücktitel
    cnt = {}
    for _, h in heads:
        cnt[norm(h)] = cnt.get(norm(h), 0) + 1
    heads = [(p, h) for p, h in heads if not (cnt[norm(h)] >= 3 and cnt[norm(h)] >= len(pages) * 0.3)]
    heads = [(p, h) for p, h in heads if norm(h) != norm(title)]
    if len(heads) < 2:
        return []
    return [(h, p, "auto") for p, h in heads]


# ---------------------------------------------------------------- Hauptablauf
def log(*a):
    print(time.strftime("%H:%M:%S"), *a, flush=True)


class _Cache(sqlite3.Connection):
    first_run_seen = False


def open_cache(path):
    c = sqlite3.connect(path, factory=_Cache)
    # seen = wann eine Datei (nach Inhalt) zum ersten Mal eingelesen wurde → Ansicht „Neu hochgeladen“
    c.first_run_seen = not c.execute("select 1 from sqlite_master where name='seen'").fetchone()
    c.executescript("""
    create table if not exists seen(sha1 text primary key, first int);
    create table if not exists filecache(path text primary key, size int, mtime real, sha1 text);
    create table if not exists content(sha1 text primary key, version int, kind text, pages int,
        width int, height int, meta text, text text, text_source text, thumb int, error text);
    create table if not exists heft(sha1 text primary key, version int, toc text, error text);
    create table if not exists heftpages(sha1 text, page int, text text, head text, src text, primary key(sha1, page));
    """)
    return c


def copy_to_library(src, path, rel, lib_root, stats):
    dest = os.path.join(lib_root, src["key"], rel.replace("/", os.sep))
    st = os.stat(path)
    try:
        dt = os.stat(dest)
        if dt.st_size == st.st_size and abs(dt.st_mtime - st.st_mtime) < 2:
            return dest
    except FileNotFoundError:
        pass
    os.makedirs(os.path.dirname(dest), exist_ok=True)
    shutil.copy2(path, dest)
    stats["copied"] += 1
    return dest


def prune_library(src, keep, lib_root, stats):
    base = os.path.join(lib_root, src["key"])
    if not os.path.isdir(base):
        return
    for dp, dns, fns in os.walk(base, topdown=False):
        for fn in fns:
            rel = os.path.relpath(os.path.join(dp, fn), base).replace(os.sep, "/")
            if rel not in keep:
                os.remove(os.path.join(dp, fn))
                stats["removed"] += 1
        if dp != base and not os.listdir(dp):
            os.rmdir(dp)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--config", default=os.path.join(HERE, "config.json"))
    ap.add_argument("--no-copy", action="store_true")
    ap.add_argument("--no-ocr", action="store_true")
    ap.add_argument("--workers", type=int, default=max(1, min(6, (os.cpu_count() or 2) - 1)))
    args = ap.parse_args()
    cfg = json.load(open(args.config, encoding="utf-8"))
    rp = lambda p: os.path.normpath(os.path.join(os.path.dirname(args.config), p))
    lib_root, thumbs_root = rp(cfg["library"]), rp(cfg["thumbs"])
    os.makedirs(lib_root, exist_ok=True)
    os.makedirs(thumbs_root, exist_ok=True)
    cache = open_cache(rp(cfg["cache"]))
    use_ocr = cfg.get("ocr", True) and not args.no_ocr

    # 1) Dateien sammeln, hashen, kopieren
    files = []
    stats = {"copied": 0, "removed": 0, "hashed": 0}
    for src in cfg["sources"]:
        if not os.path.isdir(src["path"]):
            log("WARNUNG: Ordner fehlt:", src["path"])
            continue
        keep = set()
        n0 = len(files)
        for path, rel, kind, ext in walk_source(src):
            st = os.stat(path)
            if kind in ("video", "audio"):
                sha = "v" + hashlib.sha1(f"{src['key']}/{rel}|{st.st_size}".encode()).hexdigest()[1:]
            else:
                row = cache.execute("select size, mtime, sha1 from filecache where path=?", (path,)).fetchone()
                if row and row[0] == st.st_size and abs(row[1] - st.st_mtime) < 2:
                    sha = row[2]
                else:
                    sha = sha1_file(path)
                    stats["hashed"] += 1
                    cache.execute("insert or replace into filecache values(?,?,?,?)", (path, st.st_size, st.st_mtime, sha))
            if src.get("copy") and not args.no_copy:
                copy_to_library(src, path, rel, lib_root, stats)
                keep.add(rel)
            files.append(dict(src=src["key"], label=src["label"], cat=src.get("cat", src["key"]), inst=instrument_for(src, os.path.dirname(rel)), path=path, rel=rel, kind=kind, ext=ext,
                              size=st.st_size, mtime=int(st.st_mtime), sha1=sha))
        if src.get("copy") and not args.no_copy:
            prune_library(src, keep, lib_root, stats)
        cache.commit()
        log(f"{src['key']}: {len(files) - n0} Dateien")
    # zum ersten Mal gesehene Dateien merken (beim allerersten Lauf gilt der ganze Bestand als alt)
    now = 0 if cache.first_run_seen else int(time.time())
    cache.executemany("insert or ignore into seen values(?,?)", [(f["sha1"], now) for f in files])
    cache.commit()
    log(f"Gesamt {len(files)} Dateien, neu gehasht {stats['hashed']}, kopiert {stats['copied']}, im Spiegel entfernt {stats['removed']}")

    # 1b) Browser können TIFF nicht anzeigen: PNG-Kopie für die Anzeige (thumbs/xx/<sha1>_web.png)
    n_web = 0
    for f in files:
        if f["ext"] in (".tif", ".tiff"):
            wp = os.path.join(thumbs_root, f["sha1"][:2], f["sha1"] + "_web.png")
            if not os.path.exists(wp):
                try:
                    from PIL import Image
                    im = Image.open(f["path"])
                    im.seek(0)
                    if im.mode not in ("1", "L", "RGB", "RGBA"):
                        im = im.convert("RGB")
                    os.makedirs(os.path.dirname(wp), exist_ok=True)
                    im.save(wp, "PNG", optimize=True)
                    n_web += 1
                except Exception as e:
                    log("TIFF nicht umwandelbar:", f["rel"], e)
    if n_web:
        log(f"TIFF → PNG für die Anzeige: {n_web}")

    # 2) Inhalte extrahieren (nur neue sha1)
    todo, seen = [], set()
    for f in files:
        if f["kind"] not in ("pdf", "image") or f["sha1"] in seen:
            continue
        seen.add(f["sha1"])
        row = cache.execute("select version from content where sha1=?", (f["sha1"],)).fetchone()
        if row and row[0] >= CACHE_VERSION:
            continue
        todo.append(dict(path=f["path"], sha1=f["sha1"], kind=f["kind"], ocr=use_ocr,
                         ocr_max_pages=cfg.get("ocr_max_pages", 3),
                         thumb_path=os.path.join(thumbs_root, f["sha1"][:2], f["sha1"] + ".jpg")))
    log(f"Inhalte zu lesen: {len(todo)} (OCR {'an' if use_ocr else 'aus'}, {args.workers} Prozesse)")
    t0, done = time.time(), 0
    if todo:
        sys.path.insert(0, HERE)
        with cf.ProcessPoolExecutor(max_workers=args.workers) as ex:
            for r in ex.map(extract, todo, chunksize=4):
                cache.execute("insert or replace into content values(?,?,?,?,?,?,?,?,?,?,?)",
                              (r["sha1"], CACHE_VERSION, None, r["pages"], r["width"], r["height"],
                               json.dumps(r["meta"], ensure_ascii=False), r["text"], r["text_source"],
                               1 if r["thumb"] else 0, r["error"]))
                done += 1
                if done % 50 == 0 or done == len(todo):
                    cache.commit()
                    el = time.time() - t0
                    log(f"  {done}/{len(todo)}  ({el:.0f}s, noch ca. {el / done * (len(todo) - done):.0f}s)")
        cache.commit()

    # 2b) Hefte: alle Seiten einzeln lesen (Titel je Seite, Lesezeichen, Seitenvorschau)
    heft_todo, seen = [], set()
    for f in files:
        if f["kind"] != "pdf" or f["sha1"] in seen:
            continue
        seen.add(f["sha1"])
        row = cache.execute("select pages from content where sha1=?", (f["sha1"],)).fetchone()
        if not row or not row[0] or row[0] < HEFT_MIN_PAGES:
            continue
        hv = cache.execute("select version from heft where sha1=?", (f["sha1"],)).fetchone()
        if hv and hv[0] >= HEFT_VERSION:
            continue
        heft_todo.append(dict(path=f["path"], sha1=f["sha1"], ocr=use_ocr, thumbs_root=thumbs_root, pages=row[0]))
    heft_todo.sort(key=lambda j: -j["pages"])   # große zuerst, damit die Prozesse gleichmäßig fertig werden
    log(f"Hefte zu lesen: {len(heft_todo)} ({sum(j['pages'] for j in heft_todo)} Seiten)")
    t0, done = time.time(), 0
    if heft_todo:
        sys.path.insert(0, HERE)
        with cf.ProcessPoolExecutor(max_workers=args.workers) as ex:
            for r in ex.map(extract_pages, heft_todo, chunksize=1):
                cache.execute("delete from heftpages where sha1=?", (r["sha1"],))
                cache.executemany("insert into heftpages values(?,?,?,?,?)",
                                  [(r["sha1"], p, t, h, s_) for p, t, h, s_ in r["pages"]])
                cache.execute("insert or replace into heft values(?,?,?,?)",
                              (r["sha1"], HEFT_VERSION, json.dumps(r["toc"], ensure_ascii=False), r["error"]))
                cache.commit()
                done += 1
                el = time.time() - t0
                log(f"  Heft {done}/{len(heft_todo)}  ({el:.0f}s)")

    # 3) index.db schreiben
    out_path = rp(cfg["db"])
    tmp = out_path + ".tmp"
    if os.path.exists(tmp):
        os.remove(tmp)
    db = sqlite3.connect(tmp)
    db.executescript("""
    create table files(id integer primary key, uid text unique, src text, label text, relpath text,
        folder text, name text, title text, ext text, kind text, size int, mtime int, sha1 text,
        pages int, width int, height int, meta_title text, meta_author text, meta_subject text,
        meta_keywords text, text text, text_source text, dance text, tags text, piece text,
        thumb int, dup int, copy int, variant text, instrument text,
        key text, parent text, page_from int, page_to int, part_src text, cat text);
    create index files_sha1 on files(sha1);
    create index files_key on files(key);
    create index files_parent on files(parent);
    create index files_piece on files(piece);
    create index files_folder on files(folder);
    create table folders(path text primary key, src text, name text, parent text, depth int, n int);
    create table pieces(key text primary key, title text, n int, kinds text);
    create table pagetext(sha1 text, page int, text text, head text, primary key(sha1, page));
    create table meta(key text primary key, value text);
    create table fresh(sha1 text primary key, first int);
    create virtual table search using fts5(title, path, meta, body, tokenize='trigram');
    """)
    # in den letzten 30 Tagen neu dazugekommen (die App zeigt davon die letzten Tage)
    have = {f["sha1"] for f in files}
    db.executemany("insert or ignore into fresh values(?,?)", [r for r in cache.execute(
        "select sha1, first from seen where first >= ?", (int(time.time()) - 30 * 86400,)) if r[0] in have])
    copy_src = {s["key"]: bool(s.get("copy")) for s in cfg["sources"]}
    dupcount = {}
    for f in files:
        dupcount[f["sha1"]] = dupcount.get(f["sha1"], 0) + 1
    folders = {}
    pieces = {}
    rowid = [0]
    n_parts = [0]

    def add_row(f, title, text, text_source, meta, folder, rel_dir, pages, width, height, thumb, key,
                parent=None, page_from=None, page_to=None, part_src=None, uid=None):
        rowid[0] += 1
        i = rowid[0]
        n_title, n_path = norm(title), norm(rel_dir)
        n_meta = norm(" ".join(meta.values()))
        n_head = norm(text[:400])
        dances = find_dances(n_title) or find_dances(n_meta) or find_dances(n_head) or find_dances(n_path)
        tags = set(dances)
        alltxt = " ".join([n_title, n_path, n_meta, n_head])
        for tname, rx in TAG_RULES:
            if rx.search(alltxt):
                tags.add(tname)
        if f["src"] == "texte":
            tags.add("Lied")
        if f["inst"]:
            tags.add(f["inst"])
        pk, variant = piece_key(title)
        name = f["rel"].rsplit("/", 1)[-1]
        db.execute("insert into files values(" + ",".join("?" * 36) + ")", (
            i, uid or f"{f['src']}/{f['rel']}", f["src"], f["label"], f["rel"], folder, name, title, f["ext"], f["kind"],
            f["size"], f["mtime"], f["sha1"], pages, width, height, meta.get("title", ""), meta.get("author", ""),
            meta.get("subject", "") or meta.get("comment", ""), meta.get("keywords", ""), text[:60000], text_source,
            dances[0] if dances else "", "|".join(sorted(tags)), pk, thumb, dupcount[f["sha1"]],
            1 if copy_src.get(f["src"]) else 0, variant, f["inst"], key, parent, page_from, page_to, part_src, f["cat"]))
        db.execute("insert into search(rowid,title,path,meta,body) values(?,?,?,?,?)",
                   (i, n_title, norm(folder), n_meta, norm(text)))
        pc = pieces.setdefault(pk, {"title": title, "n": 0, "kinds": set()})
        pc["n"] += 1
        pc["kinds"].add(f["src"])

    pagetext_done = set()
    for f in sorted(files, key=lambda x: (x["src"], x["rel"].lower())):
        c = cache.execute("select pages,width,height,meta,text,text_source,thumb from content where sha1=?",
                          (f["sha1"],)).fetchone() or (None, None, None, "{}", "", "", 0)
        meta = {k: v for k, v in ((k, _clean_meta(v)) for k, v in json.loads(c[3] or "{}").items()) if v}
        name = f["rel"].rsplit("/", 1)[-1]
        rel_dir = f["rel"].rsplit("/", 1)[0] if "/" in f["rel"] else ""
        folder = f["src"] + ("/" + rel_dir if rel_dir else "")
        title = make_title(name)
        uid = f"{f['src']}/{f['rel']}"
        heft = None
        if f["kind"] == "pdf" and (c[0] or 0) >= HEFT_MIN_PAGES:
            hrow = cache.execute("select toc from heft where sha1=?", (f["sha1"],)).fetchone()
            if hrow:
                pgs = cache.execute("select page, text, head, src from heftpages where sha1=? order by page",
                                    (f["sha1"],)).fetchall()
                heft = (pgs, json.loads(hrow[0] or "[]"))
        text = c[4] or ""
        if heft:   # ganzes Heft durchsuchbar machen
            text = "\n".join(p[1] for p in heft[0])
        thumb = c[6] or 0
        if f["kind"] in ("video", "audio"):   # Vorschaubild für Videos macht der Index nicht; liegt eins bereit, nehmen
            thumb = 1 if os.path.isfile(os.path.join(thumbs_root, f["sha1"][:2], f["sha1"] + ".jpg")) else 0
        add_row(f, title, text, c[5], meta, folder, rel_dir, c[0], c[1], c[2], thumb, f["sha1"])
        if heft:
            pgs, toc = heft
            if f["sha1"] not in pagetext_done:
                pagetext_done.add(f["sha1"])
                db.executemany("insert into pagetext values(?,?,?,?)", [(f["sha1"], p, norm(t), h) for p, t, h, _ in pgs])
            ents = heft_entries(pgs, toc, title)
            npages = c[0]
            per_page = {}
            for k, (etitle, start, esrc) in enumerate(ents):
                if start < 1 or start > npages:
                    continue
                stop = (ents[k + 1][1] - 1) if k + 1 < len(ents) else npages
                stop = max(start, min(stop, npages))
                # mehrere Stücke auf einer Seite: Schlüssel "seite.n" (z. B. #40.2)
                per_page[start] = per_page.get(start, 0) + 1
                suffix = str(start) if per_page[start] == 1 else f"{start}.{per_page[start]}"
                ptext = "\n".join(p[1] for p in pgs if start <= p[0] <= stop)
                if per_page[start] > 1 or (k + 1 < len(ents) and ents[k + 1][1] == start):
                    # Text eines Lieds auf geteilter Seite: ab dem eigenen Titel bis zum nächsten
                    nxt = ents[k + 1][0] if k + 1 < len(ents) and ents[k + 1][1] == start else None
                    i0 = ptext.find(etitle)
                    i1 = ptext.find(nxt, i0 + 1) if nxt and i0 >= 0 else -1
                    if i0 >= 0:
                        ptext = ptext[i0:i1] if i1 > i0 else ptext[i0:]
                add_row(f, etitle, ptext, "ocr" if any(p[3] == "ocr" for p in pgs[start - 1:stop]) else "pdf", {},
                        folder, rel_dir, stop - start + 1, c[1], c[2], 1, f"{f['sha1']}#{suffix}",
                        parent=uid, page_from=start, page_to=stop, part_src=esrc, uid=f"{uid}#{suffix}")
                n_parts[0] += 1
        # Ordnerbaum
        parts = folder.split("/")
        for d in range(1, len(parts) + 1):
            p = "/".join(parts[:d])
            if p not in folders:
                folders[p] = [parts[0], parts[d - 1], "/".join(parts[:d - 1]), d - 1, 0]
            folders[p][4] += 1
    for p, (s, nme, par, dep, n) in folders.items():
        db.execute("insert into folders values(?,?,?,?,?,?)", (p, s, nme, par, dep, n))
    for k, v in pieces.items():
        db.execute("insert into pieces values(?,?,?,?)", (k, v["title"], v["n"], "|".join(sorted(v["kinds"]))))
    db.execute("insert into meta values('built_at', ?)", (time.strftime("%Y-%m-%d %H:%M"),))
    db.execute("insert into meta values('sources', ?)", (json.dumps(
        [{"key": s["key"], "label": s["label"], "copy": bool(s.get("copy")), "cat": s.get("cat", s["key"])} for s in cfg["sources"]],
        ensure_ascii=False),))
    db.commit()
    db.execute("insert into search(search) values('optimize')")
    db.commit()
    db.close()
    os.replace(tmp, out_path)
    n_ocr = cache.execute("select count(*) from content where text_source='ocr' and length(text)>20").fetchone()[0]
    n_pdf = cache.execute("select count(*) from content where text_source='pdf'").fetchone()[0]
    n_err = cache.execute("select count(*) from content where error!=''").fetchone()[0]
    log(f"Fertig: {out_path}  |  Text aus PDF: {n_pdf}, per OCR: {n_ocr}, Fehler: {n_err}, Stücke: {len(pieces)}, Stücke in Heften: {n_parts[0]}")


if __name__ == "__main__":
    main()
