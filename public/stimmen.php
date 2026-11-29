<?php
// Notenmappe – © 2026 Helmut Seitz und Mitwirkende – AGPL-3.0-or-later, siehe LICENSE und NOTICE.md
// Notenmappe – Stimmen/Instrumente, Stück-Zuordnung und im Browser hochgeladene Dateien.
// Wird von lib.php eingebunden.
declare(strict_types=1);

/** Auswahl für Upload und Korrektur ('' = für alle, z. B. Melodiestimme in Noten) */
const INSTRUMENTS = ['Steirische', 'Gitarre', 'Gesang', 'Geige', 'Klarinette', 'Trompete', 'Flügelhorn', 'Posaune',
    'Tenorhorn', 'Tuba', 'Bass', 'Akkordeon', 'Hackbrett', 'Harfe', 'Zither', 'Klavier', 'Flöte', 'Saxophon', 'Schlagzeug'];

/** Kategorie → Instrument, wenn sonst nichts bekannt ist */
const CAT_INSTRUMENT = ['gs' => 'Steirische', 'gitarre' => 'Gitarre', 'texte' => 'Gesang'];

/** Instrument einer Datei/eines Stücks: eigene Korrektur, sonst Upload/Index, sonst aus der Kategorie. */
function instrument_of(array $f): string
{
    $ov = overrides()[$f['uid'] ?? ''] ?? null;
    if ($ov && ($ov['instrument'] ?? '') !== '') return $ov['instrument'] === '-' ? '' : $ov['instrument'];
    if (($f['instrument'] ?? '') !== '') return $f['instrument'];
    return CAT_INSTRUMENT[item_cat($f)] ?? '';
}

/** Stück-Schlüssel (verknüpft Stimmen/Fassungen): eigene Zuordnung, sonst automatisch über den Titel. */
function piece_of(array $f): string
{
    $ov = overrides()[$f['uid'] ?? ''] ?? null;
    if ($ov && ($ov['piece'] ?? '') !== '') return $ov['piece'];
    return (string)($f['piece'] ?? '');
}

/** wie piece_key() im Indexer (vereinfacht): "Titel - Interpret (Zusatz)" → "titel" */
function piece_key(string $title): string
{
    static $noise = ['wichtig', 'wichtigf', 'langsam', 'original', 'kopie', 'copy', 'neu', 'scan', 'seiten', 'seite', 'teil',
        'tempo', 'ubung', 'uben', 'u', 'final', 'version', 'pdf', 'jpg', 'png', 'gescannt', 'nr', 'no'];
    $t = preg_replace('/\(.*?\)|\[.*?\]/u', ' ', $title);
    $parts = preg_split('/\s+[-–]\s+/u', $t);
    if (count($parts) > 1 && (count(explode(' ', norm($parts[0]))) >= 2 || count(explode(' ', norm(implode(' ', array_slice($parts, 1))))) >= 2)) {
        $t = $parts[0];
    }
    $w = array_filter(explode(' ', norm($t)), fn($x) => $x !== '' && !ctype_digit($x) && !in_array($x, $noise, true));
    return implode(' ', $w) ?: norm($title);
}

/** Alle Stimmen/Fassungen eines Stücks (Index, Hefte, Uploads; eigene Zuordnungen berücksichtigt) als Rohzeilen. */
function piece_rows(string $piece): array
{
    if ($piece === '') return [];
    $rows = [];
    $q = idx()->prepare('select * from files where piece=?');
    $q->execute([$piece]);
    foreach ($q->fetchAll() as $r) if (piece_of($r) === $piece && !in_array($r['src'], hidden_srcs(), true)) $rows[] = $r;
    // per Hand zugeordnete Dateien
    foreach (overrides() as $u => $o) {
        if (($o['piece'] ?? '') !== $piece || str_starts_with($u, 'up/')) continue;
        $r = get_any_file($u);
        if ($r && ($r['piece'] ?? '') !== $piece) $rows[] = $r;
    }
    foreach (upload_rows() as $r) if (piece_of($r) === $piece) $rows[] = $r;
    foreach (user_toc_parts_index() as $part) if (piece_of($part) === $piece) $rows[] = $part;
    $out = [];
    $seen = [];
    foreach ($rows as $r) {
        // automatisch erkannte Heft-Stücke gelten nicht, wenn es ein eigenes Inhaltsverzeichnis gibt
        if (!empty($r['parent']) && ($r['part_src'] ?? '') !== 'eigen' && isset(user_tocs()[$r['sha1']])) continue;
        $k = $r['key'] ?? $r['sha1'];
        if (isset($seen[$k])) continue;
        $seen[$k] = 1;
        $out[] = $r;
    }
    return $out;
}

/** Alle Stücke aus eigenen Inhaltsverzeichnissen */
function user_toc_parts_index(): array
{
    static $all = null;
    if ($all !== null) return $all;
    $all = [];
    $utocs = user_tocs();
    if (!$utocs) return $all;
    $ph = implode(',', array_fill(0, count($utocs), '?'));
    $q = idx()->prepare("select * from files where parent is null and sha1 in ($ph) order by id");
    $q->execute(array_keys($utocs));
    $done = [];
    foreach ($q->fetchAll() as $parent) {
        if (isset($done[$parent['sha1']])) continue;
        $done[$parent['sha1']] = 1;
        foreach (user_parts($parent) as $p) $all[] = $p;
    }
    return $all;
}

/** Datei, Stück im Heft oder Upload über uid ("src/pfad", "src/pfad#12", "up/5") */
function get_any_file(string $uid): ?array
{
    if (str_starts_with($uid, 'up/')) return upload_by_id((int)substr($uid, 3));
    [$puid, $pg] = array_pad(explode('#', $uid, 2), 2, null);
    $q = idx()->prepare('select * from files where uid=?');
    $q->execute([$puid]);
    $r = $q->fetch();
    if (!$r) return null;
    if ($pg === null) return $r;
    foreach (heft_parts($r) as $x) if (($x['key'] ?? '') === $r['sha1'] . '#' . $pg) return $x;
    return null;
}

/** Stimmen eines Stücks für die Anzeige, sortiert: Instrument, ganze Dateien vor Heft-Stücken */
function piece_voices(string $piece): array
{
    $out = array_map(fn($r) => present($r), piece_rows($piece));
    usort($out, fn($a, $b) => strcmp($a['instrument'] ?: 'zzz', $b['instrument'] ?: 'zzz')
        ?: ($b['rating'] <=> $a['rating'])
        ?: (($a['kind'] === 'video') <=> ($b['kind'] === 'video'))
        ?: (!empty($a['parent']) <=> !empty($b['parent'])));
    return $out;
}

// ------------------------------------------------------------------ Hochgeladene Dateien

function upload_dir(): string
{
    return cfg('upload_dir') ?? (dirname((string)cfg('user_db')) . '/uploads');
}

/** Hochgeladene Dateien als Zeilen im Format der files-Tabelle (id → Zeile) */
function upload_rows(bool $reload = false): array
{
    static $rows = null;
    if ($rows !== null && !$reload) return $rows;
    $rows = [];
    foreach (udb()->query('select * from uploads order by id') as $u) $rows[(int)$u['id']] = upload_row($u);
    return $rows;
}

function upload_by_id(int $id): ?array
{
    return upload_rows()[$id] ?? null;
}

function upload_by_sha(string $sha): ?array
{
    foreach (upload_rows() as $r) if ($r['sha1'] === $sha) return $r;
    return null;
}

function upload_row(array $u): array
{
    return [
        'id' => -(int)$u['id'], 'uid' => 'up/' . $u['id'], 'src' => 'up', 'label' => 'Hochgeladen',
        'relpath' => substr($u['sha1'], 0, 2) . '/' . $u['sha1'] . $u['ext'], 'folder' => ($u['folder'] ?? '') ?: 'Hochgeladen',
        'name' => $u['name'], 'title' => $u['title'], 'ext' => $u['ext'], 'kind' => $u['kind'], 'size' => (int)$u['size'],
        'mtime' => strtotime($u['created'] . ' UTC') ?: time(), 'sha1' => $u['sha1'], 'pages' => $u['pages'],
        'width' => null, 'height' => null, 'meta_title' => null, 'meta_author' => null, 'meta_subject' => null,
        'meta_keywords' => null, 'text' => (string)$u['text'], 'text_source' => 'upload', 'dance' => (string)$u['dance'],
        'tags' => (string)$u['tags'], 'piece' => (string)$u['piece'],
        'thumb' => is_file(upload_dir() . '/thumbs/' . $u['sha1'] . '.jpg') ? 1 : 0, 'dup' => 1, 'copy' => 1,
        'variant' => '', 'instrument' => (string)$u['instrument'], 'key' => $u['sha1'], 'parent' => null,
        'page_from' => null, 'page_to' => null, 'part_src' => null, 'cat' => $u['cat'] ?: 'noten', 'upload_id' => (int)$u['id'],
        'upload_user' => (string)($u['user'] ?? ''),
    ];
}

/** Datei-Pfad eines Uploads (für file.php) */
function upload_path(array $r): ?string
{
    $p = upload_dir() . '/' . $r['relpath'];
    return is_file($p) ? $p : null;
}

/** Suche in Uploads: Treffer-Zeilen (gleiche Filter wie search()) */
function upload_matches(array $terms, string $scope): array
{
    $out = [];
    foreach (upload_rows() as $r) {
        if ($terms) {
            $title = norm($r['title'] . ' ' . $r['name']);
            $body = $scope === 'title' ? $title : $title . ' ' . norm($r['text'] . ' ' . $r['tags'] . ' ' . $r['instrument'] . ' ' . $r['folder'] . ' hochgeladen');
            $inTitle = !array_filter($terms, fn($t) => !str_contains($title, $t));
            if (!$inTitle && array_filter($terms, fn($t) => !str_contains($body, $t))) continue;
            $out[] = [$r, $inTitle ? -150.0 : -1.0];
        } else {
            $out[] = [$r, 0.0];
        }
    }
    return $out;
}

/** Ordnerpfad aus Benutzereingabe säubern: "gs / Weihnachtslieder/" → "gs/Weihnachtslieder" ('' wenn ungültig) */
function clean_folder(string $path): string
{
    $segs = [];
    foreach (preg_split('~[/\\\\]+~', $path) as $s) {
        $s = trim(preg_replace('/[\x00-\x1f<>:"|?*]+/u', ' ', $s));
        $s = trim(preg_replace('/\s+/u', ' ', $s), ' .');
        if ($s !== '') $segs[] = mb_substr($s, 0, 80);
    }
    return count($segs) > 8 ? '' : implode('/', $segs);
}

/**
 * Ordnerliste für den Baum: Ordner des Index + Ordner der Uploads + leer angelegte Ordner.
 * n = Anzahl Dateien im Ordner samt Unterordnern (wie im Index).
 */
function all_folders(): array
{
    $by = [];
    foreach (idx()->query('select path, src, name, parent, depth, n from folders')->fetchAll() as $f) {
        if (!in_array($f['src'], hidden_srcs(), true)) $by[$f['path']] = $f;
    }
    $ensure = function (string $path) use (&$by) {
        $segs = explode('/', $path);
        for ($i = 1; $i <= count($segs); $i++) {
            $pp = implode('/', array_slice($segs, 0, $i));
            if (!isset($by[$pp])) $by[$pp] = ['path' => $pp, 'src' => $segs[0], 'name' => $segs[$i - 1],
                'parent' => $i > 1 ? implode('/', array_slice($segs, 0, $i - 1)) : '', 'depth' => $i - 1, 'n' => 0, 'virtual' => 1];
        }
    };
    foreach (udb()->query('select path from vfolders') as $v) $ensure($v['path']);
    // per Hochladen in einen Ordner verknüpfte, schon vorhandene Dateien
    foreach (udb()->query("select removed_folder from merged where removed_uid like 'link/%'") as $m) {
        $ensure($m['removed_folder']);
        $segs = explode('/', $m['removed_folder']);
        for ($i = 1; $i <= count($segs); $i++) $by[implode('/', array_slice($segs, 0, $i))]['n']++;
    }
    foreach (upload_rows() as $r) {
        if ($r['folder'] === 'Hochgeladen') continue;
        $ensure($r['folder']);
        $segs = explode('/', $r['folder']);
        for ($i = 1; $i <= count($segs); $i++) $by[implode('/', array_slice($segs, 0, $i))]['n']++;
    }
    $out = array_values($by);
    usort($out, fn($a, $b) => strcasecmp($a['path'], $b['path']));
    return $out;
}

/** Kategorien für neue Installationen (ohne Index-Skript) */
const DEFAULT_CATS = ['gs' => 'Griffschrift', 'noten' => 'Noten', 'texte' => 'Liedtext', 'gitarre' => 'Gitarre',
    'audio' => 'Hörbeispiel', 'sonstiges' => 'Sonstiges'];
/** Kategorien, die immer angeboten werden (auch leer), z. B. zum Hochladen */
const ALWAYS_CATS = ['audio', 'sonstiges'];

/** sha1 aller Dateien, die eine Mappen-Freigabe zeigen darf (alle Stimmen der Stücke) */
function list_share_shas(int $listId): array
{
    $q = udb()->prepare('select uid, sha1 from list_items where list_id=?');
    $q->execute([$listId]);
    $out = [];
    foreach ($q->fetchAll() as $r) {
        $out[explode('#', (string)$r['sha1'])[0]] = 1;
        $f = get_any_file((string)$r['uid']);
        if (!$f) continue;
        foreach (piece_rows(piece_of($f)) as $v) $out[$v['sha1']] = 1;
    }
    return $out;
}
