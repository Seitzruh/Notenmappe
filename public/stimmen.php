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
        if (isset($seen[$k]) || private_for_me($r)) continue;   // private Stimmen anderer nicht zeigen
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
function piece_voices(string $piece, ?array $rows = null): array
{
    $out = array_map(fn($r) => present($r), $rows ?? piece_rows($piece));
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
    if ($rows === null || $reload) {
        $rows = [];
        foreach (udb()->query('select * from uploads where deleted is null order by id') as $u) $rows[(int)$u['id']] = upload_row($u);   // ohne Papierkorb
    }
    // Demo: jeder Besucher sieht nur, was er selbst hochgeladen hat (Freigabe-Links zeigen es trotzdem)
    if (!demo() || !empty($GLOBALS['NM_SHARE'])) return $rows;
    $me = upload_key();
    return array_filter($rows, fn($r) => $r['upload_user'] === $me);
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
        'relpath' => substr($u['sha1'], 0, 2) . '/' . $u['sha1'] . $u['ext'], 'folder' => ($u['folder'] ?? '') ?: ($u['cat'] ?: 'noten'),   // ohne Ordner: direkt im Hauptordner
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

/**
 * Uploads übernehmen, die inzwischen in der Sammlung am PC liegen (deploy/uploads_holen.py legt sie
 * in den Sammlungsordner, das Einlesen nimmt sie in den Index auf): alle Verweise (Mappen, Favoriten,
 * Zuletzt, Bewertungen, Angaben, Korrekturen) auf die eingelesene Datei umhängen, dann den Upload entfernen.
 * Läuft beim Start der App (info) und kostet nur etwas, solange es Uploads gibt.
 */
function adopt_uploads(): int
{
    $U = udb();
    $ups = $U->query('select * from uploads')->fetchAll();
    if (!$ups) return 0;
    $q = idx()->prepare("select uid, src, title, dance, tags from files where sha1=? and parent is null and src<>'up' order by id limit 1");
    $n = 0;
    foreach ($ups as $u) {
        $q->execute([$u['sha1']]);
        $f = $q->fetch();
        if (!$f || !isset(cfg('sources')[$f['src']])) continue;   // nur übernehmen, was online auch abrufbar ist
        $old = 'up/' . $u['id'];
        $new = $f['uid'];
        $U->beginTransaction();
        foreach (['list_items', 'stars', 'recent', 'ratings', 'hidden', 'pinfo'] as $t) {
            $U->prepare("update or ignore $t set uid=? where uid=?")->execute([$new, $old]);
            $U->prepare("delete from $t where uid=?")->execute([$old]);   // Rest = war schon an der Datei
        }
        $U->prepare('update merged set keeper_uid=? where keeper_uid=?')->execute([$new, $old]);
        // Angaben aus dem Upload als Korrektur behalten, wo sie vom Einlesen abweichen
        $has = $U->prepare('select 1 from overrides where uid=?');
        $has->execute([$new]);
        if (!$has->fetchColumn()) {
            $diff = fn($a, $b) => (string)$a !== '' && (string)$a !== (string)$b;
            $row = [
                'title' => $diff($u['title'], $f['title']) ? $u['title'] : '',
                'dance' => $diff($u['dance'], $f['dance']) ? $u['dance'] : '',
                'tags' => $diff($u['tags'], $f['tags']) ? $u['tags'] : '',
                'cat' => $diff($u['cat'], $f['src']) ? $u['cat'] : null,
                'instrument' => (string)$u['instrument'] !== '' ? $u['instrument'] : null,
                'piece' => (string)$u['piece'] !== '' ? $u['piece'] : null,
            ];
            if (array_filter($row, fn($v) => $v !== null && $v !== '')) {
                $U->prepare('insert into overrides(uid, sha1, title, dance, tags, cat, instrument, piece) values(?,?,?,?,?,?,?,?)')
                    ->execute([$new, $u['sha1'], $row['title'], $row['dance'], $row['tags'], $row['cat'], $row['instrument'], $row['piece']]);
            }
        }
        $U->prepare('delete from overrides where uid=?')->execute([$old]);
        $U->prepare('delete from uploads where id=?')->execute([$u['id']]);
        $U->commit();
        @unlink(upload_dir() . '/' . substr($u['sha1'], 0, 2) . '/' . $u['sha1'] . $u['ext']);
        @unlink(upload_dir() . '/thumbs/' . $u['sha1'] . '.jpg');
        $n++;
    }
    if ($n) upload_rows(true);
    return $n;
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
        if ($r['folder'] === 'Hochgeladen' || private_for_me($r)) continue;
        $ensure($r['folder']);
        $segs = explode('/', $r['folder']);
        for ($i = 1; $i <= count($segs); $i++) $by[implode('/', array_slice($segs, 0, $i))]['n']++;
    }
    // private Ordner: für andere weglassen, für Besitzer markieren
    foreach ($by as $p => &$f) {
        $u = private_folder_owner($p);
        if ($u !== null && !is_owner() && $u !== ukey()) { unset($by[$p]); continue; }
        $f['private'] = isset(private_rules()['d'][$p]) ? 1 : ($u !== null ? 2 : 0);   // 1 = selbst privat, 2 = über Elternordner
    }
    unset($f);
    $out = array_values($by);
    usort($out, fn($a, $b) => strcasecmp($a['path'], $b['path']));
    return $out;
}

/** Kategorien für neue Installationen (ohne Index-Skript) */
const DEFAULT_CATS = ['gs' => 'Griffschrift', 'noten' => 'Noten', 'texte' => 'Liedtext', 'gitarre' => 'Gitarre',
    'audio' => 'Hörbeispiel', 'videos' => 'Lernvideo', 'sonstiges' => 'Sonstiges'];
/** Kategorien, die immer angeboten werden (auch leer), z. B. zum Hochladen */
const ALWAYS_CATS = ['audio', 'videos', 'sonstiges'];

/**
 * Alle Dateien eines Ordners samt Unterordnern (für Ordner-Freigaben): Sammlung am Server, Uploads und
 * hierher verknüpfte Dateien. Ergebnis: Liste von [Datei-Zeile, Ordner in dem sie hier erscheint], sortiert.
 */
function folder_tree_files(string $folder, string $sharer = ''): array
{
    $in = fn(string $f) => $f === $folder || str_starts_with($f, $folder . '/');
    // Freigabe eines Mitbenutzers: Privates anderer bleibt draußen (der Besitzer – '' – darf alles freigeben)
    $foreign = fn(array $r, string $where): bool => foreign_private($r, $sharer, $where);
    $out = [];
    $seen = [];
    $add = function (array $r, string $where) use (&$out, &$seen, $foreign) {
        if (isset($seen[$r['sha1']]) || isset(hidden_keys()[$r['key'] ?? $r['sha1']]) || $foreign($r, $where)) return;
        $seen[$r['sha1']] = 1;
        $out[] = [$r, $where];
    };
    $q = idx()->prepare('select * from files where parent is null and (folder = ? or substr(folder, 1, ?) = ?) order by folder, title');
    $q->execute([$folder, mb_strlen($folder) + 1, $folder . '/']);
    foreach ($q->fetchAll() as $r) if (!in_array($r['src'], hidden_srcs(), true)) $add($r, $r['folder']);
    foreach (upload_rows() as $r) if ($in($r['folder'])) $add($r, $r['folder']);
    // verknüpfte Dateien (gelöschte Dubletten bzw. zweiter Ordner)
    $bySha = null;
    foreach (merged() as $sha => $lst) foreach ($lst as [$mf]) {
        if (!$in((string)$mf) || isset($seen[$sha])) continue;
        $f = idx()->prepare('select * from files where sha1=? and parent is null order by id limit 1');
        $f->execute([$sha]);
        $r = $f->fetch();
        if ($r && in_array($r['src'], hidden_srcs(), true)) $r = null;
        if (!$r) {
            $bySha ??= array_column(upload_rows(), null, 'sha1');
            $r = $bySha[$sha] ?? null;
        }
        if ($r) $add($r, (string)$mf);
    }
    usort($out, fn($a, $b) => [$a[1], mb_strtolower($a[0]['title'])] <=> [$b[1], mb_strtolower($b[0]['title'])]);
    return $out;
}

/** Mappen einer Sammelmappe (eines Benutzers) in der Reihenfolge wie links in der App: [{id, name}] */
function group_lists(string $grp, string $user): array
{
    if ($grp === '') return [];
    $q = udb()->prepare("select id, name from lists where grp=? and coalesce(user, '')=? order by pos, id");
    $q->execute([$grp, $user]);
    return $q->fetchAll();
}

/** Gehört die Datei einem anderen, der sie privat gestellt hat? ($sharer '' = Besitzer, der darf alles freigeben) */
function foreign_private(array $r, string $sharer, ?string $where = null): bool
{
    if ($sharer === '') return false;
    $u = private_rules()['f'][$r['sha1']] ?? null;
    if ($u !== null && $u !== $sharer) return true;
    foreach (array_unique([$where ?? (string)$r['folder'], (string)$r['folder']]) as $fo) {
        $u = private_folder_owner($fo);
        if ($u !== null && $u !== $sharer) return true;
    }
    return false;
}

/**
 * Alle Stimmen eines Stücks, die eine Freigabe „mit allen Stimmen“ mitgibt: ohne Videos und Tonaufnahmen und
 * ohne das, was andere Benutzer privat gestellt haben.
 */
function share_voice_rows(string $piece, string $sharer): array
{
    static $memo = [];
    // ohne den erkannten Text: bei großen Ordnern würde der Speicher sonst nicht reichen
    return $memo["$sharer\n$piece"] ??= array_map(fn($r) => ['text' => ''] + $r, array_values(array_filter(piece_rows($piece),
        fn($r) => !in_array($r['kind'], ['video', 'audio'], true) && !foreign_private($r, $sharer))));
}

/** sha1 aller Dateien, die eine Mappen-Freigabe zeigen darf ($voices: auch alle Stimmen der Stücke) */
function list_share_shas(int $listId, bool $voices, string $sharer): array
{
    $q = udb()->prepare('select uid, sha1 from list_items where list_id=?');
    $q->execute([$listId]);
    $out = [];
    foreach ($q->fetchAll() as $r) {
        $out[explode('#', (string)$r['sha1'])[0]] = 1;
        if (!$voices) continue;
        $f = get_any_file((string)$r['uid']);
        if (!$f) continue;
        foreach (share_voice_rows(piece_of($f), $sharer) as $v) $out[$v['sha1']] = 1;
    }
    return $out;
}

// --------------------------------------------------------------- personalisierte Freigaben
// Der Browser dessen, der freigibt, stempelt jede Datei (stempel.js) und lädt die Kopie hoch.
// Der Link liefert dann nur diese Kopien aus, nie das Original.

/**
 * Alle Dateien, die eine Freigabe ausliefern darf: sha1 => Zeile der ganzen Datei (wie share_allows() in file.php).
 * '_pages': null = die ganze Datei; sonst die Seiten (aufsteigend), wenn nur einzelne Stücke eines Hefts
 * freigegeben sind – dann geht nicht das ganze Heft hinaus, sondern nur diese Seiten.
 */
function share_files(array $sh): array
{
    static $memo = [];
    $mk = (string)($sh['token'] ?? '');
    if ($mk !== '' && isset($memo[$mk])) return $memo[$mk];
    $bySha = function (string $sha): ?array {
        $q = idx()->prepare('select * from files where sha1=? and parent is null order by id limit 1');
        $q->execute([$sha]);
        return $q->fetch() ?: upload_by_sha($sha);
    };
    // Schlüssel sha1 oder sha1#seite (Stück in einem Heft) → Zeile
    $byRef = function (string $ref) use ($bySha): ?array {
        [$sha, $pg] = array_pad(explode('#', $ref, 2), 2, null);
        $r = $bySha((string)$sha);
        if (!$r || $pg === null) return $r;
        $parts = heft_parts($r);
        foreach ($parts as $x) if (($x['key'] ?? '') === $ref) return $x;
        foreach ($parts as $x) if ((int)$x['page_from'] <= (int)$pg && (int)$pg <= (int)($x['page_to'] ?? $x['page_from'])) return $x;
        return ['parent' => $r['uid'], 'page_from' => (int)$pg, 'page_to' => (int)$pg] + $r;   // Stück nicht mehr im Verzeichnis: nur diese Seite
    };
    $out = [];
    $add = function (?array $r) use (&$out, $bySha) {
        if (!$r) return;
        $sha = (string)$r['sha1'];
        $rng = !empty($r['parent']) && !empty($r['page_from']) ? [(int)$r['page_from'], max((int)$r['page_from'], (int)($r['page_to'] ?? 0))] : null;
        if (!isset($out[$sha])) {
            $base = empty($r['parent']) ? $r : $bySha($sha);
            if (!$base) return;
            $out[$sha] = $base + ['_pages' => $rng ? [$rng] : null];
        } elseif ($rng === null) $out[$sha]['_pages'] = null;
        elseif ($out[$sha]['_pages'] !== null) $out[$sha]['_pages'][] = $rng;
    };
    // auf Wunsch: alle Stimmen des Stücks
    $addVoices = function (array $f) use ($add, $sh) {
        if (!empty($sh['voices'])) foreach (share_voice_rows(piece_of($f), (string)($sh['user'] ?? '')) as $v) $add($v);
    };
    $addList = function (int $id) use ($add, $byRef, $addVoices) {
        $q = udb()->prepare('select uid, sha1 from list_items where list_id=?');
        $q->execute([$id]);
        foreach ($q->fetchAll() as $it) {
            if ((string)$it['uid'] === '') continue;   // Eintrag ohne Noten
            $f = get_any_file((string)$it['uid']) ?? $byRef((string)$it['sha1']);
            if (!$f) continue;
            $add($f);
            $addVoices($f);
        }
    };
    if ($sh['kind'] === 'file') {
        if ($f = $byRef((string)$sh['ref'])) { $add($f); $addVoices($f); }
    } elseif ($sh['kind'] === 'list') $addList((int)$sh['ref']);
    elseif ($sh['kind'] === 'group') {
        foreach (group_lists((string)$sh['ref'], (string)($sh['user'] ?? '')) as $l) $addList((int)$l['id']);
    } elseif ($sh['kind'] === 'folder') {
        foreach (folder_tree_files((string)$sh['ref'], (string)($sh['user'] ?? '')) as [$r]) { $add($r); $addVoices($r); }
    }
    // Seitenbereiche zu einer Seitenliste zusammenfassen; alle Seiten = ganze Datei
    foreach ($out as $sha => $f) {
        if ($f['_pages'] === null) continue;
        $n = (int)($f['pages'] ?? 0);
        $pl = [];
        foreach ($f['_pages'] as [$a, $b]) for ($i = $a; $i <= $b && ($n < 1 || $i <= $n); $i++) $pl[$i] = 1;
        ksort($pl);
        $out[$sha]['_pages'] = ($n > 0 && count($pl) >= $n) || !$pl ? null : array_keys($pl);
    }
    if ($mk !== '') $memo[$mk] = $out;
    return $out;
}

/** Dateiname der gestempelten Kopie: bei einzelnen Seiten eines Hefts hängt er von der Seitenauswahl ab */
function stamp_name(array $f): ?string
{
    $se = stamp_ext((string)$f['ext']);
    if ($se === null) return null;
    $pl = $se === '.pdf' ? ($f['_pages'] ?? null) : null;
    return $f['sha1'] . ($pl ? '_' . substr(sha1(implode(',', $pl)), 0, 10) : '') . $se;
}

/** Endung der gestempelten Kopie: PDF bleibt PDF, Bilder werden JPG; null = wird nicht personalisiert (Video, Ton …) */
function stamp_ext(string $ext): ?string
{
    $ext = strtolower($ext);
    if ($ext === '.pdf') return '.pdf';
    return in_array($ext, ['.jpg', '.jpeg', '.png', '.webp', '.gif', '.bmp', '.tif', '.tiff'], true) ? '.jpg' : null;
}

function stamp_dir(array $sh): string
{
    return upload_dir() . '/stamped/' . preg_replace('/[^0-9a-f]/', '', (string)$sh['pid']);
}

/** Gestempelte Kopie für eine personalisierte Freigabe: Pfad, false = noch nicht fertig (gesperrt), null = Dateiart ohne Stempel */
function stamp_file(array $sh, array $file)
{
    if (stamp_ext((string)$file['ext']) === null) return null;
    $f = share_files($sh)[(string)$file['sha1']] ?? null;
    if (!$f || (string)$sh['pid'] === '') return false;
    $p = stamp_dir($sh) . '/' . stamp_name($f);
    return is_file($p) ? $p : false;
}

/** Kopien gelöschter Freigaben entfernen (nur unter uploads/stamped, nie Originale) */
function stamp_gc(): void
{
    if (demo()) return;   // Demo: die Kopien der Beispiel-Freigaben bleiben (die Freigaben kommen beim täglichen Zurücksetzen wieder)
    $base = upload_dir() . '/stamped';
    if (!is_dir($base)) return;
    $live = array_flip(array_filter(udb()->query("select pid from shares where coalesce(pid, '') != ''")->fetchAll(PDO::FETCH_COLUMN)));
    foreach (scandir($base) ?: [] as $d) {
        if ($d === '.' || $d === '..' || isset($live[$d]) || !preg_match('/^[0-9a-f]{16}$/', $d)) continue;
        foreach (glob("$base/$d/*") ?: [] as $f) if (is_file($f)) @unlink($f);
        @rmdir("$base/$d");
    }
}
