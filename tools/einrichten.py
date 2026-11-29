# Notenmappe – © 2026 Helmut Seitz und Mitwirkende – AGPL-3.0-or-later, siehe LICENSE und NOTICE.md
"""Notenmappe – Ersteinrichtung (Assistent).

Start:  "Einrichten.bat" doppelklicken  (oder:  py -3 tools/einrichten.py)
        einzelner Schritt:  py -3 tools/einrichten.py --nur werkzeuge|sammlung|zugang|webspace

Fragt Schritt für Schritt ab und legt an:
  1. .venv + Python-Pakete          (zum Einlesen der Sammlung: PDF-Text, Vorschaubilder, Texterkennung)
  2. indexer/config.json            welche Ordner deiner Sammlung eingelesen werden (Hauptordner)
  3. deploy/zugang.local.json       Benutzername + Passwort für die Anmeldung (nur als Hash)
  4. deploy/ziel.local.json         Webspace: FTP- oder SSH-Zugang, Zielordner, Adresse

Erneut starten ist jederzeit möglich: Vorhandenes wird angezeigt, Enter behält es.
Nur Python-Standardbibliothek – läuft auch, bevor irgendetwas installiert ist.
"""
import base64
import ftplib
import getpass
import hashlib
import json
import os
import re
import secrets
import subprocess
import sys
import unicodedata
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
VENV = ROOT / '.venv'
INDEX_CFG = ROOT / 'indexer' / 'config.json'
ZUGANG = ROOT / 'deploy' / 'zugang.local.json'
ZIEL = ROOT / 'deploy' / 'ziel.local.json'
VIDEO_EXT = {'.mp4', '.mov', '.m4v', '.webm', '.avi', '.mkv'}
RESERVED_KEYS = {'up'}   # 'up' = im Browser hochgeladene Noten
PBKDF2_ROUNDS = 300_000


# ------------------------------------------------------------------ Eingabe-Helfer
def title(t):
    print('\n' + '=' * 70 + f'\n  {t}\n' + '=' * 70)


def ask(q, default=''):
    s = input(f'{q}' + (f' [{default}]' if default else '') + ': ').strip()
    return s or default


def yes(q, default=True):
    s = input(f"{q} [{'J/n' if default else 'j/N'}]: ").strip().lower()
    return default if not s else s.startswith(('j', 'y'))


def choose_folder(q, default=''):
    """Ordner wählen – per Fenster, wenn möglich, sonst eintippen."""
    print(q)
    try:
        import tkinter
        from tkinter import filedialog
        root = tkinter.Tk()
        root.withdraw()
        root.attributes('-topmost', True)
        p = filedialog.askdirectory(title=q, initialdir=default or str(Path.home()), mustexist=True)
        root.destroy()
        if p:
            print('  →', os.path.normpath(p))
            return os.path.normpath(p)
    except Exception:
        pass
    while True:
        p = ask('  Pfad eingeben (z. B. C:\\Users\\ich\\OneDrive\\Noten)', default).strip('"')
        if not p:
            return ''
        if os.path.isdir(p):
            return os.path.normpath(p)
        print('  Diesen Ordner gibt es nicht – bitte nochmal.')


def slug(s, taken):
    s = unicodedata.normalize('NFKD', s.lower().replace('ß', 'ss'))
    s = re.sub(r'[^a-z0-9]+', '', ''.join(c for c in s if not unicodedata.combining(c)))[:16] or 'ordner'
    k, i = s, 2
    while k in taken or k in RESERVED_KEYS:
        k, i = f'{s}{i}', i + 1
    taken.add(k)
    return k


def load(p):
    try:
        return json.loads(p.read_text(encoding='utf-8-sig'))
    except (OSError, ValueError):
        return None


def save(p, data):
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(json.dumps(data, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    print(f'  ✓ gespeichert: {p.relative_to(ROOT)}')


# ------------------------------------------------------------------ 1. Python-Pakete
def step_venv():
    title('Schritt 1 von 4: Werkzeuge installieren')
    py = VENV / ('Scripts/python.exe' if os.name == 'nt' else 'bin/python')
    if py.exists() and not yes('Werkzeuge sind schon installiert. Trotzdem aktualisieren?', False):
        return
    print('Das dauert beim ersten Mal 1–3 Minuten (Download ca. 50 MB) …')
    if not py.exists():
        subprocess.run([sys.executable, '-m', 'venv', str(VENV)], check=True)
    r = subprocess.run([str(py), '-m', 'pip', 'install', '--upgrade', '-q', '-r', str(ROOT / 'requirements.txt')])
    if r.returncode != 0:
        print('  ! Installation fehlgeschlagen – Internetverbindung prüfen und Einrichten erneut starten.')
        sys.exit(1)
    print('  ✓ Werkzeuge installiert')


# ------------------------------------------------------------------ 2. Sammlung
def count_kinds(folder, limit=4000):
    n = vids = 0
    for _, _, files in os.walk(folder):
        for f in files:
            n += 1
            vids += os.path.splitext(f)[1].lower() in VIDEO_EXT
            if n >= limit:
                return n, vids
    return n, vids


def step_sammlung():
    title('Schritt 2 von 4: Deine Notensammlung auf dem PC')
    cfg = load(INDEX_CFG)
    if cfg and cfg.get('sources'):
        print('Bisher eingetragen:')
        for s in cfg['sources']:
            print(f"  • {s['label']:<20} {s['path']}" + ('' if s.get('copy') else '   (nur am PC, wird nicht hochgeladen)'))
        if not yes('Neu festlegen?', False):
            return
    print('''
So wird deine Sammlung übernommen:
  • Du wählst den Ordner, in dem deine Noten liegen (z. B. auf OneDrive oder im Dokumente-Ordner).
  • Jeder Unterordner darin wird ein HAUPTORDNER in der App, z. B. „Griffschrift“, „Noten“, „Liedtexte“.
    Achtung: Jeder Hauptordner wird zugleich ein Suchbegriff/Filter (Filter-Knopf oben in der App).
  • Tiefere Ordner (z. B. Griffschrift\\Walzer) bleiben als Unterordner erhalten.
  • Deine Originale werden NIE verändert – das Einlesen arbeitet mit einer Kopie (Ordner data\\files).
''')
    root = choose_folder('Ordner deiner Sammlung wählen …')
    if not root:
        print('  Übersprungen – du kannst Noten auch später im Browser hochladen.')
        if not INDEX_CFG.exists():
            save(INDEX_CFG, base_cfg([]))
        return
    subs = sorted([d for d in os.scandir(root) if d.is_dir() and not d.name.startswith(('.', '~'))],
                  key=lambda d: d.name.lower())
    loose = [f for f in os.scandir(root) if f.is_file()]
    if subs and yes(f'{len(subs)} Unterordner gefunden ({", ".join(d.name for d in subs[:6])}{" …" if len(subs) > 6 else ""}).\n'
                    'Soll jeder davon ein eigener Hauptordner werden?'):
        cands = [(d.name, d.path) for d in subs]
        if loose:
            print(f'  Hinweis: {len(loose)} Dateien liegen direkt in {root} – diese werden nicht eingelesen.\n'
                  '           Am besten in einen Unterordner verschieben und Einrichten erneut starten.')
    else:
        cands = [(os.path.basename(root) or 'Noten', root)]

    taken, sources = set(), []
    print('\nJetzt kurz je Hauptordner (Enter übernimmt den Vorschlag):')
    for name, path in cands:
        n, vids = count_kinds(path)
        print(f'\n  📁 {name}  ({n}{"+" if n >= 4000 else ""} Dateien)')
        if not yes('     übernehmen?'):
            continue
        label = ask('     Name in der App', name)
        is_video = n and vids / n > 0.5
        copy = True
        if is_video:
            copy = not yes('     Das sind überwiegend Videos (sehr groß). Nur am PC anzeigen, nicht hochladen?')
        inst = ask('     Instrument für alle Stücke darin (z. B. Steirische, Gitarre, Gesang – Enter = automatisch)', '')
        s = {'key': slug(label, taken), 'label': label, 'path': path, 'copy': copy}
        if inst:
            s['instrument'] = inst
        sources.append(s)
    if not sources:
        print('  Kein Hauptordner gewählt.')
    save(INDEX_CFG, base_cfg(sources))
    print('  Später ändern: Einrichten erneut starten oder indexer\\config.json bearbeiten '
          '(Vorlage mit allen Möglichkeiten: indexer\\config.sample.json).')


def base_cfg(sources):
    return {'sources': sources, 'library': '../data/files', 'thumbs': '../data/thumbs',
            'cache': '../data/cache.db', 'db': '../data/index.db', 'ocr': os.name == 'nt', 'ocr_max_pages': 3}


# ------------------------------------------------------------------ 3. Anmeldung
def pbkdf2(pw):
    salt = secrets.token_bytes(16)
    h = hashlib.pbkdf2_hmac('sha256', pw.encode('utf-8'), salt, PBKDF2_ROUNDS, 32)
    return f'pbkdf2_sha256${PBKDF2_ROUNDS}${base64.b64encode(salt).decode()}${base64.b64encode(h).decode()}'


def step_zugang():
    title('Schritt 3 von 4: Deine Anmeldung in der App')
    users = load(ZUGANG) or {}
    if users:
        print('Vorhandene Benutzer: ' + ', '.join(users))
        if not yes('Einen Benutzer hinzufügen oder ein Passwort ändern?', False):
            return
    else:
        print('Mit diesem Namen und Passwort meldest du dich in der Notenmappe an.\n'
              'Der erste Benutzer ist der Besitzer (Verwalter). Mitspieler legst du später in der App an.')
    while True:
        name = ask('Benutzername (z. B. dein Vorname)')
        if name and not re.search(r'[\x00-\x1f\'"\\]', name):
            break
        print('  Bitte einen Namen ohne Anführungszeichen/Backslash.')
    while True:
        p1 = getpass.getpass('Passwort (mind. 8 Zeichen, wird nicht angezeigt): ')
        if len(p1) < 8:
            print('  Zu kurz.')
            continue
        if getpass.getpass('Passwort wiederholen: ') != p1:
            print('  Stimmt nicht überein.')
            continue
        break
    # Besitzer = erster Eintrag → neuen Namen hinten anhängen, bestehende Reihenfolge behalten
    users[name] = pbkdf2(p1)
    save(ZUGANG, users)


# ------------------------------------------------------------------ 4. Webspace
def test_ftp(z, pw):
    try:
        sys.path.insert(0, str(ROOT / 'deploy'))
        from hochladen import _TLS   # FTPS mit TLS-Sitzung auch für die Datenverbindung
        f = _TLS(timeout=30) if z.get('tls', True) else ftplib.FTP(timeout=30)
        f.connect(z['host'], int(z.get('port') or 21))
        f.login(z['benutzer'], pw)
        if z.get('tls', True):
            f.prot_p()
        f.voidcmd('NOOP')
        try:
            list(f.mlsd('/' + z['ordner'] if z['ordner'] else '/'))
            where = 'Zielordner vorhanden'
        except ftplib.error_perm:
            where = 'Zielordner wird beim ersten Hochladen angelegt'
        f.quit()
        return True, where
    except Exception as e:   # noqa: BLE001 – dem Benutzer die Meldung zeigen
        return False, str(e)


def test_ssh(z):
    cmd = ['ssh', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=20']
    if z.get('port'):
        cmd += ['-p', str(z['port'])]
    if z.get('schluessel'):
        cmd += ['-i', os.path.expanduser(z['schluessel']), '-o', 'IdentitiesOnly=yes']
    try:
        r = subprocess.run(cmd + [f"{z['benutzer']}@{z['host']}", 'command -v tar find >/dev/null && echo ok'],
                           capture_output=True, text=True, timeout=60)
    except (OSError, subprocess.TimeoutExpired) as e:
        return False, str(e)
    return ('ok' in r.stdout), (r.stderr.strip() or r.stdout.strip() or 'tar/find fehlt am Server')


def step_ziel():
    title('Schritt 4 von 4: Dein Webspace')
    z = load(ZIEL) or {}
    if z.get('host'):
        print(f"Bisher: {z.get('methode', 'ftp').upper()} {z.get('benutzer')}@{z['host']} → Ordner „{z.get('ordner', '')}“, {z.get('url', '')}")
        if not yes('Ändern?', False):
            return
    print('''
Die Zugangsdaten findest du im Kundenbereich deines Webspace-Anbieters (oft unter „FTP-Zugänge“).
Tipp: Lege dort eine Subdomain an (z. B. noten.meine-domain.de) mit eigenem Ordner (z. B. „noten“)
und aktiviere ein SSL-Zertifikat (Let's Encrypt). Mehr dazu in docs\\ERSTEINRICHTUNG.md.
''')
    url = ask('Adresse der Notenmappe im Browser', z.get('url', 'https://noten.meine-domain.de'))
    if not url.startswith('http'):
        url = 'https://' + url
    methode = 'ssh' if ask('Verbindung: 1 = FTP (geht immer), 2 = SSH mit Schlüssel (schneller, für Kenner)',
                           '2' if z.get('methode') == 'ssh' else '1') == '2' else 'ftp'
    host = ask('Server (z. B. ftp.mein-anbieter.de)', z.get('host', ''))
    user = ask('Benutzername', z.get('benutzer', ''))
    print('Zielordner auf dem Server, relativ zum Start-Ordner des Zugangs (dort, wo die Subdomain hinzeigt).')
    ordner = ask('Zielordner (leer = direkt im Start-Ordner)', z.get('ordner', 'noten')).strip('/')
    nz = {'url': url.rstrip('/'), 'app_name': z.get('app_name', 'Notenmappe'), 'methode': methode,
          'host': host, 'benutzer': user, 'ordner': ordner}
    if methode == 'ftp':
        nz['tls'] = yes('Verschlüsselt (FTPS)? Nur „nein“, wenn der Anbieter das nicht kann', z.get('tls', True))
        port = ask('Port', str(z.get('port', 21)))
        nz['port'] = int(port) if port.isdigit() else 21
        pw = getpass.getpass('FTP-Passwort (für den Test; wird nicht angezeigt): ')
        nz['passwort'] = pw if yes('Passwort auf diesem PC speichern? (sonst wird bei jedem Hochladen gefragt)', False) else ''
        print('Teste Verbindung …')
        ok, msg = test_ftp(nz, pw)
    else:
        nz['schluessel'] = ask('SSH-Schlüssel-Datei', z.get('schluessel', '~/.ssh/id_ed25519'))
        p = ask('Port', str(z.get('port', 22)))
        if p.isdigit() and p != '22':
            nz['port'] = int(p)
        print('Teste Verbindung …')
        ok, msg = test_ssh(nz)
    print(('  ✓ Verbindung klappt – ' if ok else '  ! Verbindung fehlgeschlagen: ') + msg)
    if ok or yes('Trotzdem speichern?', False):
        save(ZIEL, nz)


# ------------------------------------------------------------------ Ablauf
def main():
    if sys.version_info < (3, 10):
        sys.exit('Bitte Python 3.10 oder neuer installieren (python.org).')
    try:
        sys.stdout.reconfigure(encoding='utf-8')
    except Exception:
        pass
    steps = {'werkzeuge': step_venv, 'sammlung': step_sammlung, 'zugang': step_zugang, 'webspace': step_ziel}
    if len(sys.argv) > 2 and sys.argv[1] == '--nur' and sys.argv[2] in steps:
        steps[sys.argv[2]]()   # z. B. „Passwort setzen.bat“ = --nur zugang
        return
    print('Notenmappe – Ersteinrichtung\nAbbrechen jederzeit mit Strg+C. Erneut starten geht immer.')
    for fn in steps.values():
        fn()
    title('Fertig!')
    print('''So geht es weiter:
  1. „Index aktualisieren.bat“ – liest deine Noten ein (beim ersten Mal je nach Menge
     10 Minuten bis einige Stunden; später nur noch Geändertes, meist Sekunden).
  2. „Webspace aktualisieren.bat“ – überträgt App und Noten auf den Webspace
     (beim ersten Mal alles, danach nur Neues). Unterbrechen und neu starten ist kein Problem.
  3. Im Browser die Adresse öffnen, anmelden – fertig. Am Handy: „Zum Home-Bildschirm“.
Ausführlich: docs\\ERSTEINRICHTUNG.md''')


if __name__ == '__main__':
    try:
        main()
    except KeyboardInterrupt:
        print('\nAbgebrochen.')
