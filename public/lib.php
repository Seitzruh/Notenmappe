<?php
// Notenmappe – © 2026 Helmut Seitz und Mitwirkende – AGPL-3.0-or-later, siehe LICENSE und NOTICE.md
declare(strict_types=1);

// Inhalte (Stücke, Vorschaubilder, Listen) sollen in keiner Suchmaschine auftauchen – auch nicht über Freigabe-Links.
if (PHP_SAPI !== 'cli' && !headers_sent()) header('X-Robots-Tag: noindex, nofollow');

function cfg(?string $key = null)
{
    static $c = null;
    if ($c === null) {
        $f = getenv('NM_CONFIG') ?: __DIR__ . '/config.php';   // NM_CONFIG: andere Konfiguration (z. B. zum Testen)
        if (!is_file($f)) {
            http_response_code(500);
            exit('config.php fehlt – bitte config.sample.php kopieren und anpassen.');
        }
        $c = require $f;
    }
    return $key === null ? $c : ($c[$key] ?? null);
}

function idx(): PDO
{
    static $db = null;
    if ($db === null) {
        $path = cfg('index_db');
        if (!is_file($path)) {
            // neue Installation: ohne Index-Skript starten (Noten werden im Browser hochgeladen)
            try { create_empty_index($path); } catch (Throwable $e) {
                json_out(['error' => 'Index fehlt und kann nicht angelegt werden: ' . $e->getMessage()], 503);
            }
        }
        $db = new PDO('sqlite:' . $path, null, null, [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]);
        $db->setAttribute(PDO::ATTR_DEFAULT_FETCH_MODE, PDO::FETCH_ASSOC);
        // in der App verschobene/umbenannte Ordner und Stücke auf einen neuen Index vom PC anwenden (ordnen.php)
        try { fs_sync(); } catch (Throwable $e) { error_log('fs_sync: ' . $e->getMessage()); }
    }
    return $db;
}

/** Leerer Index für neue Installationen ohne Index-Skript (nur Hochladen im Browser) */
function create_empty_index(string $path): void
{
    @mkdir(dirname($path), 0775, true);
    $db = new PDO('sqlite:' . $path, null, null, [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]);
    $db->exec("
    create table if not exists files(id integer primary key, uid text unique, src text, label text, relpath text,
        folder text, name text, title text, ext text, kind text, size int, mtime int, sha1 text,
        pages int, width int, height int, meta_title text, meta_author text, meta_subject text,
        meta_keywords text, text text, text_source text, dance text, tags text, piece text,
        thumb int, dup int, copy int, variant text, instrument text,
        key text, parent text, page_from int, page_to int, part_src text, cat text);
    create index if not exists files_sha1 on files(sha1);
    create index if not exists files_piece on files(piece);
    create index if not exists files_parent on files(parent);
    create table if not exists folders(path text primary key, src text, name text, parent text, depth int, n int);
    create table if not exists pieces(key text primary key, title text, n int, kinds text);
    create table if not exists pagetext(sha1 text, page int, text text, head text, primary key(sha1, page));
    create table if not exists meta(key text primary key, value text);
    create virtual table if not exists search using fts5(title, path, meta, body, tokenize='trigram');
    insert or ignore into meta values('sources', '[]');
    ");
}

/**
 * Demo-Betrieb (in config.php: 'demo' => ['text' => 'Hinweis im Band oben']):
 * Jeder Besucher ist ohne Anmeldung der Benutzer „gast“ – er darf ansehen, Mappen anlegen, bewerten, freigeben und
 * hochladen, aber sonst nichts ändern oder löschen (siehe DEMO_ACTIONS in api.php). Hochgeladenes sieht nur der Besucher
 * selbst (Cookie, siehe demo_visitor) und wer einen Freigabe-Link dazu hat. Einmal am Tag wird alles zurückgesetzt.
 */
function demo(): bool
{
    return (bool)cfg('demo');
}

const DEMO_USER = 'gast';
const DEMO_OWNER = 'besitzer';
/** Demo: so viel darf ein Besucher hochladen, so viel alle zusammen (bis zum nächsten Zurücksetzen) */
const DEMO_UP_VISITOR = 30 * 1048576;
const DEMO_UP_TOTAL = 300 * 1048576;

/** Demo: Kennung des Besuchers (Cookie), damit jeder nur seine eigenen Uploads sieht */
function demo_visitor(): string
{
    static $id = null;
    if ($id !== null) return $id;
    $c = (string)($_COOKIE['nm_demo'] ?? '');
    if (!preg_match('/^[0-9a-f]{32}$/', $c)) {
        $c = bin2hex(random_bytes(16));
        if (PHP_SAPI !== 'cli' && !headers_sent()) setcookie('nm_demo', $c, ['expires' => time() + 30 * 86400, 'path' => '/',
            'secure' => !empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off', 'httponly' => true, 'samesite' => 'Lax']);
    }
    return $id = $c;
}

/** Wem eine hochgeladene Datei gehört (uploads.user): Benutzerschlüssel, in der Demo der einzelne Besucher */
function upload_key(): string
{
    return demo() ? 'gast:' . demo_visitor() : ukey();
}

/**
 * Demo: einmal am Tag (beim ersten Aufruf) den Ausgangsstand user.demo.db über user.db legen –
 * auch dann, wenn ein neuer Ausgangsstand hochgeladen wurde. Braucht kein cron.
 */
function demo_reset(string $path): void
{
    $tpl = dirname($path) . '/user.demo.db';
    if (!is_file($tpl)) return;
    $mark = $path . '.tag';
    $want = date('Y-m-d') . ' ' . filemtime($tpl);
    if (is_file($path) && @file_get_contents($mark) === $want) return;
    $lock = @fopen($mark . '.lock', 'c');
    if (!$lock || !flock($lock, LOCK_EX)) return;
    clearstatcache();
    if (!is_file($path) || @file_get_contents($mark) !== $want) {
        if (@copy($tpl, $path . '.neu')) {
            foreach (['-wal', '-shm'] as $x) @unlink($path . $x);
            rename($path . '.neu', $path);
            file_put_contents($mark, $want);
            demo_purge_uploads($path, $tpl);
        }
    }
    flock($lock, LOCK_UN);
    fclose($lock);
}

/** Demo, beim Zurücksetzen: alles Hochgeladene und alle gestempelten Kopien löschen – außer was der Ausgangsstand braucht */
function demo_purge_uploads(string $path, string $tpl): void
{
    $base = (string)(cfg('upload_dir') ?? (dirname($path) . '/uploads'));
    if (!is_dir($base)) return;
    try {
        $T = new PDO('sqlite:' . $tpl);
        $pids = array_flip(array_filter($T->query("select pid from shares where coalesce(pid, '') != ''")->fetchAll(PDO::FETCH_COLUMN)));
        $keep = [];
        foreach ($T->query('select sha1, ext from uploads')->fetchAll() as $u) {
            $keep[substr($u['sha1'], 0, 2) . '/' . $u['sha1'] . $u['ext']] = 1;
            $keep['thumbs/' . $u['sha1'] . '.jpg'] = 1;
        }
        $T = null;
    } catch (Throwable $e) {
        error_log('demo_purge_uploads: ' . $e->getMessage());
        return;   // im Zweifel nichts löschen
    }
    foreach (scandir($base) ?: [] as $d) {
        if ($d === '.' || $d === '..' || !is_dir("$base/$d")) continue;
        foreach (scandir("$base/$d") ?: [] as $n) {
            if ($n === '.' || $n === '..') continue;
            $p = "$base/$d/$n";
            if ($d === 'stamped') {
                if (isset($pids[$n]) || !is_dir($p)) continue;
                foreach (glob("$p/*") ?: [] as $f) if (is_file($f)) @unlink($f);
                @rmdir($p);
            } elseif (is_file($p) && !isset($keep["$d/$n"])) {
                @unlink($p);
            }
        }
    }
}

function udb(): PDO
{
    static $db = null;
    if ($db === null) {
        $path = cfg('user_db');
        if (demo()) demo_reset($path);
        $db = new PDO('sqlite:' . $path, null, null, [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]);
        $db->setAttribute(PDO::ATTR_DEFAULT_FETCH_MODE, PDO::FETCH_ASSOC);
        $db->exec('PRAGMA journal_mode=WAL');
        $db->exec("
        create table if not exists lists(id integer primary key, name text not null, pos int default 0,
            created text default current_timestamp, updated text default current_timestamp);
        create table if not exists list_items(id integer primary key, list_id int not null, uid text not null,
            sha1 text, title text, pos int default 0, star int default 0, done int default 0, note text default '',
            added text default current_timestamp);
        create index if not exists li_list on list_items(list_id, pos);
        create table if not exists stars(uid text primary key, sha1 text, added text default current_timestamp);
        create table if not exists recent(uid text primary key, sha1 text, opened text);
        create table if not exists shares(token text primary key, kind text, ref text, title text,
            created text default current_timestamp, expires text, hits int default 0);
        create table if not exists overrides(uid text primary key, sha1 text, title text, dance text, tags text);
        create table if not exists tocs(sha1 text primary key, entries text, offset int default 0,
            updated text default current_timestamp);
        create table if not exists merged(sha1 text, keeper_uid text, removed_uid text primary key,
            removed_folder text, removed_name text, at text);
        ");
        // Kategorie-Korrektur (z. B. Heft liegt im Ordner Liedtexte, gehört aber zur Griffschrift)
        $cols = array_column($db->query('pragma table_info(overrides)')->fetchAll(), 'name');
        if (!in_array('cat', $cols, true)) $db->exec('alter table overrides add column cat text');
        // Instrument (Stimme) und Stück-Zuordnung (Stimmen eines Stücks verknüpfen)
        if (!in_array('instrument', $cols, true)) $db->exec('alter table overrides add column instrument text');
        if (!in_array('piece', $cols, true)) $db->exec('alter table overrides add column piece text');
        // im Browser hochgeladene Dateien (Datei liegt in upload_dir()/xx/sha1.ext)
        $db->exec("create table if not exists uploads(id integer primary key, sha1 text unique, name text, ext text,
            kind text, size int, pages int, title text, dance text default '', tags text default '', instrument text default '',
            cat text, piece text, text text default '', created text default current_timestamp)");
        // virtueller Ordner je Upload ("gs/Weihnachtslieder") und leer angelegte Ordner
        $ucols = array_column($db->query('pragma table_info(uploads)')->fetchAll(), 'name');
        if (!in_array('folder', $ucols, true)) $db->exec("alter table uploads add column folder text default ''");
        // wer hochgeladen hat (ukey: '' = Besitzer; ältere Uploads gelten als vom Besitzer)
        if (!in_array('user', $ucols, true)) $db->exec("alter table uploads add column user text default ''");
        // Papierkorb: gelöschte Uploads bleiben TRASH_DAYS Tage liegen (deleted = Zeitpunkt, deleted_by = wer)
        if (!in_array('deleted', $ucols, true)) $db->exec("alter table uploads add column deleted text; alter table uploads add column deleted_by text default ''");
        $db->exec('create table if not exists vfolders(path text primary key, created text default current_timestamp)');
        // Bewertungen je Benutzer (1–5 Sterne) für Dateien/Fassungen
        $db->exec('create table if not exists ratings(user text default \'\', key text, uid text, r int,
            at text default current_timestamp, primary key(user, key))');
        // Benutzer, die in der App angelegt wurden, und Rechte (auch für Benutzer aus config.php)
        $db->exec('create table if not exists users(name text primary key, hash text, admin int default 0, see_all int default 0,
            created text default current_timestamp)');
        // Recht „darf hochladen“: bisherige Benutzer behalten es (bis dahin durfte jeder hochladen)
        $uc = array_column($db->query('pragma table_info(users)')->fetchAll(), 'name');
        if (!in_array('upload', $uc, true)) $db->exec('alter table users add column upload int default 0; update users set upload=1');
        // gelöschte Stücke der Sammlung, die am PC noch auf den Papierkorb warten – Schlüssel: sha1 bzw. sha1#seite
        $db->exec("create table if not exists hidden(key text primary key, uid text, title text, user text default '',
            at text default current_timestamp)");
        // privat: nur für den Besitzer und den, der es privat gestellt hat (key: 'f:<sha1>' Datei, 'd:<pfad>' Ordner)
        $db->exec("create table if not exists private(key text primary key, user text default '', at text default current_timestamp)");
        // Angaben zum Stück: Komponist/Autor, Quelle (Bearbeiter, Sammlung), Rechte ('frei' | 'geschuetzt' | '' = ungeklärt)
        $db->exec("create table if not exists pinfo(uid text primary key, sha1 text, author text default '', source text default '',
            rights text default '', updated text default current_timestamp)");
        // Notizzettel je Benutzer und Stück (z. B. Schlagmuster) – liegt in der Anzeige über den Noten, Datei bleibt unverändert
        $db->exec("create table if not exists notes(user text default '', uid text, sha1 text, text text default '',
            updated text default current_timestamp, primary key(user, sha1))");
        // Merkliste für den PC: in der App verschobene/gelöschte Stücke und umbenannte Ordner der Sammlung (ordnen.php)
        // kind: file (uid → Ordner dst) | del (uid → Papierkorb) | dir (Ordner src_folder → dst) | rmdir (leerer Ordner src_folder)
        $db->exec("create table if not exists fileops(id integer primary key, kind text, uid text default '', key text default '',
            src_folder text default '', dst text default '', name text default '', user text default '',
            at text default current_timestamp)");
        $db->exec('create table if not exists fs_state(key text primary key, value text)');
        // „Ausblenden“ gibt es nicht mehr: früher nur ausgeblendete Stücke einmalig wieder zeigen.
        // In hidden steht seither nur noch, was gelöscht ist und am PC noch auf den Papierkorb wartet.
        if (!$db->query("select 1 from fs_state where key='hide_gone'")->fetchColumn()) {
            $db->exec("delete from hidden where key not in (select key from fileops where kind='del');
                insert or replace into fs_state(key, value) values('hide_gone', '1')");
        }
        // Empfänger-Gruppen für Freigaben, z. B. „Kirchenchor“ (members: JSON [{n: Name, e: E-Mail}]), je Benutzer
        $db->exec("create table if not exists share_groups(id integer primary key, user text default '', name text,
            members text default '[]', created text default current_timestamp)");
        // selbst gewähltes Symbol je Hauptordner (= Kategorie), z. B. gs → 🪗
        $db->exec('create table if not exists folder_icons(path text primary key, icon text)');
        // eigene Merklisten je Benutzer: user = '' gehört dem Besitzer (erster Benutzer bzw. lokal)
        foreach (['lists', 'shares'] as $t) {
            $c = array_column($db->query("pragma table_info($t)")->fetchAll(), 'name');
            if (!in_array('user', $c, true)) $db->exec("alter table $t add column user text default ''");
            // Bemerkung zur Freigabe (z. B. „für Franz“), nur für den, der freigibt
            if ($t === 'shares' && !in_array('note', $c, true)) $db->exec("alter table shares add column note text default ''");
            // Empfänger eines Freigabe-Links (JSON [{n: Name, e: E-Mail}]) – nur für den Besitzer sichtbar
            if ($t === 'shares' && !in_array('recipients', $c, true)) $db->exec("alter table shares add column recipients text default '[]'");
            // Freigabe an eine Empfänger-Gruppe (share_groups.id): Empfänger sind dann deren Mitglieder
            if ($t === 'shares' && !in_array('rgroup', $c, true)) $db->exec('alter table shares add column rgroup int');
            // Für wen der Link ist (Name des Inhabers, E-Mail nicht nötig) – nur für den, der freigibt
            if ($t === 'shares' && !in_array('holder', $c, true)) $db->exec("alter table shares add column holder text default ''");
            // personalisierte Freigabe: Name/Gruppe, Bestellnummer, Zeitpunkt und Prüfcode stehen auf jeder Seite.
            // pid = Ordner der gestempelten Kopien (bleibt beim Erneuern des Links), pat = Zeitpunkt (UTC)
            if ($t === 'shares' && !in_array('pers', $c, true)) $db->exec("alter table shares add column pers int default 0;
                alter table shares add column orderno text default ''; alter table shares add column pcode text default '';
                alter table shares add column pid text default ''; alter table shares add column pat text");
            // Mappen-Freigabe mit den Stimmen für andere Instrumente (alles, was zum selben Stück gehört)? Neu: nur auf Wunsch.
            // Links von früher behalten ihr Verhalten (mit Stimmen), damit sich für Mitspieler nichts ändert.
            if ($t === 'shares' && !in_array('voices', $c, true)) $db->exec("alter table shares add column voices int default 0;
                update shares set voices=1 where kind in ('list', 'group')");
            // Sammelmappe: Mappen mit gleichem grp stehen links zusammen und lassen sich zuklappen ('' = keine)
            if ($t === 'lists' && !in_array('grp', $c, true)) $db->exec("alter table lists add column grp text default ''");
        }
        foreach (['stars' => 'added text default current_timestamp', 'recent' => 'opened text'] as $t => $extra) {
            $c = array_column($db->query("pragma table_info($t)")->fetchAll(), 'name');
            if (in_array('user', $c, true)) continue;
            $col = explode(' ', $extra)[0];
            $db->exec("begin;
                create table {$t}_neu(user text default '', uid text, sha1 text, $extra, primary key(user, uid));
                insert into {$t}_neu(user, uid, sha1, $col) select '', uid, sha1, $col from $t;
                drop table $t;
                alter table {$t}_neu rename to $t;
                commit;");
        }
    }
    return $db;
}

/** Privat gestellte Dateien und Ordner: ['f' => [sha1 => user], 'd' => [pfad => user]] */
function private_rules(bool $reload = false): array
{
    static $r = null;
    if ($r === null || $reload) {
        $r = ['f' => [], 'd' => []];
        foreach (udb()->query('select key, user from private') as $row) {
            $r[$row['key'][0]][substr($row['key'], 2)] = (string)$row['user'];
        }
    }
    return $r;
}

/** Ordner (oder ein übergeordneter) privat? Liefert den, der ihn privat gestellt hat, sonst null */
function private_folder_owner(string $folder): ?string
{
    foreach (private_rules()['d'] as $p => $u) {
        if ($folder === $p || str_starts_with($folder, $p . '/')) return $u;
    }
    return null;
}

/** Ist die Datei (oder ihr Ordner) privat – egal für wen? (für das 🔒 beim Besitzer) */
function is_private(array $f): bool
{
    return isset(private_rules()['f'][$f['sha1'] ?? '']) || private_folder_owner((string)($f['folder'] ?? '')) !== null;
}

/**
 * Für den angemeldeten Benutzer verborgen? Privat ist nur für den Besitzer und den sichtbar, der es privat
 * gestellt hat. Freigabe-Links (bewusste Einzelfreigabe) sehen es trotzdem: $GLOBALS['NM_SHARE'].
 */
function private_for_me(array $f): bool
{
    if (!empty($GLOBALS['NM_SHARE']) || is_owner()) return false;
    $me = ukey();
    $r = private_rules();
    $u = $r['f'][$f['sha1'] ?? ''] ?? null;
    if ($u !== null && $u !== $me) return true;
    $u = private_folder_owner((string)($f['folder'] ?? ''));
    return $u !== null && $u !== $me;
}

/** Quellen aus dem Index, deren Dateien auf diesem Server fehlen (z. B. Lernvideos am Webspace) – werden ausgeblendet */
/** So viele Tage gilt ein Stück als „neu“ (Ansicht „Neu hochgeladen“). */
const NEW_DAYS = 3;

/** So viele Tage bleibt eine gelöschte hochgeladene Datei im Papierkorb, bevor sie endgültig gelöscht wird. */
const TRASH_DAYS = 30;

/** Am PC neu eingelesene Dateien der letzten Tage: sha1 => Zeitpunkt (Tabelle fresh fehlt in älteren Index-Dateien). */
function fresh_shas(): array
{
    static $f = null;
    if ($f === null) {
        $f = [];
        try {
            $st = idx()->prepare('select sha1, first from fresh where first >= ?');
            $st->execute([time() - NEW_DAYS * 86400]);
            $f = $st->fetchAll(PDO::FETCH_KEY_PAIR);
        } catch (Throwable $e) {
        }
    }
    return $f;
}

/** Anzahl der neu eingelesenen Stücke, die dieser Benutzer sehen darf (ohne Stücke in Heften). */
function fresh_count(): int
{
    $fr = array_keys(fresh_shas());
    if (!$fr) return 0;
    $hid = hidden_srcs();
    $hidden = hidden_keys();
    $st = idx()->prepare('select * from files where parent is null and sha1 in (' . implode(',', array_fill(0, count($fr), '?')) . ')');
    $st->execute($fr);
    $seen = [];
    foreach ($st->fetchAll() as $f) {
        if (in_array($f['src'], $hid, true) || isset($hidden[$f['key'] ?? $f['sha1']]) || private_for_me($f)) continue;
        $seen[$f['key'] ?? $f['sha1']] = 1;
    }
    return count($seen);
}

function hidden_srcs(): array
{
    static $h = null;
    if ($h === null) {
        $h = [];
        foreach (idx()->query('select distinct src from files')->fetchAll(PDO::FETCH_COLUMN) as $src) {
            if ($src !== 'up' && !isset(cfg('sources')[$src])) $h[] = $src;
        }
    }
    return $h;
}

// Muss zu norm() in indexer/notenindex.py passen
function norm(string $s): string
{
    static $map = [
        'ä' => 'a', 'ö' => 'o', 'ü' => 'u', 'ß' => 'ss', 'à' => 'a', 'á' => 'a', 'â' => 'a',
        'è' => 'e', 'é' => 'e', 'ê' => 'e', 'ë' => 'e', 'ì' => 'i', 'í' => 'i', 'î' => 'i',
        'ï' => 'i', 'ò' => 'o', 'ó' => 'o', 'ô' => 'o', 'ù' => 'u', 'ú' => 'u', 'û' => 'u',
        'ç' => 'c', 'ñ' => 'n', 'č' => 'c', 'š' => 's', 'ž' => 'z', 'ř' => 'r', 'ě' => 'e',
        'ý' => 'y', 'ů' => 'u', 'å' => 'a', 'ø' => 'o', 'æ' => 'ae', 'œ' => 'oe',
    ];
    // zerlegte Umlaute (z. B. aus macOS-Dateinamen: u + ¨) zuerst entfernen – wie im Python-Indexer (NFKD)
    $s = preg_replace('/\p{Mn}+/u', '', $s) ?? $s;
    $s = strtr(mb_strtolower($s, 'UTF-8'), $map);
    $s = preg_replace('/[^a-z0-9]+/', ' ', $s);
    return trim($s);
}

function json_out($data, int $code = 200): never
{
    http_response_code($code);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    echo json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}

function start_session(): void
{
    if (session_status() === PHP_SESSION_NONE) {
        session_set_cookie_params([
            'lifetime' => 60 * 60 * 24 * 365,
            // unter Windows liefert dirname('/api.php') einen Backslash → vereinheitlichen
            'path' => rtrim(str_replace('\\', '/', dirname($_SERVER['SCRIPT_NAME'])), '/') . '/',
            'httponly' => true,
            'samesite' => 'Lax',
            'secure' => !empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off',
        ]);
        ini_set('session.gc_maxlifetime', (string)(60 * 60 * 24 * 365));
        if ($dir = cfg('session_dir')) {
            if (!is_dir($dir)) {
                @mkdir($dir, 0700, true);
            }
            session_save_path($dir);
        }
        session_name('notenmappe');
        session_start();
    }
}

/** Besitzer der Notenmappe: erster Benutzer in der Konfiguration (lokal ohne Anmeldung: 'lokal') */
function owner_user(): string
{
    if (demo()) return DEMO_OWNER;
    if (!auth_enabled()) return 'lokal';
    return (string)(array_key_first(cfg('auth')['users'] ?? []) ?? '');
}

/** Schlüssel für eigene Merklisten (Wichtig, Zuletzt, Mappen, Freigaben): '' = Besitzer, sonst Benutzername */
function ukey(): string
{
    $u = current_user();
    return ($u === null || $u === owner_user()) ? '' : $u;
}

/** Mappe lesen: eigene, oder alle mit Recht „Mappen der anderen sehen“ */
function can_read_list(int $id): void
{
    if (user_can('see_all')) {
        $q = udb()->prepare('select 1 from lists where id=?');
        $q->execute([$id]);
        if ($q->fetchColumn()) return;
    }
    own_list($id);
}

/** Mappe gehört dem angemeldeten Benutzer? Sonst 404. */
function own_list(int $id): void
{
    $q = udb()->prepare('select 1 from lists where id=? and user=?');
    $q->execute([$id, ukey()]);
    if (!$q->fetchColumn()) json_out(['error' => 'Mappe fehlt'], 404);
}

function auth_enabled(): bool
{
    if (demo()) return true;   // Rechte gelten wie bei einem angemeldeten Gast
    return (bool)(cfg('auth')['enabled'] ?? false);
}

function current_user(): ?string
{
    if (demo()) return DEMO_USER;
    if (!auth_enabled()) {
        return 'lokal';
    }
    start_session();
    $u = $_SESSION['user'] ?? null;
    // gelöschte Benutzer sind sofort abgemeldet
    return ($u !== null && isset(all_users()[$u])) ? $u : null;
}

/**
 * Alle Benutzer: aus config.php und in der App angelegte.
 * name => [hash, admin, see_all, source ('config'|'app'), owner]
 * Der Besitzer (erster Benutzer in config.php) hat immer alle Rechte.
 */
function all_users(): array
{
    static $all = null;
    if ($all !== null) return $all;
    $all = [];
    if (demo()) {
        // Anmelden geht in der Demo nicht (kein Passwort hinterlegt); der Gast hat keine besonderen Rechte
        $none = ['hash' => '', 'admin' => false, 'see_all' => false, 'upload' => false, 'source' => 'config', 'owner' => false];
        return $all = [DEMO_OWNER => ['owner' => true] + $none, DEMO_USER => ['upload' => true] + $none];   // Hochladen: nur für sich
    }
    $owner = owner_user();
    foreach (cfg('auth')['users'] ?? [] as $n => $hash) {
        $all[$n] = ['hash' => $hash, 'admin' => $n === $owner, 'see_all' => $n === $owner, 'upload' => $n === $owner, 'source' => 'config', 'owner' => $n === $owner];
    }
    foreach (udb()->query('select * from users') as $r) {
        $n = $r['name'];
        if (isset($all[$n]) && $all[$n]['owner']) continue;
        $all[$n] = ['hash' => $r['hash'] ?: ($all[$n]['hash'] ?? ''), 'admin' => (bool)$r['admin'], 'see_all' => (bool)$r['see_all'],
            'upload' => (bool)($r['upload'] ?? 0), 'source' => $all[$n]['source'] ?? 'app', 'owner' => false];
    }
    return $all;
}

/** Recht des angemeldeten Benutzers: 'admin' (Benutzer verwalten), 'see_all' (Mappen der anderen sehen), 'upload' (Noten hochladen) */
function user_can(string $right): bool
{
    if (!auth_enabled()) return true;
    $u = current_user();
    return $u !== null && !empty(all_users()[$u][$right]);
}

function require_login(): void
{
    if (current_user() === null) {
        json_out(['error' => 'login'], 401);
    }
}

/**
 * Passwort prüfen: PHP-Hash ($2y$…, password_hash) oder
 * „pbkdf2_sha256$Runden$Salz$Hash“ (Salz/Hash base64) – so erzeugt ihn tools/einrichten.py ohne PHP.
 */
function check_password(string $pass, string $hash): bool
{
    if (str_starts_with($hash, 'pbkdf2_sha256$')) {
        $p = explode('$', $hash);
        if (count($p) !== 4 || (int)$p[1] < 1) return false;
        $calc = hash_pbkdf2('sha256', $pass, (string)base64_decode($p[2], true), (int)$p[1], 32, true);
        return hash_equals((string)base64_decode($p[3], true), $calc);
    }
    return password_verify($pass, $hash);
}

function login(string $user, string $pass): bool
{
    $users = all_users();
    if (isset($users[$user]) && $users[$user]['hash'] !== '' && check_password($pass, $users[$user]['hash'])) {
        start_session();
        session_regenerate_id(true);
        $_SESSION['user'] = $user;
        return true;
    }
    usleep(400000);
    return false;
}

function thumb_url(?string $sha1, $has): ?string
{
    return $has ? 'file.php?thumb=' . $sha1 : null;
}

function file_path(array $f): ?string
{
    $src = cfg('sources')[$f['src']] ?? null;
    if (!$src) {
        return null;
    }
    $p = rtrim($src, '/\\') . '/' . $f['relpath'];
    $real = realpath($p);
    $base = realpath($src);
    if (!$real || !$base || !str_starts_with($real, $base)) {
        return null;
    }
    return $real;
}

function overrides(): array
{
    static $o = null;
    if ($o === null) {
        $o = [];
        foreach (udb()->query('select * from overrides') as $r) {
            $o[$r['uid']] = $r;
        }
    }
    return $o;
}

/** Angemeldet als Besitzer der Notenmappe (bzw. lokal ohne Anmeldung)? */
function is_owner(): bool
{
    return !auth_enabled() || current_user() === owner_user();
}

/** gelöschte, am PC noch nicht weggeräumte Stücke (in der App nicht mehr zu sehen): key => 1 */
function hidden_keys(bool $reload = false): array
{
    static $m = null;
    if ($m === null || $reload) $m = array_fill_keys(udb()->query('select key from hidden')->fetchAll(PDO::FETCH_COLUMN), 1);
    return $m;
}

/** Hochgeladene Datei löschen: nur wer sie hochgeladen hat – der Besitzer darf alle */
function can_delete_upload(array $f): bool
{
    if (($f['src'] ?? '') !== 'up') return false;
    if (is_owner()) return true;
    return upload_key() !== '' && ($f['upload_user'] ?? '') === upload_key();
}

/** Angaben zum Stück (Komponist, Quelle, Rechte): uid => Zeile */
function pinfo(bool $reload = false): array
{
    static $m = null;
    if ($m === null || $reload) {
        $m = [];
        foreach (udb()->query('select uid, author, source, rights from pinfo') as $r) $m[$r['uid']] = $r;
    }
    return $m;
}

function pinfo_save(array $f, array $v): void
{
    $old = pinfo()[$f['uid']] ?? ['author' => '', 'source' => '', 'rights' => ''];
    $row = [];
    foreach (['author', 'source', 'rights'] as $k) $row[$k] = array_key_exists($k, $v) ? mb_substr(trim((string)$v[$k]), 0, 200) : $old[$k];
    if (!in_array($row['rights'], ['', 'frei', 'geschuetzt'], true)) $row['rights'] = '';
    udb()->prepare("insert or replace into pinfo(uid, sha1, author, source, rights, updated) values(?,?,?,?,?,datetime('now'))")
        ->execute([$f['uid'], $f['key'] ?? $f['sha1'], $row['author'], $row['source'], $row['rights']]);
    pinfo(true);
}

/** Datensatz aus files → Ausgabeformat für die App */
/** eigene Bewertungen: key (sha1 bzw. sha1#seite) => 1..5 */
function ratings(): array
{
    static $m = null;
    if ($m === null) {
        $m = [];
        $q = udb()->prepare('select key, r from ratings where user=?');
        $q->execute([ukey()]);
        foreach ($q->fetchAll() as $r) $m[$r['key']] = (int)$r['r'];
    }
    return $m;
}

/** Anzahl Stücke je Heft (uid des Hefts => n): eigenes Inhaltsverzeichnis vor automatisch erkannten */
function heft_counts(): array
{
    static $m = null;
    if ($m === null) {
        $m = [];
        foreach (idx()->query('select parent, count(*) n from files where parent is not null group by parent') as $r) $m[$r['parent']] = (int)$r['n'];
        $ut = user_tocs();
        if ($ut) {
            $ph = implode(',', array_fill(0, count($ut), '?'));
            $q = idx()->prepare("select uid, sha1 from files where parent is null and sha1 in ($ph)");
            $q->execute(array_keys($ut));
            foreach ($q->fetchAll() as $r) $m[$r['uid']] = count($ut[$r['sha1']]);
        }
    }
    return $m;
}

function present(array $f, array $extra = []): array
{
    if (empty($f['parent']) && isset(heft_counts()[$f['uid']])) $extra += ['nparts' => heft_counts()[$f['uid']]];
    $extra += ['rating' => ratings()[$f['key'] ?? $f['sha1']] ?? 0];
    $ov = overrides()[$f['uid']] ?? null;
    $tags = $f['tags'] !== '' ? explode('|', $f['tags']) : [];
    $dance = $f['dance'];
    $title = $f['title'];
    if ($ov) {
        if ($ov['title']) $title = $ov['title'];
        if ($ov['dance'] !== null && $ov['dance'] !== '') $dance = $ov['dance'] === '-' ? '' : $ov['dance'];
        if ($ov['tags'] !== null && $ov['tags'] !== '') $tags = $ov['tags'] === '-' ? [] : explode('|', $ov['tags']);
    }
    $cat = item_cat($f);
    $available = $f['src'] === 'up' || isset(cfg('sources')[$f['src']]);
    if ($f['src'] === 'up') $f['label'] = cat_labels()[$cat] ?? 'Hochgeladen';
    return array_merge([
        'id' => (int)$f['id'],
        'uid' => $f['uid'],
        'title' => $title,
        'name' => $f['name'],
        'src' => $f['src'],
        'cat' => $cat,
        'label' => $cat === $f['src'] ? $f['label'] : (cat_labels()[$cat] ?? $cat),
        'folder' => $f['folder'],
        'kind' => $f['kind'],
        'ext' => $f['ext'],
        'size' => (int)$f['size'],
        'mtime' => (int)$f['mtime'],
        'pages' => $f['pages'] !== null ? (int)$f['pages'] : null,
        'dance' => $dance,
        'tags' => $tags,
        'piece' => piece_of($f),
        'variant' => $f['variant'] ?? '',
        'instrument' => instrument_of($f),
        'author' => pinfo()[$f['uid']]['author'] ?? '',
        'source' => pinfo()[$f['uid']]['source'] ?? '',
        'rights' => pinfo()[$f['uid']]['rights'] ?? '',
        'upload' => $f['src'] === 'up',
        'can_delete' => can_delete_upload($f),
        'hidden' => isset(hidden_keys()[$f['key'] ?? $f['sha1']]),
        'private' => is_private($f),
        'sha1' => $f['sha1'],
        'dup' => (int)$f['dup'],
        'key' => $f['key'] ?? $f['sha1'],
        'thumb' => !empty($f['page_from']) ? 'file.php?thumb=' . $f['sha1'] . '_p' . $f['page_from'] : thumb_url($f['sha1'], $f['thumb']),
        // Adresse über den Inhalts-Hash: bleibt nach Neuindizierung gleich (wichtig für Offline-Cache)
        'url' => $available ? 'file.php?h=' . $f['sha1'] : null,
        'text_source' => $f['text_source'],
        // Stück in einem Heft
        'parent' => $f['parent'] ?? null,
        'from' => isset($f['page_from']) ? (int)$f['page_from'] : null,
        'to' => isset($f['page_to']) ? (int)$f['page_to'] : null,
        'heft' => !empty($f['parent']) ? make_heft_title($f['name']) : null,
        'part_src' => $f['part_src'] ?? null,
        // Ordner gelöschter Kopien (nur bei ganzen Dateien)
        'linked' => empty($f['parent']) ? array_values(array_unique(array_column(merged()[$f['sha1']] ?? [], 0))) : [],
    ], $extra);
}

/**
 * Gelöschte Dubletten: sha1 → [[folder, name], …]. Das verbliebene Original „liegt“ weiterhin
 * virtuell in diesen Ordnern und ist unter den alten Namen auffindbar.
 */
function merged(): array
{
    static $m = null;
    if ($m === null) {
        $m = [];
        foreach (udb()->query('select sha1, removed_folder, removed_name from merged') as $r) {
            $m[$r['sha1']][] = [$r['removed_folder'], $r['removed_name']];
        }
    }
    return $m;
}

/** Kategorie eines Eintrags: eigene Korrektur, sonst die des Hefts, sonst der Quellordner. */
function item_cat(array $f): string
{
    $o = overrides();
    foreach ([$f['uid'] ?? '', $f['parent'] ?? ''] as $u) {
        if ($u !== '' && !empty($o[$u]['cat'])) return $o[$u]['cat'];
    }
    if (($f['src'] ?? '') === 'up') return $f['cat'] ?: 'noten';
    return src_cats()[$f['src']] ?? $f['src'];
}

/** Quelle → Kategorie (z. B. „gsb“ = Griffschrift aus einem zweiten Ordner zählt als „gs“) */
function src_cats(): array
{
    static $c = null;
    if ($c === null) {
        $c = [];
        $m = idx()->query("select value from meta where key='sources'")->fetchColumn();
        foreach (json_decode($m ?: '[]', true) as $s) $c[$s['key']] = $s['cat'] ?? $s['key'];
    }
    return $c;
}

/** alle Quellen, die zu den gewählten Kategorien gehören */
function srcs_for_cats(array $cats): array
{
    return array_keys(array_filter(src_cats(), fn($c) => in_array($c, $cats, true)));
}

function cat_labels(): array
{
    static $l = null;
    if ($l === null) {
        $l = [];
        $m = idx()->query("select value from meta where key='sources'")->fetchColumn();
        foreach (json_decode($m ?: '[]', true) as $s) {
            if (($s['cat'] ?? $s['key']) === $s['key']) $l[$s['key']] = $s['label'];
        }
        $l += DEFAULT_CATS;   // Standard-Kategorien für hochgeladene Noten
    }
    return $l;
}

/** uids mit Kategorie-Korrektur (für die Vorauswahl in SQL) */
function cat_override_uids(): array
{
    return array_keys(array_filter(overrides(), fn($o) => !empty($o['cat'])));
}

function make_heft_title(string $name): string
{
    return trim(preg_replace('/\s+/', ' ', str_replace('_', ' ', pathinfo($name, PATHINFO_FILENAME))));
}

// ------------------------------------------------------------------ Hefte / Inhaltsverzeichnisse

const DANCES = [
    'Walzer' => '/walzer|waltz/', 'Polka' => '/polka/', 'Boarischer' => '/boarisch|bairisch/', 'Landler' => '/landler/',
    'Marsch' => '/marsch/', 'Plattler' => '/plattler/', 'Schottisch' => '/schottisch/', 'Mazurka' => '/mazurka/',
    'Galopp' => '/galopp/', 'Zwiefacher' => '/zwiefach/', 'Rheinländer' => '/rheinlander/', 'Jodler' => '/jodler/',
];

function find_dance(string $n): string
{
    foreach (DANCES as $d => $rx) if (preg_match($rx, $n)) return $d;
    return '';
}

/** Eigene (vom Benutzer bearbeitete) Inhaltsverzeichnisse: sha1 => [[t, p], …] (PDF-Seiten) */
function user_tocs(): array
{
    static $t = null;
    if ($t === null) {
        $t = [];
        foreach (udb()->query('select sha1, entries from tocs') as $r) $t[$r['sha1']] = json_decode($r['entries'], true) ?: [];
    }
    return $t;
}

/** Stück-Zeilen eines Hefts aus dem eigenen Inhaltsverzeichnis bilden (gleiches Format wie files-Zeilen). */
function user_parts(array $parent): array
{
    $ents = user_tocs()[$parent['sha1']] ?? null;
    if ($ents === null) return [];
    usort($ents, fn($a, $b) => $a['p'] <=> $b['p']);
    $n = (int)$parent['pages'];
    $out = [];
    $ents = array_values($ents);
    $perPage = [];
    foreach ($ents as $k => $e) {
        $from = max(1, min($n, (int)$e['p']));
        $to = isset($ents[$k + 1]) ? max($from, min($n, (int)$ents[$k + 1]['p'] - 1)) : $n;
        if (!empty($e['e'])) $to = max($from, min($n, (int)$e['e']));   // ausdrückliche Endseite (Stück endet mitten auf einer Seite)
        $perPage[$from] = ($perPage[$from] ?? 0) + 1;
        $sfx = $perPage[$from] === 1 ? (string)$from : $from . '.' . $perPage[$from];   // mehrere Stücke je Seite
        $nt = norm($e['t']);
        // Tanzart aus dem Titel; sonst nur, wenn das Heft selbst so heißt ("20 Polkas"), nicht bei "17 Volkstänze"
        $dance = find_dance($nt) ?: find_dance(norm(pathinfo($parent['name'], PATHINFO_FILENAME)));
        $tags = array_values(array_filter(explode('|', $parent['tags']), fn($x) => !isset(DANCES[$x])));
        if ($dance) $tags[] = $dance;
        $out[] = array_merge($parent, [
            'uid' => $parent['uid'] . '#' . $sfx, 'key' => $parent['sha1'] . '#' . $sfx, 'title' => $e['t'],
            'parent' => $parent['uid'], 'page_from' => $from, 'page_to' => $to, 'pages' => $to - $from + 1,
            'part_src' => 'eigen', 'dance' => $dance, 'tags' => implode('|', array_unique($tags)),
            'piece' => trim(preg_replace('/\b\d+\b/', ' ', $nt)), 'variant' => '', 'thumb' => 1, 'dup' => $parent['dup'],
        ]);
    }
    return $out;
}

/** Inhalt eines Hefts: eigenes Verzeichnis, sonst automatisch erkanntes. */
function heft_parts(array $parent): array
{
    if (isset(user_tocs()[$parent['sha1']])) return user_parts($parent);
    $q = idx()->prepare('select * from files where parent=? order by page_from');
    $q->execute([$parent['uid']]);
    return $q->fetchAll();
}

/**
 * Nachziehen nach Verschieben/Umbenennen am PC: Angaben in user.db, die am Pfad (uid) hängen,
 * auf den neuen Pfad derselben Datei (gleicher Inhalt = gleicher Schlüssel sha1 bzw. sha1#seite) umhängen.
 * Löscht nie etwas: ohne Treffer (Datei wirklich gelöscht, Quelle gerade nicht erreichbar) bleibt alles stehen.
 * Privat gestellte Ordner ('d:<pfad>'): Inhalt wird gemerkt (private_snap); ist der Ordner weg, wird er
 * dorthin umgehängt, wo die Mehrzahl seiner Dateien jetzt liegt.
 * $dry = Probelauf: nur berichten, nichts ändern.
 */
function relink_moved(bool $dry = false): array
{
    $U = udb();
    $I = idx();
    $U->exec('create table if not exists private_snap(folder text, sha1 text, rel text, primary key(folder, sha1, rel))');
    $exists = $I->prepare('select 1 from files where uid=?');
    $byKey = $I->prepare("select uid, name from files where key=? and src<>'up' order by id");
    $memo = [];
    $find = function (string $uid, ?string $key) use ($exists, $byKey, &$memo): ?string {
        if ($uid === '' || !$key || str_starts_with($uid, 'up/')) return null;
        $mk = $uid . "\n" . $key;
        if (array_key_exists($mk, $memo)) return $memo[$mk];
        $exists->execute([$uid]);
        if ($exists->fetchColumn()) return $memo[$mk] = null;          // liegt noch am alten Platz
        $byKey->execute([$key]);
        $rows = $byKey->fetchAll();
        if (!$rows) return $memo[$mk] = null;                            // nicht (mehr) im Index
        $name = basename(explode('#', $uid, 2)[0]);                      // bei mehreren Kopien: gleicher Dateiname zuerst
        foreach ($rows as $r) if ($r['name'] === $name) return $memo[$mk] = $r['uid'];
        return $memo[$mk] = $rows[0]['uid'];
    };
    $report = ['dry' => $dry, 'n' => 0, 'tables' => [], 'moved' => [], 'private' => [], 'private_lost' => []];
    $tables = [['overrides', 'uid', 'sha1'], ['pinfo', 'uid', 'sha1'], ['list_items', 'uid', 'sha1'],
        ['stars', 'uid', 'sha1'], ['recent', 'uid', 'sha1'], ['ratings', 'uid', 'key'], ['hidden', 'uid', 'key'],
        ['merged', 'keeper_uid', 'sha1'], ['notes', 'uid', 'sha1'], ['fileops', 'uid', 'key']];
    if (!$dry) $U->beginTransaction();
    try {
        foreach ($tables as [$t, $uc, $kc]) {
            $upd = $U->prepare("update or ignore $t set $uc=? where rowid=?");
            $n = 0;
            foreach ($U->query("select rowid as rid, $uc as u, $kc as k from $t")->fetchAll() as $r) {
                $new = $find((string)$r['u'], $r['k'] !== null ? (string)$r['k'] : null);
                if ($new === null) continue;
                $n++;
                $report['moved'][(string)$r['u']] = $new;
                if (!$dry) $upd->execute([$new, $r['rid']]);
            }
            if ($n) $report['tables'][$t] = $n;
        }

        // privat gestellte Ordner
        $hasFolder = $I->prepare("select 1 from files where src<>'up' and (folder=? or substr(folder, 1, ?)=?) limit 1");
        $inFolder = $I->prepare("select sha1, folder from files where parent is null and src<>'up' and (folder=? or substr(folder, 1, ?)=?)");
        $where = $I->prepare("select distinct folder from files where sha1=? and parent is null and src<>'up'");
        foreach ($U->query("select key, user from private where key like 'd:%'")->fetchAll() as $pr) {
            $path = substr($pr['key'], 2);
            $args = [$path, strlen($path) + 1, $path . '/'];
            $hasFolder->execute($args);
            if ($hasFolder->fetchColumn()) {                                 // Ordner gibt es: Inhalt merken
                if ($dry) continue;
                $U->prepare('delete from private_snap where folder=?')->execute([$path]);
                $ins = $U->prepare('insert or ignore into private_snap(folder, sha1, rel) values(?,?,?)');
                $inFolder->execute($args);
                foreach ($inFolder->fetchAll() as $f) $ins->execute([$path, $f['sha1'], substr($f['folder'], strlen($path))]);
                continue;
            }
            $snap = $U->prepare('select sha1, rel from private_snap where folder=?');
            $snap->execute([$path]);
            $snap = $snap->fetchAll();
            if (!$snap) continue;                                            // nie im Index gesehen (z. B. nur Uploads)
            $votes = [];
            foreach ($snap as $s) {
                $where->execute([$s['sha1']]);
                foreach ($where->fetchAll(PDO::FETCH_COLUMN) as $fd) {
                    $rel = (string)$s['rel'];
                    if ($rel !== '' && !str_ends_with($fd, $rel)) continue;
                    $root = $rel === '' ? $fd : substr($fd, 0, -strlen($rel));
                    $votes[$root] = ($votes[$root] ?? 0) + 1;
                }
            }
            arsort($votes);
            $best = array_key_first($votes);
            if ($best === null || $votes[$best] * 2 <= count($snap)) {      // keine klare Mehrheit → nicht raten
                $report['private_lost'][] = $path;
                continue;
            }
            $report['private'][$path] = $best;
            if ($dry) continue;
            $U->prepare("insert or ignore into private(key, user, at) values(?,?,datetime('now'))")
                ->execute(['d:' . $best, $pr['user']]);
            $U->prepare('delete from private where key=?')->execute([$pr['key']]);
            $U->prepare('update private_snap set folder=? where folder=?')->execute([$best, $path]);
        }
        if (!$dry) $U->commit();
    } catch (Throwable $e) {
        if (!$dry && $U->inTransaction()) $U->rollBack();
        throw $e;
    }
    if (!$dry) private_rules(true);
    $report['n'] = count($report['moved']);
    return $report;
}

/**
 * Am PC umgewandelte Bilder (indexer/png_zu_jpg.py, z. B. PNG → JPG): Das neue Bild hat einen anderen Inhalt und
 * damit einen anderen Schlüssel – relink_moved() findet es nicht. Die Zuordnung alt → neu liegt als
 * umwandlung.json neben user.db (deploy/hochladen.py lädt sie hoch). Hier werden Mappen, Favoriten, Bewertungen,
 * Notizen, Angaben, Privat-Einstellungen und Freigaben auf die neue Datei umgehängt.
 * Angewendet wird ein Eintrag erst, wenn die neue Datei im Index steht und die alte dort fehlt; gelöscht wird nie.
 */
function relink_converted(): int
{
    $file = dirname((string)cfg('user_db')) . '/umwandlung.json';
    if (!is_file($file)) return 0;
    $U = udb();
    $I = idx();
    $U->exec('create table if not exists relink_state(key text primary key, value text)');
    $stamp = filemtime($file) . '|' . filesize($file) . '|' . (string)$I->query("select value from meta where key='built_at'")->fetchColumn();
    if ($U->query("select value from relink_state where key='conv'")->fetchColumn() === $stamp) return 0;
    $map = json_decode((string)file_get_contents($file), true);
    if (!is_array($map)) return 0;
    $hasSha = $I->prepare('select 1 from files where sha1=? and parent is null limit 1');
    $hasUid = $I->prepare('select 1 from files where uid=? limit 1');
    $in = function (PDOStatement $q, string $v): bool { $q->execute([$v]); return (bool)$q->fetchColumn(); };
    // [Tabelle, Spalte mit dem Pfad, Spalte mit dem Schlüssel]
    $tables = [['overrides', 'uid', 'sha1'], ['pinfo', 'uid', 'sha1'], ['list_items', 'uid', 'sha1'], ['stars', 'uid', 'sha1'],
        ['recent', 'uid', 'sha1'], ['notes', 'uid', 'sha1'], ['ratings', 'uid', 'key'], ['hidden', 'uid', 'key'], ['fileops', 'uid', 'key']];
    $n = 0;
    $U->beginTransaction();
    try {
        foreach ([true, false] as $byUid) {   // erst genau über den Pfad, dann der Rest über den Inhalt
            foreach ($map as $m) {
                $ou = (string)($m['old_uid'] ?? ''); $nu = (string)($m['new_uid'] ?? '');
                $os = (string)($m['old_sha'] ?? ''); $ns = (string)($m['new_sha'] ?? '');
                if ($ou === '' || $nu === '' || $os === '' || $ns === '' || !$in($hasSha, $ns)) continue;   // neue Datei noch nicht eingelesen
                if ($byUid) {
                    if ($in($hasUid, $ou)) continue;                                   // alte Datei liegt noch da
                    foreach ($tables as [$t, $uc, $kc]) {
                        $q = $U->prepare("update or ignore $t set $uc=?, $kc=? where $uc=?");
                        $q->execute([$nu, $ns, $ou]);
                        $n += $q->rowCount();
                    }
                    $q = $U->prepare('update or ignore merged set keeper_uid=?, sha1=? where keeper_uid=?');
                    $q->execute([$nu, $ns, $ou]);
                    $n += $q->rowCount();
                    continue;
                }
                if ($in($hasSha, $os)) continue;                                       // gleicher Inhalt liegt woanders noch als alte Datei
                foreach ($tables as [$t, $uc, $kc]) {
                    $q = $U->prepare("update or ignore $t set $uc=?, $kc=? where $kc=?");
                    $q->execute([$nu, $ns, $os]);
                    $n += $q->rowCount();
                }
                foreach (['update or ignore merged set sha1=? where sha1=?' => [$ns, $os], 'update or ignore tocs set sha1=? where sha1=?' => [$ns, $os],
                    'update or ignore private set key=? where key=?' => ['f:' . $ns, 'f:' . $os],
                    "update shares set ref=? where kind='file' and ref=?" => [$ns, $os]] as $sql => $args) {
                    $q = $U->prepare($sql);
                    $q->execute($args);
                    $n += $q->rowCount();
                }
                try { $U->prepare('update or ignore private_snap set sha1=? where sha1=?')->execute([$ns, $os]); } catch (Throwable $e) { /* Tabelle gibt es erst nach dem ersten relink_moved */ }
            }
        }
        $U->prepare("insert or replace into relink_state(key, value) values('conv', ?)")->execute([$stamp]);
        $U->commit();
    } catch (Throwable $e) {
        if ($U->inTransaction()) $U->rollBack();
        throw $e;
    }
    if ($n) { private_rules(true); hidden_keys(true); error_log("relink_converted: $n Verweise umgehängt"); }
    return $n;
}

/** Stempel für relink_if_needed: Index-Datei und Liste der privaten Ordner */
function relink_stamp(): string
{
    $dk = udb()->query("select key from private where key like 'd:%' order by key")->fetchAll(PDO::FETCH_COLUMN);
    $f = (string)cfg('index_db');
    $built = (string)idx()->query("select value from meta where key='built_at'")->fetchColumn();
    $paths = implode(',', idx()->query('select count(*), total(length(uid)), max(id) from files')->fetch(PDO::FETCH_NUM));
    return @filemtime($f) . '|' . @filesize($f) . '|' . $built . '|' . $paths . '|' . md5(implode("\n", $dk));
}

/** relink_moved nur, wenn sich der Index oder die privaten Ordner seit dem letzten Lauf geändert haben */
function relink_if_needed(): ?array
{
    $U = udb();
    $U->exec('create table if not exists relink_state(key text primary key, value text)');
    $old = $U->query("select value from relink_state where key='stamp'")->fetchColumn();
    if ($old === relink_stamp()) return null;
    $r = relink_moved();
    $U->prepare("insert or replace into relink_state(key, value) values('stamp', ?)")->execute([relink_stamp()]);
    $U->prepare("insert or replace into relink_state(key, value) values('last', ?)")
        ->execute([json_encode(['at' => date('Y-m-d H:i:s')] + ['moved' => array_slice($r['moved'], 0, 300, true)] + $r, JSON_UNESCAPED_UNICODE)]);
    if ($r['n'] || $r['private'] || $r['private_lost'])
        error_log('relink_moved: ' . json_encode(array_diff_key($r, ['moved' => 1]), JSON_UNESCAPED_UNICODE));
    return $r;
}

require_once __DIR__ . '/stimmen.php';
require_once __DIR__ . '/ordnen.php';
