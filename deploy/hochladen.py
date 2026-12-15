# Notenmappe – © 2026 Helmut Seitz und Mitwirkende – AGPL-3.0-or-later, siehe LICENSE und NOTICE.md
"""Notenmappe auf den Webspace übertragen (nur geänderte Dateien).

Wohin und wie steht in deploy/ziel.local.json (legt "Einrichten.bat" an, Vorlage: ziel.sample.json):
    methode   "ssh"  – schnell (tar über ssh, SSH-Schlüssel nötig)
              "ftp"  – geht bei jedem Webspace (FTPS = verschlüsselt, Passwort)

Aufbau am Server (Zielordner, z. B. www/noten):
    *.php, *.js, vendor/ ...   App (aus public/)
    config.php                 erzeugt aus deploy/config.server.php + zugang.local.json + indexer/config.json
    _data/                     per .htaccess gesperrt
        files/<quelle>/...     Noten (aus data/files)
        thumbs/                Vorschaubilder
        index.db               Suchindex (vom PC)
        user.db                Mappen, Favoriten, Freigaben, Inhaltsverzeichnisse –
                               wird NUR beim ersten Mal hochgeladen (danach ist der Server führend),
                               außer mit --userdb
        uploads/               im Browser hochgeladene Noten (wird nie angefasst)
        sessions/              Anmeldungen

Aufruf:  python deploy/hochladen.py [--probe] [--userdb] [--ohne-loeschen]
"""
import argparse
import ftplib
import getpass
import html
import json
import os
import posixpath
import shlex
import socket
import sqlite3
import subprocess
import sys
import tarfile
import tempfile
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PUBLIC = ROOT / 'public'
DATA = ROOT / 'data'
DEPLOY = ROOT / 'deploy'
ZIEL_FILE = DEPLOY / 'ziel.local.json'
ZUGANG_FILE = DEPLOY / 'zugang.local.json'
INDEX_CFG = ROOT / 'indexer' / 'config.json'

CHUNK = 300 * 1024 * 1024                 # ssh: je tar-Paket ca. 300 MB
# Was am Server nie gelöscht/überschrieben wird
KEEP_PREFIX = ('_data/sessions/', '_data/user.db', '_data/uploads/')
SKIP_LOCAL = {'config.php', 'config.sample.php'}
DATA_HTACCESS = '# Daten nie direkt ausliefern – nur über file.php mit Anmeldung\nRequire all denied\n'


def fail(msg):
    sys.exit('\nFEHLER: ' + msg)


# ------------------------------------------------------------------ Einstellungen
def load_ziel():
    if not ZIEL_FILE.exists():
        fail(f'{ZIEL_FILE.relative_to(ROOT)} fehlt – bitte zuerst "Einrichten.bat" ausführen\n'
             '(oder deploy/ziel.sample.json als ziel.local.json kopieren und ausfüllen).')
    z = json.loads(ZIEL_FILE.read_text(encoding='utf-8-sig'))
    z.setdefault('methode', 'ftp')
    z['ordner'] = (z.get('ordner') or '').strip().strip('/')
    for k in ('host', 'benutzer'):
        if not z.get(k):
            fail(f'In {ZIEL_FILE.name} fehlt "{k}".')
    if z['methode'] not in ('ssh', 'ftp'):
        fail(f'methode muss "ssh" oder "ftp" sein, nicht "{z["methode"]}".')
    return z


def upload_sources():
    """Hauptordner (Quellen), deren Dateien in data/files liegen und hochgeladen werden."""
    if not INDEX_CFG.exists():
        return []
    cfg = json.loads(INDEX_CFG.read_text(encoding='utf-8-sig'))
    return [s['key'] for s in cfg.get('sources', []) if s.get('copy')]


def valid_hash(h):
    return isinstance(h, str) and (h.startswith('$2y$') or h.startswith('pbkdf2_sha256$'))


def server_config(ziel, sources, probe=False) -> Path:
    demo = ziel.get('demo')
    if demo:
        users = {}          # Demo: Besucher kommen ohne Anmeldung hinein (siehe demo() in public/lib.php)
    elif not ZUGANG_FILE.exists():
        if not probe:
            fail('Kein Zugang festgelegt – zuerst "Einrichten.bat" (oder "deploy\\Passwort setzen.bat") ausführen.')
        users = {'probe': 'x'}
    else:
        users = json.loads(ZUGANG_FILE.read_text(encoding='utf-8-sig'))
        if not users:
            fail('zugang.local.json enthält keinen Benutzer.')
        bad = [u for u, h in users.items() if not valid_hash(h)]
        if bad:
            fail(f'Ungültiger Passwort-Eintrag für {bad} – bitte "Einrichten.bat" erneut ausführen.')
    q = lambda s: "'" + str(s).replace('\\', '\\\\').replace("'", "\\'") + "'"
    php_users = '[\n' + ''.join(f'            {q(u)} => {q(h)},\n' for u, h in users.items()) + '        ]'
    php_src = '[\n' + ''.join(f"        {q(k)} => __DIR__ . {q('/_data/files/' + k)},\n" for k in sources) + '    ]'
    txt = (DEPLOY / 'config.server.php').read_text(encoding='utf-8')
    txt = (txt.replace('__USERS__', php_users).replace('__SOURCES__', php_src)
           .replace('__APP_NAME__', q(ziel.get('app_name') or 'Notenmappe')))
    if demo:
        demo = demo if isinstance(demo, dict) else {}
        links = ', '.join(f"['t' => {q(l['t'])}, 'u' => {q(l['u'])}]" for l in demo.get('links', []))
        tipps = ', '.join(q(t) for t in demo.get('tipps', []))
        txt = txt.replace("    'auth' => [", f"    'demo' => ['text' => {q(demo.get('text', ''))}, 'links' => [{links}], 'tipps' => [{tipps}]],\n    'auth' => [", 1)
    tmp = Path(tempfile.gettempdir()) / 'notenmappe_config_server.php'
    tmp.write_text(txt, encoding='utf-8', newline='\n')
    return tmp


def link_preview(ziel, bild: Path) -> Path:
    """Demo: index.html mit Bild und Text für die Link-Vorschau (Facebook, WhatsApp …).

    'vorschau' unter 'demo' in der Zieldatei: {"titel": …, "text": …, "bild": Pfad im Datenordner}"""
    v, url = ziel['demo']['vorschau'], ziel['url'].rstrip('/')
    tags = [f'<meta name="description" content="{html.escape(v["text"])}">']
    tags += [f'<meta property="og:{k}" content="{html.escape(str(w))}">' for k, w in (
        ('type', 'website'), ('locale', 'de_DE'), ('title', v['titel']), ('description', v['text']),
        ('url', url + '/'), ('image', url + '/vorschau.png'), ('image:width', 1200), ('image:height', 630),
        ('image:alt', v['titel']))]
    tags.append('<meta name="twitter:card" content="summary_large_image">')
    src = PUBLIC / 'index.html'
    txt = src.read_text(encoding='utf-8').replace('</title>', '</title>\n' + '\n'.join(tags), 1)
    tmp = Path(tempfile.gettempdir()) / 'notenmappe_index_demo.html'
    tmp.write_text(txt, encoding='utf-8', newline='\n')
    # feste Änderungszeit, damit nur bei echten Änderungen neu übertragen wird
    t = max(f.stat().st_mtime for f in (src, ZIEL_FILE, bild))
    os.utime(tmp, (t, t))
    return tmp


def checkpoint(db: Path):
    if db.exists():
        c = sqlite3.connect(db)
        try:
            c.execute('pragma wal_checkpoint(TRUNCATE)')
        finally:
            c.close()


def local_listing(ziel, with_userdb: bool, probe=False):
    """Server-Pfad -> lokaler Pfad"""
    m = {}
    for p in PUBLIC.rglob('*'):
        if p.is_file() and '__pycache__' not in p.parts:
            rel = p.relative_to(PUBLIC).as_posix()
            if rel not in SKIP_LOCAL:
                m[rel] = p
    sources = upload_sources()
    m['config.php'] = server_config(ziel, sources, probe)
    hta = DATA / '.htaccess'
    if not hta.exists():
        DATA.mkdir(exist_ok=True)
        hta.write_text(DATA_HTACCESS, encoding='utf-8', newline='\n')
    m['_data/.htaccess'] = hta
    for src in sources:
        base = DATA / 'files' / src
        for p in base.rglob('*'):
            if p.is_file():
                m[f'_data/files/{src}/' + p.relative_to(base).as_posix()] = p
    if (DATA / 'thumbs').exists():
        for p in (DATA / 'thumbs').rglob('*'):
            if p.is_file():
                m['_data/thumbs/' + p.relative_to(DATA / 'thumbs').as_posix()] = p
    if (DATA / 'index.db').exists():
        checkpoint(DATA / 'index.db')
        m['_data/index.db'] = DATA / 'index.db'
    # Zuordnung alt → neu für am PC umgewandelte Bilder (indexer/png_zu_jpg.py); der Server hängt damit Mappen usw. um
    if (DATA / 'png_umwandlung.json').exists():
        m['_data/umwandlung.json'] = DATA / 'png_umwandlung.json'
    # Demo: Ausgangsstand, auf den der Server jeden Tag zurücksetzt (user.db legt er daraus selbst an)
    if ziel.get('demo'):
        if isinstance(ziel['demo'], dict) and ziel['demo'].get('vorschau'):
            bild = DATA / ziel['demo']['vorschau']['bild']
            m['vorschau.png'] = bild
            m['index.html'] = link_preview(ziel, bild)
        if (DATA / 'user.demo.db').exists():
            checkpoint(DATA / 'user.demo.db')
            m['_data/user.demo.db'] = DATA / 'user.demo.db'
        # vorbereitete Kopien für personalisierte Beispiel-Freigaben
        if (DATA / 'uploads').exists():
            for p in (DATA / 'uploads').rglob('*'):
                if p.is_file():
                    m['_data/uploads/' + p.relative_to(DATA / 'uploads').as_posix()] = p
    elif with_userdb and (DATA / 'user.db').exists():
        checkpoint(DATA / 'user.db')
        m['_data/user.db'] = DATA / 'user.db'
    return m


# ------------------------------------------------------------------ SSH (tar über ssh)
class SshZiel:
    """Schnell: ein tar-Strom statt einzelner Dateien. Braucht SSH-Zugang mit Schlüssel."""
    keeps_mtime = True

    def __init__(self, z):
        self.remote = shlex.quote(z['ordner'] or '.')
        cmd = ['ssh', '-o', 'BatchMode=yes', '-o', 'ServerAliveInterval=30']
        if z.get('port'):
            cmd += ['-p', str(z['port'])]
        if z.get('schluessel'):
            cmd += ['-i', os.path.expanduser(z['schluessel']), '-o', 'IdentitiesOnly=yes']
        self.cmd = cmd + [f"{z['benutzer']}@{z['host']}"]

    def run(self, c, **kw):
        return subprocess.run(self.cmd + [c], **kw)

    def listing(self):
        r = self.run(f'mkdir -p {self.remote} && cd {self.remote} && find . -type f -printf "%P\\t%s\\t%T@\\n"',
                     capture_output=True)
        if r.returncode != 0:
            fail('SSH-Verbindung fehlgeschlagen: ' + r.stderr.decode('utf-8', 'replace'))
        out = {}
        for line in r.stdout.decode('utf-8', 'surrogateescape').splitlines():
            p, s, t = line.split('\t')
            out[p] = (int(s), float(t))
        return out

    def upload(self, items, total):
        done, t0 = 0, time.time()

        def send(batch):
            nonlocal done
            proc = subprocess.Popen(self.cmd + [f'tar -xf - -C {self.remote}'], stdin=subprocess.PIPE)
            with tarfile.open(fileobj=proc.stdin, mode='w|', format=tarfile.PAX_FORMAT) as tf:
                for rp, lp in batch:
                    ti = tf.gettarinfo(str(lp), arcname=rp + ('.new' if rp.endswith('.db') else ''))
                    ti.mode = 0o644
                    ti.uid = ti.gid = 0
                    ti.uname = ti.gname = ''
                    with open(lp, 'rb') as fh:
                        tf.addfile(ti, fh)
                    done += ti.size
            proc.stdin.close()
            if proc.wait() != 0:
                fail('Übertragung abgebrochen (tar/ssh-Fehler).')
            progress(done, total, t0)

        batch, size = [], 0
        for rp, lp in items:
            batch.append((rp, lp))
            size += lp.stat().st_size
            if size >= CHUNK:
                send(batch)
                batch, size = [], 0
        if batch:
            send(batch)
        dbs = [rp for rp, _ in items if rp.endswith('.db')]
        if dbs:
            c = ' && '.join(f'mv -f {shlex.quote(d + ".new")} {shlex.quote(d)}' for d in dbs)
            self.run(f'cd {self.remote} && {c}', check=True)

    def fetch(self, rp, dest) -> bool:
        """Datei vom Server holen (False, wenn es sie nicht gibt)."""
        with open(dest, 'wb') as fh:
            r = subprocess.run(self.cmd + [f'cat {self.remote}/{shlex.quote(rp)} 2>/dev/null'], stdout=fh)
        return r.returncode == 0

    def delete(self, paths):
        payload = '\0'.join(paths).encode('utf-8', 'surrogateescape')
        self.run(f'cd {self.remote} && xargs -0 rm -f --', input=payload, check=True)
        self.run(f'cd {self.remote} && find _data/files _data/thumbs -type d -empty -delete 2>/dev/null; true')

    def close(self):
        pass


# ------------------------------------------------------------------ FTP / FTPS
class _TLS(ftplib.FTP_TLS):
    """FTPS, das die TLS-Sitzung für die Datenverbindung wiederverwendet (verlangen viele Server)."""

    def ntransfercmd(self, cmd, rest=None):
        conn, size = ftplib.FTP.ntransfercmd(self, cmd, rest)
        if self._prot_p:
            conn = self.context.wrap_socket(conn, server_hostname=self.host, session=self.sock.session)
        return conn, size


class FtpZiel:
    """Geht bei praktisch jedem Webspace. Langsamer als SSH (Datei für Datei).
    Der Server kennt die Änderungszeit der Dateien nicht – darum merkt sich das Skript in
    deploy/stand.<host>.local.json, was schon oben ist."""
    keeps_mtime = False

    def __init__(self, z):
        self.z = z
        self.base = '/' + z['ordner'] if z['ordner'] else ''
        self.tls = z.get('tls', True)
        self.pw = z.get('passwort') or os.environ.get('NM_FTP_PASSWORT') or ''
        if not self.pw:
            self.pw = getpass.getpass(f"FTP-Passwort für {z['benutzer']}@{z['host']}: ")
        self.state_file = DEPLOY / f"stand.{z['host']}.local.json"
        self.state = json.loads(self.state_file.read_text(encoding='utf-8')) if self.state_file.exists() else {}
        self.dirs = set()
        self.ftp = None
        self.connect()

    def connect(self):
        z = self.z
        try:
            f = _TLS(timeout=120) if self.tls else ftplib.FTP(timeout=120)
            f.connect(z['host'], int(z.get('port') or 21))
            f.login(z['benutzer'], self.pw)
            if self.tls:
                f.prot_p()
        except ftplib.error_perm as e:
            fail(f'FTP-Anmeldung abgelehnt: {e}')
        except (OSError, ftplib.Error) as e:
            hint = ' (Server kann evtl. kein FTPS – in ziel.local.json "tls": false versuchen, nur wenn nötig)' if self.tls else ''
            fail(f'FTP-Verbindung zu {z["host"]} fehlgeschlagen: {e}{hint}')
        f.encoding = 'utf-8'
        try:
            f.sendcmd('OPTS UTF8 ON')
        except ftplib.Error:
            pass
        self.ftp = f

    def retry(self, fn, *a):
        try:
            return fn(*a)
        except (OSError, EOFError, ftplib.error_temp, ftplib.error_reply):
            try:
                self.ftp.close()
            except Exception:
                pass
            time.sleep(2)
            self.connect()
            return fn(*a)

    def p(self, rel):
        return f'{self.base}/{rel}' if rel else (self.base or '/')

    def ensure_dir(self, rel):
        if not rel or rel in self.dirs:
            return
        self.ensure_dir(posixpath.dirname(rel))
        try:
            self.ftp.mkd(self.p(rel))
        except ftplib.error_perm:
            pass   # gibt es schon
        self.dirs.add(rel)

    def listing(self):
        if self.base:
            self.ensure_dir_abs()
        out = {}
        try:
            self._walk('', out)
        except ftplib.error_perm as e:
            fail(f'Der FTP-Server kann kein MLSD (Dateiliste): {e}')
        # Stand nur für Dateien, die es oben noch gibt
        self.state = {k: v for k, v in self.state.items() if k in out}
        return out

    def ensure_dir_abs(self):
        parts = self.z['ordner'].split('/')
        for i in range(1, len(parts) + 1):
            try:
                self.ftp.mkd('/' + '/'.join(parts[:i]))
            except ftplib.error_perm:
                pass

    def _walk(self, rel, out):
        self.dirs.add(rel)
        for name, facts in self.retry(lambda: list(self.ftp.mlsd(self.p(rel), facts=['type', 'size']))):
            if name in ('.', '..'):
                continue
            sub = f'{rel}/{name}' if rel else name
            t = facts.get('type', '').lower()
            if t == 'dir':
                if (sub + '/').startswith(('_data/sessions/', '_data/uploads/')):
                    continue
                self._walk(sub, out)
            elif t == 'file':
                out[sub] = (int(facts.get('size', -1)), None)

    def changed(self, rp, lp, remote):
        st = lp.stat()
        r = remote.get(rp)
        if r is None or r[0] != st.st_size:
            return True
        s = self.state.get(rp)
        if s is None:   # gleiche Größe, aber unbekannt (z. B. anderer PC) → als aktuell übernehmen
            self.state[rp] = [st.st_size, st.st_mtime]
            return False
        return s[0] != st.st_size or abs(s[1] - st.st_mtime) > 2

    def save_state(self):
        self.state_file.write_text(json.dumps(self.state, ensure_ascii=False), encoding='utf-8')

    def _put(self, rp, lp):
        self.ensure_dir(posixpath.dirname(rp))
        with open(lp, 'rb') as fh:
            self.ftp.storbinary(f'STOR {self.p(rp)}', fh, blocksize=256 * 1024)

    def upload(self, items, total):
        done, t0, last = 0, time.time(), 0.0
        for i, (rp, lp) in enumerate(items, 1):
            st = lp.stat()
            target = rp + '.new' if rp.endswith('.db') else rp
            self.retry(self._put, target, lp)
            if target != rp:   # Datenbank erst austauschen, wenn sie vollständig oben ist
                try:
                    self.ftp.delete(self.p(rp))
                except ftplib.error_perm:
                    pass
                self.retry(self.ftp.rename, self.p(target), self.p(rp))
            if rp != 'config.php':
                self.state[rp] = [st.st_size, st.st_mtime]
            done += st.st_size
            if time.time() - last > 5 or i == len(items):
                progress(done, total, t0, f'{i}/{len(items)} Dateien')
                last = time.time()
                self.save_state()
        self.save_state()

    def fetch(self, rp, dest) -> bool:
        """Datei vom Server holen (False, wenn es sie nicht gibt)."""
        def get():
            with open(dest, 'wb') as fh:
                self.ftp.retrbinary(f'RETR {self.p(rp)}', fh.write, blocksize=256 * 1024)
        try:
            self.retry(get)
            return True
        except ftplib.error_perm:
            return False

    def delete(self, paths):
        dirs = set()
        for rp in paths:
            try:
                self.retry(self.ftp.delete, self.p(rp))
            except ftplib.error_perm:
                pass
            self.state.pop(rp, None)
            d = posixpath.dirname(rp)
            while d.startswith(('_data/files/', '_data/thumbs/')):
                dirs.add(d)
                d = posixpath.dirname(d)
        for d in sorted(dirs, key=lambda x: -x.count('/')):   # leere Ordner, tiefste zuerst
            try:
                self.ftp.rmd(self.p(d))
            except ftplib.error_perm:
                pass   # nicht leer
        self.save_state()

    def close(self):
        try:
            self.ftp.quit()
        except Exception:
            pass


def progress(done, total, t0, extra=''):
    el = time.time() - t0
    rate = done / el / 1e6 if el else 0
    print(f'  {done / 1e6:,.0f} / {total / 1e6:,.0f} MB  ({rate:.1f} MB/s)  {extra}', flush=True)


# ------------------------------------------------------------------ Ablauf
def main():
    sys.stdout.reconfigure(encoding='utf-8', errors='replace')
    ap = argparse.ArgumentParser(description='Notenmappe auf den Webspace übertragen')
    ap.add_argument('--probe', action='store_true', help='nur anzeigen, nichts übertragen')
    ap.add_argument('--userdb', action='store_true', help='user.db vom PC überschreibt die am Server')
    ap.add_argument('--ohne-loeschen', action='store_true', help='am Server nichts löschen')
    ap.add_argument('--ziel', metavar='NAME', help='anderes Ziel aus deploy/ziel.NAME.local.json, z. B. eine Demo '
                    '(dort "daten": Ordner mit index.db, files, thumbs und config.json statt data/)')
    a = ap.parse_args()
    if a.ziel:
        global ZIEL_FILE, DATA, INDEX_CFG
        ZIEL_FILE = DEPLOY / f'ziel.{a.ziel}.local.json'

    z = load_ziel()
    if z.get('daten'):
        DATA = (ROOT / z['daten']).resolve()
        INDEX_CFG = DATA / 'config.json'
        if not DATA.is_dir():
            fail(f'Der Ordner {DATA} fehlt ("daten" in {ZIEL_FILE.name}).')
    if not upload_sources():
        print('Hinweis: Keine Sammlung eingelesen (indexer/config.json fehlt oder leer) – es wird nur die App übertragen.\n'
              '         Noten können dann im Browser hochgeladen werden.')
    print(f"Verbinde ({z['methode'].upper()}) mit {z['host']} …")
    t = SshZiel(z) if z['methode'] == 'ssh' else FtpZiel(z)
    try:
        print('Lese Dateiliste vom Server …')
        remote = t.listing()
        first = '_data/user.db' not in remote
        local = local_listing(z, a.userdb or first, a.probe)

        changed = []
        for rp, lp in local.items():
            if t.keeps_mtime:
                st = lp.stat()
                r = remote.get(rp)
                if r is None or r[0] != st.st_size or abs(r[1] - st.st_mtime) > 2:
                    changed.append((rp, lp))
            elif rp == 'config.php' or t.changed(rp, lp, remote):
                changed.append((rp, lp))
        # Datenbanken zuletzt, damit der neue Index erst gilt, wenn alle Dateien da sind
        changed.sort(key=lambda x: (x[0].endswith('.db'), x[0]))
        stale = [rp for rp in remote
                 if rp not in local and not rp.startswith(KEEP_PREFIX) and not rp.endswith('.db.new')]

        total = sum(lp.stat().st_size for _, lp in changed)
        print(f'Neu/geändert: {len(changed)} Dateien, {total / 1e6:,.0f} MB')
        print(f'Am Server überflüssig: {len(stale)} Dateien' + (' (bleiben)' if a.ohne_loeschen else ''))
        if first:
            print('user.db fehlt am Server – Ersteinrichtung, wird diesmal mit hochgeladen (falls vorhanden).')
        if a.probe:
            for rp, _ in changed[:20]:
                print('  +', rp)
            for rp in stale[:20]:
                print('  -', rp)
            if isinstance(t, FtpZiel):
                t.save_state()
            return

        if changed:
            t.upload(changed, total)
        if stale and not a.ohne_loeschen:
            print('Lösche überflüssige Dateien am Server …')
            t.delete(stale)
    finally:
        t.close()
    print('Fertig: ' + (z.get('url') or z['host']))


if __name__ == '__main__':
    try:
        main()
    except KeyboardInterrupt:
        sys.exit('\nAbgebrochen. Einfach erneut starten – es geht dort weiter, wo es aufgehört hat.')
    except socket.timeout:
        sys.exit('\nZeitüberschreitung der Verbindung. Einfach erneut starten – bereits Übertragenes bleibt.')
