<?php
// Notenmappe – © 2026 Helmut Seitz und Mitwirkende – AGPL-3.0-or-later, siehe LICENSE und NOTICE.md
// JSON-Schnittstelle der Notenmappe
declare(strict_types=1);
require __DIR__ . '/lib.php';

$a = $_GET['a'] ?? '';
$in = [];
if ($_SERVER['REQUEST_METHOD'] === 'POST') {
    $in = json_decode(file_get_contents('php://input') ?: '{}', true) ?: [];
}
$p = fn(string $k, $d = null) => $in[$k] ?? $_GET[$k] ?? $d;

// --------------------------------------------------------------- ohne Login
if ($a === 'login') {
    if (login((string)$p('user', ''), (string)$p('pass', ''))) json_out(['ok' => true]);
    json_out(['error' => 'Benutzer oder Passwort falsch'], 403);
}
if ($a === 'logout') {
    start_session();
    session_destroy();
    json_out(['ok' => true]);
}
if ($a === 'share_view') {
    json_out(share_view((string)$p('t', '')));
}

require_login();
// Demo-Betrieb: nur ansehen, Mappen, Favoriten, Bewertungen, Notizzettel und Freigaben – alles andere ist gesperrt
const DEMO_ACTIONS = ['info', 'folder_files', 'parts', 'folders', 'search', 'file', 'opened', 'rate', 'note_get', 'note_set',
    'star', 'toc_get', 'lists', 'list_create', 'list_rename', 'list_delete', 'list_group', 'group_rename', 'list_has',
    'lists_reorder', 'list_items', 'list_add', 'list_text_add', 'list_remove', 'list_reorder', 'item_update',
    'share_create', 'share_extra', 'share_recipients', 'share_renew', 'share_extend', 'share_groups', 'share_note',
    'shares', 'share_delete', 'trash', 'upload', 'upload_chunk', 'upload_delete', 'share_stamp_list', 'share_stamp'];
if (demo()) {
    if (!in_array($a, DEMO_ACTIONS, true)) json_out(['error' => 'Das geht in der Demo nicht – hier kann man nur ansehen, hochladen, Mappen anlegen, bewerten und freigeben.'], 403);
    demo_visitor();   // Cookie gleich am Anfang setzen (vor jeder Ausgabe)
}
$U = udb();
$I = idx();

switch ($a) {
    // ----------------------------------------------------------- Überblick
    case 'info':
        // Uploads, die inzwischen in der Sammlung am PC liegen, übernehmen (siehe adopt_uploads)
        try { adopt_uploads(); } catch (Throwable $e) { if (udb()->inTransaction()) udb()->rollBack(); error_log('adopt_uploads: ' . $e->getMessage()); }
        // Papierkorb: was dort länger als TRASH_DAYS Tage liegt, endgültig löschen
        try { trash_expire(); } catch (Throwable $e) { error_log('trash_expire: ' . $e->getMessage()); }
        // am PC umgewandelte Bilder (PNG → JPG): Angaben an die neue Datei hängen (siehe relink_converted)
        try { relink_converted(); } catch (Throwable $e) { error_log('relink_converted: ' . $e->getMessage()); }
        // am PC verschobene/umbenannte Dateien: Angaben an den neuen Pfad hängen (siehe relink_moved)
        try { relink_if_needed(); } catch (Throwable $e) { if (udb()->inTransaction()) udb()->rollBack(); error_log('relink_moved: ' . $e->getMessage()); }
        $meta = [];
        foreach ($I->query('select key, value from meta') as $r) $meta[$r['key']] = $r['value'];
        $sources = json_decode($meta['sources'] ?? '[]', true);
        $counts = [];
        $seenCat = [];
        foreach ($I->query('select uid, src, sha1 from files where parent is null') as $r) {
            if (in_array($r['src'], hidden_srcs(), true)) continue;   // z. B. Lernvideos nur am PC
            if (private_rules()['f'] || private_rules()['d']) {
                if (!isset($folderOf)) $folderOf = array_column($I->query('select uid, folder from files where parent is null')->fetchAll(), 'folder', 'uid');
                if (private_for_me(['sha1' => $r['sha1'], 'folder' => $folderOf[$r['uid']] ?? ''])) continue;
            }
            $c = item_cat($r);
            if (isset($seenCat[$c][$r['sha1']]) || isset(hidden_keys()[$r['sha1']])) continue;
            $seenCat[$c][$r['sha1']] = 1;
            $counts[$c] = ($counts[$c] ?? 0) + 1;
        }
        foreach (upload_rows() as $r) { if (private_for_me($r)) continue; $c = item_cat($r); $counts[$c] = ($counts[$c] ?? 0) + 1; }
        // neue Installation ohne Index: Standard-Kategorien für hochgeladene Noten
        $have = array_column($sources, 'key');
        foreach (DEFAULT_CATS as $k => $l) if (!in_array($k, $have, true)) $sources[] = ['key' => $k, 'label' => $l, 'cat' => $k, 'virtual' => true];
        // eigene Kategorien: erste Ebene selbst angelegter Ordner und hochgeladener Dateien
        $known = array_merge($have, array_keys(DEFAULT_CATS), ['up', 'text']);
        $own = [];
        foreach ($U->query('select path from vfolders') as $v) $own[explode('/', $v['path'])[0]] = 1;
        foreach (upload_rows() as $r) $own[item_cat($r)] = 1;
        foreach (overrides() as $o) if (!empty($o['cat'])) $own[$o['cat']] = 1;
        foreach (array_keys($own) as $k) {
            $k = (string)$k;
            if ($k !== '' && !in_array($k, $known, true)) $sources[] = ['key' => $k, 'label' => $k, 'cat' => $k, 'custom' => true];
        }
        foreach ($sources as &$s) {
            // Quellen, die nur einer anderen Kategorie zuarbeiten (gsb → gs), nicht als eigene Kategorie zeigen
            $s['alias'] = ($s['cat'] ?? $s['key']) !== $s['key'];
            $s['n'] = $counts[$s['key']] ?? 0;
            $s['available'] = isset(cfg('sources')[$s['key']]) || !empty($s['virtual']) || !empty($s['custom']);
        }
        unset($s);
        // leere Standard-Kategorien nicht anzeigen, wenn es schon eine Sammlung gibt
        $sources = array_values(array_filter($sources, fn($s) => empty($s['virtual']) || $s['n'] > 0 || count($have) === 0 || in_array($s['key'], ALWAYS_CATS, true)));
        // Kategorien fürs Hochladen: alle (auch solche, deren Sammlung nur am PC liegt, z. B. Lernvideo)
        $uploadCats = array_values(array_map(fn($s) => ['key' => $s['key'], 'label' => $s['label']],
            array_filter($sources, fn($s) => !$s['alias'] && $s['key'] !== 'up')));
        // Quellen ohne Dateien auf diesem Server (z. B. Lernvideos am Webspace) ausblenden – außer es gibt Uploads darin
        foreach ($sources as &$s) if (in_array($s['key'], hidden_srcs(), true) && $s['n'] > 0) $s['available'] = true;
        unset($s);
        $sources = array_values(array_filter($sources, fn($s) => !in_array($s['key'], hidden_srcs(), true) || $s['n'] > 0));
        $dances = [];
        $tags = [];
        foreach (array_merge($I->query('select uid, dance, tags from files')->fetchAll(), array_values(upload_rows())) as $r) {
            $ov = overrides()[$r['uid']] ?? null;
            $d = ($ov && $ov['dance']) ? ($ov['dance'] === '-' ? '' : $ov['dance']) : $r['dance'];
            if ($d !== '') $dances[$d] = ($dances[$d] ?? 0) + 1;
            foreach (array_filter(explode('|', $r['tags'])) as $t) $tags[$t] = ($tags[$t] ?? 0) + 1;
        }
        arsort($dances);
        $tags = array_diff_key($tags, $dances);
        arsort($tags);
        json_out([
            'app_name' => cfg('app_name') ?? 'Notenmappe',
            'built_at' => $meta['built_at'] ?? null,
            'sources' => $sources,
            'dances' => $dances,
            'tags' => $tags,
            'lists' => lists_overview(),
            'stars' => (int)$U->query('select count(*) from stars where user=' . $U->quote(ukey()))->fetchColumn(),
            'auth' => auth_enabled() && !demo(),
            'demo' => demo() ? (string)(cfg('demo')['text'] ?? '') : null,   // Hinweis für das Band oben (Demo-Betrieb)
            'demo_links' => demo() ? array_values((array)(cfg('demo')['links'] ?? [])) : [],   // z. B. Impressum, Datenschutz: [['t' => Text, 'u' => Adresse]]
            'demo_tips' => demo() ? array_values((array)(cfg('demo')['tipps'] ?? [])) : [],    // Vorschläge für die Begrüßung
            'user' => current_user(),
            'ukey' => ukey(),
            'admin' => user_can('admin'),
            'see_all' => user_can('see_all'),
            'can_upload' => user_can('upload'),
            'owner' => is_owner(),
            'fs_pending' => is_owner() ? fs_pending() : 0,
            'trash' => trash_count(),                // Einträge im Papierkorb, die man selbst zurückholen darf
            'trash_days' => TRASH_DAYS,
            'folder_icons' => (object)array_column($U->query('select path, icon from folder_icons')->fetchAll(), 'icon', 'path'),   // Änderungen an Ordnern/Stücken, die der PC noch nachziehen muss
            'authors' => pinfo_counts('author'),
            'psources' => pinfo_counts('source'),
            'rights' => pinfo_counts('rights'),
            'others_lists' => others_lists(),
            'instruments' => INSTRUMENTS,
            'uploads' => count(array_filter(upload_rows(), fn($r) => $r['mtime'] >= time() - NEW_DAYS * 86400)) + fresh_count(),   // „Neu hochgeladen“
            'upload_max' => upload_limit(),          // je Anfrage (größere Dateien gehen in Stücken)
            'upload_total_max' => upload_total_max(), // je Datei insgesamt
            'upload_cats' => $uploadCats,
        ]);

    // ----------------------------------------------------------- Struktur-Ansicht
    case 'folder_files':
        // Dateien genau dieses Ordners (ohne Unterordner), mit Anzahl der Stücke bei Heften
        $q = $I->prepare('select f.*, (select count(*) from files c where c.parent = f.uid) nparts
            from files f where f.folder = ? and f.parent is null');
        $q->execute([(string)$p('folder', '')]);
        $stars = [];
        foreach ($U->query('select sha1 from stars where user=' . $U->quote(ukey())) as $r) $stars[$r['sha1']] = 1;
        $out = [];
        $rows = $q->fetchAll();
        // Originale gelöschter Kopien, die früher in diesem Ordner lagen, verknüpft mitzeigen
        $fo = (string)$p('folder', '');
        $shas = [];
        foreach (merged() as $sha => $lst) foreach ($lst as [$mf]) if ($mf === $fo) $shas[$sha] = 1;
        if ($shas) {
            $ph = implode(',', array_fill(0, count($shas), '?'));
            $mq = $I->prepare("select f.*, (select count(*) from files c where c.parent = f.uid) nparts, 1 linkedhere
                from files f where f.parent is null and f.sha1 in ($ph) and f.folder != ?");
            $mq->execute([...array_keys($shas), $fo]);
            $seen = [];
            foreach ($mq->fetchAll() as $r) if (!isset($seen[$r['sha1']])) { $seen[$r['sha1']] = 1; $rows[] = $r; }
        }
        foreach (upload_rows() as $r) if ($r['folder'] === $fo) $rows[] = $r;
        foreach ($rows as $f) {
            if (isset(hidden_keys()[$f['key'] ?? $f['sha1']]) || private_for_me($f)) continue;
            $n = isset(user_tocs()[$f['sha1']]) ? count(user_tocs()[$f['sha1']]) : (int)$f['nparts'];
            $out[] = present($f, ['nparts' => $n, 'star' => isset($stars[$f['sha1']]), 'linkedhere' => !empty($f['linkedhere'])]);
        }
        usort($out, fn($a, $b) => strnatcasecmp(norm($a['title']), norm($b['title'])));
        json_out($out);

    case 'parts':
        $f = get_file_by($p('uid'), $p('h'));
        if (!$f) json_out(['error' => 'nicht gefunden'], 404);
        json_out(array_map(fn($x) => present($x), heft_parts($f)));

    case 'folders':
        json_out(all_folders());

    case 'vfolder_create':
        if (!user_can('upload')) json_out(['error' => 'Keine Berechtigung zum Hochladen'], 403);
        // leeren (virtuellen) Ordner anlegen, z. B. "gs/Weihnachtslieder"
        $path = clean_folder((string)$p('path', ''));
        if ($path === '') json_out(['error' => 'Bitte einen Ordnernamen angeben'], 400);
        // oberste Ebene = neue Kategorie (Filter); nicht doppelt zu einer bestehenden anlegen
        if (!str_contains($path, '/')) {
            foreach (cat_labels() + src_cats() as $k => $l) {
                if (mb_strtolower($path) === mb_strtolower((string)$k) || mb_strtolower($path) === mb_strtolower((string)$l))
                    json_out(['error' => "Die Kategorie „{$l}“ gibt es schon"], 400);
            }
        }
        $U->prepare('insert or ignore into vfolders(path) values(?)')->execute([$path]);
        json_out(['ok' => true, 'path' => $path]);

    case 'vfolder_delete':
        if (!user_can('upload')) json_out(['error' => 'Keine Berechtigung zum Hochladen'], 403);
        // nur leere, selbst angelegte Ordner
        $path = clean_folder((string)$p('path', ''));
        foreach (all_folders() as $f) if (($f['path'] === $path || str_starts_with($f['path'], $path . '/')) && $f['n'] > 0)
            json_out(['error' => 'Der Ordner ist nicht leer'], 400);
        $U->prepare('delete from vfolders where path=? or path like ?')->execute([$path, $path . '/%']);
        // Ordner der Sammlung am PC: dort den leeren Ordner auch entfernen
        if (str_contains($path, '/') && fs_is_pc_folder($path)) fs_add_op('rmdir', '', '', $path, '', '');
        json_out(['ok' => true]);

    // ----------------------------------------------------------- Ordnen wie im Datei-Explorer (ordnen.php)
    case 'fs_move':
        json_out(fs_move((array)$p('uids', []), (string)$p('to', ''), clean_folder((string)$p('from', ''))));

    case 'fs_delete':
        json_out(fs_delete((array)$p('uids', []), clean_folder((string)$p('from', ''))));

    // ----------------------------------------------------------- Papierkorb (ordnen.php)
    case 'trash':
        json_out(trash_list());

    case 'trash_restore':
        json_out(trash_restore((array)$p('ids', [])));

    case 'trash_delete':
        json_out(trash_delete((array)$p('ids', [])));

    // Symbol eines Hauptordners wählen ('' = wieder das vorgegebene)
    case 'folder_icon':
        if (!is_owner()) json_out(['error' => 'Das Symbol ändern darf nur der Besitzer'], 403);
        $path = clean_folder((string)$p('path', ''));
        if ($path === '' || str_contains($path, '/')) json_out(['error' => 'Ein Symbol gibt es nur für Hauptordner'], 400);
        $icon = mb_substr(trim(preg_replace('/[\x00-\x1f<>&"\']+/u', '', (string)$p('icon', '')) ?? ''), 0, 8);
        if ($icon === '') $U->prepare('delete from folder_icons where path=?')->execute([$path]);
        else $U->prepare('insert or replace into folder_icons(path, icon) values(?,?)')->execute([$path, $icon]);
        json_out(['ok' => true, 'icon' => $icon]);

    case 'fs_dir':
        json_out(fs_dir((string)$p('path', ''), (string)$p('to', '')));

    // ----------------------------------------------------------- Suche
    case 'search':
        json_out(search($p));

    case 'file':
        $f = get_file_by($p('uid'), $p('h'));
        if (!$f || private_for_me($f)) json_out(['error' => 'nicht gefunden'], 404);
        $key = $f['key'] ?? $f['sha1'];
        $same = $I->prepare('select folder, uid from files where sha1=? and parent is null order by folder');
        $same->execute([$f['sha1']]);
        $folders = $same->fetchAll();
        // hochgeladene Datei: ihr eigener (virtueller) Ordner gehört auch dazu
        if (($f['src'] ?? '') === 'up' && ($f['folder'] ?? '') !== '' && !in_array($f['folder'], array_column($folders, 'folder'), true))
            array_unshift($folders, ['folder' => $f['folder'], 'uid' => $f['uid']]);
        // Stimmen/Fassungen desselben Stücks (auch per Hand zugeordnete und hochgeladene)
        $vs = array_values(array_filter(piece_voices(piece_of($f)), fn($v) => $v['key'] !== $key
            && !($v['sha1'] === $f['sha1'] && empty($v['parent']) && empty($f['parent']))));
        $inlists = $U->prepare('select distinct l.id, l.name, l.grp from list_items i join lists l on l.id=i.list_id where (i.sha1=? or i.uid=?) and l.user=?');
        $inlists->execute([$key, $f['uid'], ukey()]);
        $star = $U->prepare('select 1 from stars where (sha1=? or uid=?) and user=' . $U->quote(ukey()));
        $star->execute([$key, $f['uid']]);
        $toc = null;
        if (empty($f['parent']) && $f['kind'] === 'pdf' && (int)$f['pages'] >= 2) {
            $toc = array_map(fn($x) => present($x), heft_parts($f));
        }
        $heftRow = null;
        if (!empty($f['parent'])) {
            $hq = $I->prepare('select * from files where uid=?');
            $hq->execute([$f['parent']]);
            if ($h = $hq->fetch()) $heftRow = present($h);
        }
        json_out(present($f, [
            'toc' => $toc,
            'toc_user' => isset(user_tocs()[$f['sha1']]),
            'heft_item' => $heftRow,
            'meta' => array_filter([
                'Titel' => $f['meta_title'], 'Autor' => $f['meta_author'],
                'Thema' => $f['meta_subject'], 'Stichwörter' => $f['meta_keywords'],
            ]),
            'text' => mb_substr((string)$f['text'], 0, 4000),
            'width' => $f['width'], 'height' => $f['height'],
            // echte Ordner + Ordner gelöschter Kopien (verknüpft)
            'folders' => array_merge($folders, empty($f['parent']) ? array_map(
                fn($x) => ['folder' => $x[0], 'uid' => null, 'linked' => true, 'name' => $x[1]], merged()[$f['sha1']] ?? []) : []),
            'versions' => $vs,
            'lists' => $inlists->fetchAll(),
            'star' => (bool)$star->fetchColumn(),
            'mynote' => my_note($f),
        ]));

    case 'opened':
        $f = get_file_by($p('uid'), $p('h'));
        if ($f) $U->prepare("insert or replace into recent(user, uid, sha1, opened) values(?,?,?,datetime('now'))")->execute([ukey(), $f['uid'], $f['key'] ?? $f['sha1']]);
        json_out(['ok' => true]);

    // ----------------------------------------------------------- Bewertung (1–5, 0 = löschen)
    case 'rate':
        $f = get_file_by($p('uid'), $p('h'));
        if (!$f) json_out(['error' => 'nicht gefunden'], 404);
        $key = $f['key'] ?? $f['sha1'];
        $r = max(0, min(5, (int)$p('r', 0)));
        if ($r) $U->prepare('insert or replace into ratings(user, key, uid, r) values(?,?,?,?)')->execute([ukey(), $key, $f['uid'], $r]);
        else $U->prepare('delete from ratings where user=? and key=?')->execute([ukey(), $key]);
        json_out(['ok' => true, 'rating' => $r]);

    // ----------------------------------------------------------- Favoriten
    // Notizzettel zum Stück (nur für den angemeldeten Benutzer)
    case 'note_get':
        $f = get_file_by($p('uid'), $p('h'));
        if (!$f || private_for_me($f)) json_out(['text' => '']);
        json_out(['text' => my_note($f)]);

    case 'note_set':
        $f = get_file_by($p('uid'), $p('h'));
        if (!$f || private_for_me($f)) json_out(['error' => 'nicht gefunden'], 404);
        $key = $f['key'] ?? $f['sha1'];
        $text = mb_substr(trim((string)$p('text', '')), 0, 2000);
        if ($text === '') $U->prepare('delete from notes where user=? and (sha1=? or uid=?)')->execute([ukey(), $key, $f['uid']]);
        else $U->prepare("insert or replace into notes(user, uid, sha1, text, updated) values(?,?,?,?,datetime('now'))")
            ->execute([ukey(), $f['uid'], $key, $text]);
        json_out(['text' => $text]);

    case 'star':
        $f = get_file_by($p('uid'), $p('h'));
        if (!$f) json_out(['error' => 'nicht gefunden'], 404);
        $key = $f['key'] ?? $f['sha1'];
        if ($p('on')) {
            $U->prepare('insert or replace into stars(user, uid, sha1) values(?,?,?)')->execute([ukey(), $f['uid'], $key]);
        } else {
            $U->prepare('delete from stars where (uid=? or sha1=?) and user=?')->execute([$f['uid'], $key, ukey()]);
        }
        json_out(['ok' => true]);

    // ----------------------------------------------------------- Inhaltsverzeichnisse von Heften
    case 'toc_get':
        $f = get_file_by(null, (string)$p('h'));
        if (!$f) json_out(['error' => 'nicht gefunden'], 404);
        $heads = [];
        $q = $I->prepare('select page, head from pagetext where sha1=? order by page');
        $q->execute([$f['sha1']]);
        foreach ($q->fetchAll() as $r) $heads[(int)$r['page']] = $r['head'];
        json_out([
            'title' => present($f)['title'], 'pages' => (int)$f['pages'], 'sha1' => $f['sha1'],
            'user' => isset(user_tocs()[$f['sha1']]),
            'entries' => isset(user_tocs()[$f['sha1']])
                ? array_values(array_map(fn($x) => ['t' => $x['t'], 'p' => (int)$x['p']] + (!empty($x['e']) ? ['e' => (int)$x['e']] : []), user_tocs()[$f['sha1']]))
                : array_map(fn($x) => ['t' => $x['title'], 'p' => (int)$x['page_from'], 'src' => $x['part_src']], heft_parts($f)),
            'heads' => $heads,
        ]);

    case 'toc_save':
        $f = get_file_by(null, (string)$p('h'));
        if (!$f) json_out(['error' => 'nicht gefunden'], 404);
        $ents = [];
        foreach ((array)$p('entries', []) as $e) {
            $t = trim((string)($e['t'] ?? ''));
            $pg = (int)($e['p'] ?? 0);
            $end = (int)($e['e'] ?? 0);
            if ($t !== '' && $pg >= 1 && $pg <= (int)$f['pages']) $ents[] = ['t' => $t, 'p' => $pg] + ($end > $pg ? ['e' => $end] : []);
        }
        if ($p('reset')) {
            $U->prepare('delete from tocs where sha1=?')->execute([$f['sha1']]);
        } else {
            usort($ents, fn($a, $b) => $a['p'] <=> $b['p']);
            $U->prepare("insert or replace into tocs(sha1, entries, offset, updated) values(?,?,?,datetime('now'))")
                ->execute([$f['sha1'], json_encode($ents, JSON_UNESCAPED_UNICODE), (int)$p('offset', 0)]);
        }
        json_out(['ok' => true]);

    case 'toc_parse':
        $f = get_file_by(null, (string)$p('h'));
        if (!$f) json_out(['error' => 'nicht gefunden'], 404);
        json_out(toc_parse($f, (string)$p('text', ''), $p('offset')));

    // ----------------------------------------------------------- Korrekturen
    case 'override':
        $f = get_file_by($p('uid'), $p('h'));
        if (!$f) json_out(['error' => 'nicht gefunden'], 404);
        $fields = ['title' => trim((string)$p('title', '')), 'dance' => trim((string)$p('dance', '')),
            'tags' => trim((string)$p('tags', '')), 'cat' => trim((string)$p('cat', '')) ?: null];
        if ($p('instrument') !== null) $fields['instrument'] = trim((string)$p('instrument'));
        // geänderter Titel: Stück neu zuordnen (z. B. Schreibfehler behoben → passt zu den vorhandenen Fassungen),
        // außer das Stück wurde von Hand einem anderen zugeordnet
        if ($fields['title'] !== '') {
            $ov = overrides()[$f['uid']] ?? null;
            $manual = $ov && ($ov['piece'] ?? '') !== '' && $ov['piece'] !== piece_key((string)($ov['title'] ?: $f['title']));
            if (!$manual) $fields['piece'] = piece_key($fields['title']);
        }
        if ($f['src'] === 'up') {
            if (isset($fields['piece'])) $U->prepare('update uploads set piece=? where id=?')->execute([$fields['piece'], $f['upload_id']]);
            $U->prepare('update uploads set title=?, dance=?, tags=?, cat=coalesce(?, cat), instrument=coalesce(?, instrument) where id=?')->execute([
                $fields['title'] ?: $f['title'], $fields['dance'] === '-' ? '' : ($fields['dance'] ?: $f['dance']),
                $fields['tags'] === '-' ? '' : $fields['tags'], $fields['cat'],
                isset($fields['instrument']) ? ($fields['instrument'] === '-' ? '' : $fields['instrument']) : null,
                $f['upload_id']]);
        } else {
            set_override($f, $fields);
        }
        json_out(['ok' => true]);

    // Komponist/Autor, Quelle, Rechte
    case 'pinfo':
        $f = get_file_by($p('uid'), $p('h'));
        if (!$f) json_out(['error' => 'nicht gefunden'], 404);
        $v = [];
        foreach (['author', 'source', 'rights'] as $k) if ($p($k) !== null) $v[$k] = $p($k);
        pinfo_save($f, $v);
        json_out(['ok' => true]);

    // Angaben für viele Stücke auf einmal (nur die übergebenen Felder ändern)
    case 'pinfo_bulk':
        $v = [];
        foreach (['author', 'source', 'rights'] as $k) if ($p($k) !== null) $v[$k] = $p($k);
        $n = 0;
        if ($v) foreach (array_slice((array)$p('uids', []), 0, 5000) as $uid) {
            $f = get_file_by((string)$uid, null);
            if ($f) { pinfo_save($f, $v); $n++; }
        }
        json_out(['ok' => true, 'n' => $n]);

    // ----------------------------------------------------------- Stimmen eines Stücks verknüpfen
    case 'piece_link':
        // Datei uid als weitere Stimme zum Stück der Datei "to" legen
        $f = get_file_by($p('uid'), null);
        $t = get_file_by($p('to'), null);
        if (!$f || !$t) json_out(['error' => 'nicht gefunden'], 404);
        set_piece($f, piece_of($t));
        json_out(['ok' => true, 'piece' => piece_of($t)]);

    case 'piece_unlink':
        $f = get_file_by($p('uid'), null);
        if (!$f) json_out(['error' => 'nicht gefunden'], 404);
        set_piece($f, 'eigen:' . $f['uid']);
        json_out(['ok' => true]);

    // ----------------------------------------------------------- Hochladen
    case 'upload':
        if (!user_can('upload')) json_out(['error' => 'Keine Berechtigung zum Hochladen'], 403);
        json_out(handle_upload());

    // Nachziehen nach Verschieben: ?a=relink&dry=1 zeigt nur an, ?a=relink hängt um, ?a=relink&last=1 letzter Lauf
    case 'relink':
        if (!is_owner()) json_out(['error' => 'Nur der Besitzer'], 403);
        if ($p('last')) {
            $U->exec('create table if not exists relink_state(key text primary key, value text)');
            json_out(json_decode((string)$U->query("select value from relink_state where key='last'")->fetchColumn() ?: '{}', true) ?: []);
        }
        json_out(relink_moved((bool)$p('dry', false)));

    // privat / für alle sichtbar: Datei (kind=file, h=sha1) oder Ordner (kind=folder, path)
    case 'private_set':
        $on = (bool)$p('on', true);
        if ($p('kind') === 'folder') {
            if (!is_owner()) json_out(['error' => 'Nur der Besitzer kann Ordner privat stellen'], 403);
            $path = clean_folder((string)$p('path', ''));
            if ($path === '') json_out(['error' => 'Ordner fehlt'], 400);
            $key = 'd:' . $path;
        } else {
            $f = get_file_by($p('uid'), $p('h'));
            if (!$f || private_for_me($f)) json_out(['error' => 'nicht gefunden'], 404);
            // Besitzer: alles; andere: nur, was sie selbst hochgeladen haben
            if (!is_owner() && !(($f['src'] ?? '') === 'up' && ($f['upload_user'] ?? '') === upload_key()))
                json_out(['error' => 'Privat stellen darf nur der Besitzer oder wer die Datei hochgeladen hat'], 403);
            $key = 'f:' . $f['sha1'];
        }
        if ($on) $U->prepare('insert or replace into private(key, user) values(?, ?)')->execute([$key, ukey()]);
        else $U->prepare('delete from private where key=?')->execute([$key]);
        json_out(['ok' => true, 'private' => $on]);

    // große Dateien (Videos) in Stücken: jedes Stück passt unter die PHP-Grenze des Webspace
    case 'upload_chunk':
        if (!user_can('upload')) json_out(['error' => 'Keine Berechtigung zum Hochladen'], 403);
        json_out(handle_upload_chunk());

    case 'upload_delete':
        $f = get_file_by($p('uid'), null);
        if (!$f || $f['src'] !== 'up') json_out(['error' => 'Nur hochgeladene Dateien können gelöscht werden'], 400);
        if (!can_delete_upload($f)) json_out(['error' => 'Löschen darf nur, wer die Datei hochgeladen hat'], 403);
        if (demo()) fs_delete_upload($f);   // Demo: gleich endgültig (kein gemeinsamer Papierkorb)
        else fs_trash_upload($f);   // in den Papierkorb, endgültig erst nach TRASH_DAYS Tagen
        json_out(['ok' => true]);

    // ----------------------------------------------------------- Listen
    case 'lists':
        json_out(lists_overview());

    case 'list_create':
        $name = trim((string)$p('name', ''));
        if ($name === '') json_out(['error' => 'Name fehlt'], 400);
        $pos = (int)$U->query('select coalesce(max(pos),0)+1 from lists where user=' . $U->quote(ukey()))->fetchColumn();
        $U->prepare('insert into lists(name, pos, user, grp) values(?,?,?,?)')->execute([$name, $pos, ukey(), trim((string)$p('grp', ''))]);
        $id = (int)$U->lastInsertId();
        // optional: Inhalte eines Ordners oder einer Suche übernehmen
        $add = $p('uids', []);
        if ($p('folder')) {
            $q = $I->prepare("select uid from files where folder=? or folder like ? order by folder, title");
            $q->execute([$p('folder'), $p('folder') . '/%']);
            $add = array_column($q->fetchAll(), 'uid');
        }
        if ($add) list_add($id, $add);
        json_out(['id' => $id, 'lists' => lists_overview()]);

    case 'list_rename':
        own_list((int)$p('id'));
        $U->prepare("update lists set name=?, updated=datetime('now') where id=?")->execute([trim((string)$p('name')), (int)$p('id')]);
        json_out(['lists' => lists_overview()]);

    case 'list_delete':
        own_list((int)$p('id'));
        $U->prepare('delete from list_items where list_id=?')->execute([(int)$p('id')]);
        $U->prepare('delete from lists where id=?')->execute([(int)$p('id')]);
        $U->prepare("delete from shares where kind='list' and ref=?")->execute([(string)(int)$p('id')]);
        stamp_gc();
        json_out(['lists' => lists_overview()]);

    // Mappe in eine Sammelmappe legen ('' = herausnehmen)
    case 'list_group':
        own_list((int)$p('id'));
        $U->prepare('update lists set grp=? where id=?')->execute([trim((string)$p('grp', '')), (int)$p('id')]);
        json_out(['lists' => lists_overview()]);

    // Sammelmappe umbenennen (alle Mappen darin)
    case 'group_rename':
        $to = trim((string)$p('to', ''));
        if ($to === '') json_out(['error' => 'Name fehlt'], 400);
        $U->prepare('update lists set grp=? where grp=? and user=?')->execute([$to, (string)$p('from'), ukey()]);
        // Freigabe-Links der Sammelmappe gehen mit
        $U->prepare("update shares set ref=?, title=? where kind='group' and ref=? and user=?")->execute([$to, $to, (string)$p('from'), ukey()]);
        json_out(['lists' => lists_overview()]);

    // In welchen eigenen Mappen liegen diese Einträge schon? → {Mappe: Anzahl}
    case 'list_has':
        $uids = array_slice((array)$p('uids', []), 0, 200);
        $q = $U->prepare('select distinct l.id from list_items i join lists l on l.id=i.list_id where (i.sha1=? or i.uid=?) and l.user=?');
        $has = [];
        foreach ($uids as $uid) {
            $f = get_file_by((string)$uid, null);
            if (!$f) continue;
            $q->execute([$f['key'] ?? $f['sha1'], $f['uid'], ukey()]);
            foreach ($q->fetchAll(PDO::FETCH_COLUMN) as $lid) $has[$lid] = ($has[$lid] ?? 0) + 1;
        }
        json_out(['has' => (object)$has]);

    case 'lists_reorder':
        $st = $U->prepare('update lists set pos=? where id=? and user=' . $U->quote(ukey()));
        foreach (array_values((array)$p('ids', [])) as $i => $id) $st->execute([$i, (int)$id]);
        json_out(['lists' => lists_overview()]);

    case 'list_items':
        can_read_list((int)$p('id'));
        json_out(list_items((int)$p('id')));

    case 'list_add':
        own_list((int)$p('id'));
        $n = list_add((int)$p('id'), (array)$p('uids', []));
        json_out(['added' => $n, 'lists' => lists_overview()]);

    // ----------------------------------------------------------- Benutzer (nur mit Recht „Benutzer verwalten“)
    case 'users':
        if (!user_can('admin')) json_out(['error' => 'Keine Berechtigung'], 403);
        $out = [];
        foreach (all_users() as $n => $u) $out[] = ['name' => $n, 'admin' => $u['admin'], 'see_all' => $u['see_all'], 'upload' => $u['upload'],
            'source' => $u['source'], 'owner' => $u['owner'], 'me' => $n === current_user()];
        json_out($out);

    case 'user_save':
        if (!user_can('admin')) json_out(['error' => 'Keine Berechtigung'], 403);
        $name = trim((string)$p('name', ''));
        $pass = (string)$p('password', '');
        if ($name === '' || mb_strlen($name) > 60 || preg_match('/[\x00-\x1f]/', $name)) json_out(['error' => 'Ungültiger Benutzername'], 400);
        $all = all_users();
        if (!empty($all[$name]['owner'])) json_out(['error' => 'Der Besitzer der Notenmappe kann hier nicht geändert werden'], 400);
        if (!isset($all[$name]) && $pass === '') json_out(['error' => 'Passwort fehlt'], 400);
        if ($pass !== '' && mb_strlen($pass) < 8) json_out(['error' => 'Passwort: mindestens 8 Zeichen'], 400);
        $row = $U->prepare('select * from users where name=?');
        $row->execute([$name]);
        $old = $row->fetch() ?: ['hash' => null];
        $U->prepare('insert or replace into users(name, hash, admin, see_all, upload) values(?,?,?,?,?)')->execute([
            $name, $pass !== '' ? password_hash($pass, PASSWORD_DEFAULT) : $old['hash'], $p('admin') ? 1 : 0, $p('see_all') ? 1 : 0, $p('upload') ? 1 : 0]);
        json_out(['ok' => true]);

    case 'user_delete':
        if (!user_can('admin')) json_out(['error' => 'Keine Berechtigung'], 403);
        $name = (string)$p('name', '');
        $u = all_users()[$name] ?? null;
        if (!$u) json_out(['error' => 'unbekannt'], 404);
        if ($u['owner'] || $name === current_user()) json_out(['error' => 'Diesen Benutzer kann man nicht löschen'], 400);
        if ($u['source'] === 'config') json_out(['error' => 'Dieser Benutzer steht in der Server-Konfiguration – bitte dort entfernen lassen'], 400);
        $U->prepare('delete from users where name=?')->execute([$name]);
        json_out(['ok' => true]);

    case 'list_text_add':
        // Eintrag ohne Noten (nur Titel/Notiz), z. B. Stück, das man auswendig spielt
        own_list((int)$p('id'));
        $title = trim((string)$p('title', ''));
        if ($title === '') json_out(['error' => 'Titel fehlt'], 400);
        $uid = 'text:' . bin2hex(random_bytes(6));
        $pos = $U->prepare('select coalesce(max(pos),0)+1 from list_items where list_id=?');
        $pos->execute([(int)$p('id')]);
        $U->prepare('insert into list_items(list_id, uid, sha1, title, pos, note) values(?,?,?,?,?,?)')
            ->execute([(int)$p('id'), $uid, $uid, $title, (int)$pos->fetchColumn(), trim((string)$p('note', ''))]);
        $U->prepare("update lists set updated=datetime('now') where id=?")->execute([(int)$p('id')]);
        json_out(['ok' => true, 'lists' => lists_overview()]);

    case 'list_remove':
        $U->prepare('delete from list_items where id=? and list_id in (select id from lists where user=?)')->execute([(int)$p('item'), ukey()]);
        json_out(['lists' => lists_overview()]);

    case 'list_reorder':
        own_list((int)$p('id'));
        $st = $U->prepare('update list_items set pos=? where id=? and list_id=?');
        foreach (array_values((array)$p('items', [])) as $i => $item) $st->execute([$i, (int)$item, (int)$p('id')]);
        json_out(['ok' => true]);

    case 'item_update':
        $fields = [];
        $vals = [];
        foreach (['done', 'star'] as $k) {
            if ($p($k) !== null) { $fields[] = "$k=?"; $vals[] = $p($k) ? 1 : 0; }
        }
        if ($p('note') !== null) { $fields[] = 'note=?'; $vals[] = (string)$p('note'); }
        // Titel nur bei Einträgen ohne Noten änderbar (sonst gilt der Titel der Datei)
        if ($p('title') !== null && trim((string)$p('title')) !== '') {
            $fields[] = "title=case when uid like 'text:%' then ? else title end";
            $vals[] = trim((string)$p('title'));
        }
        if ($fields) {
            $vals[] = (int)$p('item');
            $vals[] = ukey();
            $U->prepare('update list_items set ' . implode(',', $fields) . ' where id=? and list_id in (select id from lists where user=?)')->execute($vals);
        }
        json_out(['ok' => true]);

    // ----------------------------------------------------------- Freigaben
    case 'share_create':
        $kind = in_array($p('kind'), ['list', 'folder', 'group'], true) ? $p('kind') : 'file';
        $days = (int)$p('days', 30);
        $ref = (string)$p('ref');
        if ($kind === 'file') {
            $f = get_file_by(null, $ref);
            if (!$f) json_out(['error' => 'nicht gefunden'], 404);
            $title = present($f)['title'];
        } elseif ($kind === 'folder') {
            // ganzer Ordner samt Unterordnern (nur, was man selbst sehen darf)
            $ref = clean_folder($ref);
            if ($ref === '' || !in_array($ref, array_column(all_folders(), 'path'), true)) json_out(['error' => 'Ordner fehlt'], 404);
            $po = private_folder_owner($ref);
            if (!is_owner() && $po !== null && $po !== ukey()) json_out(['error' => 'Ordner fehlt'], 404);
            $segs = explode('/', $ref);
            $title = count($segs) > 1 ? end($segs) : (cat_labels()[$ref] ?? $ref);
        } elseif ($kind === 'group') {
            // Sammelmappe: alle eigenen Mappen darin (auch was später dazukommt)
            if ($ref === '' || !group_lists($ref, ukey())) json_out(['error' => 'Sammelmappe fehlt'], 404);
            $title = $ref;
        } else {
            $l = $U->prepare('select name from lists where id=? and user=?');
            $l->execute([(int)$ref, ukey()]);
            $title = $l->fetchColumn();
            if ($title === false) json_out(['error' => 'Mappe fehlt'], 404);
        }
        $note = mb_substr(trim((string)$p('note', '')), 0, 200);
        // für wen: eine Empfänger-Gruppe oder ein Name (jede Person bzw. Gruppe bekommt so ihren eigenen Link)
        $rg = (int)$p('group', 0);
        if ($rg && !isset(share_groups()[$rg])) json_out(['error' => 'Gruppe nicht gefunden'], 404);
        $holder = $rg ? '' : mb_substr(trim((string)$p('holder', '')), 0, 100);
        // gleiche Freigabe (gleiche Bemerkung, für denselben) gibt es schon und ist noch gültig? Dann denselben Link zeigen
        // personalisieren: Name bzw. Gruppe, Bestellnummer und Zeitpunkt kommen auf jede Seite (stempelt der Browser, siehe stempel.js)
        $pers = $p('pers') ? 1 : 0;   // Demo: die gestempelten Kopien löscht das tägliche Zurücksetzen
        $orderno = $pers ? mb_substr(trim((string)$p('orderno', '')), 0, 60) : '';
        if ($pers && !$rg && $holder === '' && $orderno === '') json_out(['error' => 'Zum Personalisieren bitte einen Namen, eine Gruppe oder eine Bestellnummer angeben'], 400);
        // auch alle Stimmen und Fassungen mitgeben? (sonst nur die Datei selbst bzw. was in Mappe oder Ordner liegt)
        $voices = $p('voices') ? 1 : 0;
        $old = $U->prepare("select token, expires from shares where kind=? and ref=? and user=? and coalesce(note, '')=?
            and coalesce(holder, '')=? and coalesce(rgroup, 0)=cast(? as integer)
            and coalesce(pers, 0)=cast(? as integer) and coalesce(orderno, '')=? and coalesce(voices, 0)=cast(? as integer)
            and (expires is null or expires > datetime('now')) order by expires is null desc, expires desc limit 1");
        $old->execute([$kind, $ref, ukey(), $note, $holder, $rg, $pers, $orderno, $voices]);
        if ($o = $old->fetch()) {
            // länger gewünscht als bisher: Ablauf verlängern
            if ($o['expires'] !== null) {
                $U->prepare("update shares set expires = case when cast(? as integer)>0 then max(expires, datetime('now', ?)) end where token=?")
                    ->execute([$days, "+$days days", $o['token']]);
            }
            json_out(['url' => 'share.html?t=' . $o['token'], 'existing' => true] + share_out(share_own($o['token'])));
        }
        $token = rtrim(strtr(base64_encode(random_bytes(12)), '+/', '-_'), '=');
        $U->prepare("insert into shares(token, kind, ref, title, expires, user, note, holder, rgroup) values(?,?,?,?, case when cast(? as integer)>0 then datetime('now', ?) end, ?, ?, ?, ?)")
            ->execute([$token, $kind, $ref, $title, $days, "+$days days", ukey(), $note, $holder, $rg ?: null]);
        if ($voices) $U->prepare('update shares set voices=1 where token=?')->execute([$token]);
        if ($pers) {
            $abc = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
            $code = 'NM-';
            for ($i = 0; $i < 8; $i++) $code .= $abc[random_int(0, strlen($abc) - 1)];
            $U->prepare('update shares set pers=1, orderno=?, pcode=?, pid=?, pat=? where token=?')
                ->execute([$orderno, $code, bin2hex(random_bytes(8)), gmdate('Y-m-d H:i:s'), $token]);
        }
        json_out(['url' => 'share.html?t=' . $token] + share_out(share_own($token)));

    case 'share_extra':
        // Stück, Mappe, Sammelmappe, Ordner: wie viele Dateien sind es, wie viele kämen mit allen Stimmen und Fassungen dazu?
        $kind = in_array($p('kind'), ['file', 'folder', 'group'], true) ? $p('kind') : 'list';
        $ref = (string)$p('ref');
        if ($kind === 'list') own_list((int)$ref);
        if ($kind === 'folder') $ref = clean_folder($ref);
        if ($kind === 'file' && (!($f = get_file_by(null, $ref)) || private_for_me($f))) json_out(['error' => 'nicht gefunden'], 404);
        $sh0 = ['kind' => $kind, 'ref' => $ref, 'user' => ukey(), 'token' => ''];
        $base = share_files($sh0);
        $more = array_diff_key(share_files(['voices' => 1] + $sh0), $base);
        json_out(['base' => count($base), 'extra' => count($more)]);

    case 'share_stamp_list':
        // personalisierte Freigabe: welche Dateien brauchen eine gestempelte Kopie, welche gibt es schon?
        $o = share_own((string)$p('token'));
        if (!$o || empty($o['pers'])) json_out(['error' => 'Freigabe nicht gefunden'], 404);
        $GLOBALS['NM_SHARE'] = true;   // dieselbe Sicht wie der Link (bewusst freigegeben)
        $files = [];
        foreach (share_files($o) as $sha => $f) {
            $sn = stamp_name($f);
            if ($sn === null) continue;
            // pages: nur diese Seiten (einzelne Stücke aus einem Heft), null = ganze Datei
            $files[] = ['h' => (string)$sha, 'ext' => strtolower((string)$f['ext']), 'name' => $f['name'], 'size' => (int)($f['size'] ?? 0),
                'npages' => (int)($f['pages'] ?? 0), 'pages' => str_ends_with($sn, '.pdf') ? $f['_pages'] : null, 'done' => is_file(stamp_dir($o) . '/' . $sn)];
        }
        json_out(['files' => $files] + share_out($o));

    case 'share_stamp':
        // gestempelte Kopie einer Datei hochladen, in Stücken (i von n) – Rohdaten im Rumpf
        $o = share_own((string)($_GET['token'] ?? ''));
        if (!$o || empty($o['pers'])) json_out(['error' => 'Freigabe nicht gefunden'], 404);
        $sha = preg_replace('/[^0-9a-f]/', '', (string)($_GET['h'] ?? ''));
        $GLOBALS['NM_SHARE'] = true;
        $f = share_files($o)[$sha] ?? null;
        $sn = $f ? stamp_name($f) : null;
        if ($sn === null) json_out(['error' => 'Datei gehört nicht zu dieser Freigabe'], 400);
        $se = substr($sn, strrpos($sn, '.'));
        $i = (int)($_GET['i'] ?? 0);
        $n = (int)($_GET['n'] ?? 1);
        if ($i < 0 || $n < 1 || $n > 400 || $i >= $n) json_out(['error' => 'ungültig'], 400);
        $dir = stamp_dir($o);
        if (!is_dir($dir) && !@mkdir($dir, 0775, true)) json_out(['error' => 'Ordner am Server kann nicht angelegt werden'], 500);
        $part = "$dir/$sn.part";
        $data = file_get_contents('php://input');
        if ($data === false || $data === '') json_out(['error' => 'Keine Daten angekommen (Datei zu groß für den Server?)'], 400);
        if ($i === 0) @unlink($part);
        elseif (!is_file($part)) json_out(['error' => 'Übertragung unterbrochen – bitte noch einmal'], 409);
        if (file_put_contents($part, $data, FILE_APPEND | LOCK_EX) === false) json_out(['error' => 'Speichern am Server fehlgeschlagen'], 500);
        if ($i === $n - 1) {
            $head = (string)file_get_contents($part, false, null, 0, 5);
            $ok = $se === '.pdf' ? str_starts_with($head, '%PDF') : str_starts_with($head, "\xFF\xD8");
            if (!$ok) { @unlink($part); json_out(['error' => 'Datei unlesbar'], 400); }
            // ältere Kopien derselben Datei (andere Seitenauswahl) entfernen
            foreach (glob("$dir/$sha*") ?: [] as $oldf) if (is_file($oldf) && !str_ends_with($oldf, '.part')) @unlink($oldf);
            rename($part, "$dir/$sn");
        }
        json_out(['ok' => true]);

    case 'share_recipients':
        // Empfängerliste speichern (Name + E-Mail), nur eigene Freigaben; die Freigabe gehört damit zu keiner Gruppe mehr
        $rs = clean_recipients($p('recipients', []));
        $U->prepare('update shares set recipients=?, rgroup=null where token=? and user=?')
            ->execute([json_encode($rs, JSON_UNESCAPED_UNICODE), (string)$p('token'), ukey()]);
        json_out(['ok' => true, 'recipients' => $rs]);

    case 'share_renew':
        // Link erneuern: alter Link wird ungültig, neuer Link mit gleichem Inhalt, Ablauf, Bemerkung und Empfängern
        $o = share_own((string)$p('token'));
        if (!$o) json_out(['error' => 'Freigabe nicht gefunden'], 404);
        $token = share_renew_row($o);
        json_out(['url' => 'share.html?t=' . $token] + share_out(share_own($token)));

    case 'share_extend':
        // Ablauf neu setzen: ab heute so viele Tage (0 = unbegrenzt) – auch für schon abgelaufene Links
        $days = max(0, min(3650, (int)$p('days', 30)));
        if (!share_own((string)$p('token'))) json_out(['error' => 'Freigabe nicht gefunden'], 404);
        $U->prepare("update shares set expires = case when cast(? as integer)>0 then datetime('now', ?) end where token=? and user=?")
            ->execute([$days, "+$days days", (string)$p('token'), ukey()]);
        json_out(share_out(share_own((string)$p('token'))));

    // ----------------------------------------------------------- Empfänger-Gruppen (z. B. „Kirchenchor“)
    case 'share_groups':
        json_out(array_values(share_groups()));

    case 'share_group_save':
        $name = mb_substr(trim((string)$p('name', '')), 0, 60);
        if ($name === '') json_out(['error' => 'Bitte einen Namen für die Gruppe angeben'], 400);
        $members = json_encode(clean_recipients($p('members', [])), JSON_UNESCAPED_UNICODE);
        $id = (int)$p('id', 0);
        if ($id) {
            if (!isset(share_groups()[$id])) json_out(['error' => 'Gruppe nicht gefunden'], 404);
            $U->prepare('update share_groups set name=?, members=? where id=? and user=?')->execute([$name, $members, $id, ukey()]);
        } else {
            $U->prepare('insert into share_groups(user, name, members) values(?,?,?)')->execute([ukey(), $name, $members]);
            $id = (int)$U->lastInsertId();
        }
        json_out(share_groups(true)[$id]);

    case 'share_group_delete':
        // Gruppe löschen: ihre Freigaben bleiben und behalten die bisherigen Mitglieder als eingetragene Empfänger
        $g = share_groups()[(int)$p('id', 0)] ?? null;
        if (!$g) json_out(['error' => 'Gruppe nicht gefunden'], 404);
        $U->prepare('update shares set recipients=?, rgroup=null where rgroup=? and user=?')
            ->execute([json_encode($g['members'], JSON_UNESCAPED_UNICODE), $g['id'], ukey()]);
        $U->prepare('delete from share_groups where id=? and user=?')->execute([$g['id'], ukey()]);
        json_out(['ok' => true]);

    case 'share_set_group':
        // Freigabe einer Gruppe zuordnen (deren Mitglieder sind dann die Empfänger)
        $g = share_groups()[(int)$p('group', 0)] ?? null;
        if (!$g) json_out(['error' => 'Gruppe nicht gefunden'], 404);
        if (!share_own((string)$p('token'))) json_out(['error' => 'Freigabe nicht gefunden'], 404);
        $U->prepare("update shares set rgroup=?, recipients='[]' where token=? and user=?")->execute([$g['id'], (string)$p('token'), ukey()]);
        json_out(share_out(share_own((string)$p('token'))));

    case 'share_group_renew':
        // jemand hat die Gruppe verlassen: alle noch gültigen Links der Gruppe erneuern (die alten gehen dann nicht mehr)
        $g = share_groups()[(int)$p('id', 0)] ?? null;
        if (!$g) json_out(['error' => 'Gruppe nicht gefunden'], 404);
        $q = $U->prepare("select * from shares where rgroup=? and user=? and (expires is null or expires > datetime('now')) order by created");
        $q->execute([$g['id'], ukey()]);
        $out = [];
        foreach ($q->fetchAll() as $o) $out[] = share_out(share_own(share_renew_row($o)));
        json_out($out);

    case 'share_note':
        $U->prepare('update shares set note=? where token=? and user=?')
            ->execute([mb_substr(trim((string)$p('note', '')), 0, 200), (string)$p('token'), ukey()]);
        // „Für wen“ gleich mit ändern, wenn mitgeschickt
        if ($p('holder') !== null) $U->prepare('update shares set holder=? where token=? and user=? and coalesce(pers, 0)=0')
            ->execute([mb_substr(trim((string)$p('holder', '')), 0, 100), (string)$p('token'), ukey()]);
        json_out(['ok' => true]);

    case 'shares':
        $q = $U->prepare('select * from shares where user=? order by created desc');
        $q->execute([ukey()]);
        json_out(array_map(fn($r) => share_out($r) + share_what($r), $q->fetchAll()));

    case 'share_delete':
        $U->prepare('delete from shares where token=? and user=?')->execute([(string)$p('token'), ukey()]);
        stamp_gc();
        json_out(['ok' => true]);

    default:
        json_out(['error' => 'unbekannte Aktion'], 400);
}

// =============================================================== Funktionen

/** Empfängerliste säubern: [{n: Name, e: E-Mail}], jede Adresse nur einmal */
function clean_recipients($in): array
{
    $rs = [];
    foreach ((array)$in as $r) {
        if (!is_array($r)) continue;
        $mail = mb_substr(trim((string)($r['e'] ?? '')), 0, 200);
        $name = mb_substr(trim((string)($r['n'] ?? '')), 0, 100);
        if ($mail === '' || !filter_var($mail, FILTER_VALIDATE_EMAIL)) continue;
        $rs[strtolower($mail)] = ['n' => $name, 'e' => $mail];
    }
    return array_values($rs);
}

/** Empfänger-Gruppen des angemeldeten Benutzers: id => ['id', 'name', 'members' => [{n, e}]] */
function share_groups(bool $reload = false): array
{
    static $g = null;
    if ($g === null || $reload) {
        $g = [];
        $q = udb()->prepare('select id, name, members from share_groups where user=? order by name collate nocase, id');
        $q->execute([ukey()]);
        foreach ($q->fetchAll() as $r) {
            $g[(int)$r['id']] = ['id' => (int)$r['id'], 'name' => (string)$r['name'], 'members' => json_decode($r['members'] ?: '[]', true) ?: []];
        }
    }
    return $g;
}

/** Eigene Freigabe zum Link (oder null) */
function share_own(string $token): ?array
{
    $q = udb()->prepare('select * from shares where token=? and user=?');
    $q->execute([$token, ukey()]);
    return $q->fetch() ?: null;
}

/** Freigabe für die App: Empfänger sind die Mitglieder der Gruppe, sonst die beim Link eingetragenen */
function share_out(array $r): array
{
    $g = !empty($r['rgroup']) ? (share_groups()[(int)$r['rgroup']] ?? null) : null;
    return ['recipients' => $g ? $g['members'] : (json_decode($r['recipients'] ?? '[]', true) ?: []),
        'rgroup' => $g ? $g['id'] : null,
        'pname' => $g ? $g['name'] : (string)($r['holder'] ?? '')] + $r;   // pname: Name auf den personalisierten Seiten
}

/**
 * Was genau hinter einer Freigabe steckt, für die Übersicht „Freigaben“:
 * what = lesbarer Inhalt, gone = gibt es nicht mehr, dazu das Ziel zum Öffnen (item bzw. lists)
 */
function share_what(array $r): array
{
    static $lists = null, $folders = null;
    $ref = (string)$r['ref'];
    if ($r['kind'] === 'list') {
        $lists ??= array_column(lists_overview(), null, 'id');
        $l = $lists[(int)$ref] ?? null;
        if (!$l) return ['what' => 'Mappe gibt es nicht mehr', 'gone' => true];
        $n = (int)$l['n'];
        return ['what' => ($l['grp'] ? $l['grp'] . ' › ' : '') . $l['name'] . ' · ' . ($n === 1 ? '1 Stück' : "$n Stücke")];
    }
    if ($r['kind'] === 'group') {
        $ls = group_lists($ref, ukey());
        if (!$ls) return ['what' => 'Sammelmappe gibt es nicht mehr', 'gone' => true];
        return ['what' => (count($ls) === 1 ? '1 Mappe: ' : count($ls) . ' Mappen: ') . implode(', ', array_column($ls, 'name')),
            'lists' => array_map('intval', array_column($ls, 'id'))];
    }
    if ($r['kind'] === 'folder') {
        $folders ??= array_flip(array_column(all_folders(), 'path'));
        $segs = explode('/', $ref);
        $segs[0] = cat_labels()[$segs[0]] ?? $segs[0];
        if (!isset($folders[$ref])) return ['what' => 'Ordner gibt es nicht mehr: ' . implode(' › ', $segs), 'gone' => true];
        return ['what' => implode(' › ', $segs) . ' · samt Unterordnern'];
    }
    $f = get_file_by(null, $ref);
    if (!$f) return ['what' => 'Stück gibt es nicht mehr', 'gone' => true];
    $item = present($f);
    $segs = array_filter(explode('/', (string)($item['folder'] ?? '')), 'strlen');
    if ($segs) $segs[0] = cat_labels()[$segs[0]] ?? $segs[0];
    return ['what' => implode(' › ', $segs), 'item' => $item];
}

/** Link erneuern: neuer Link mit gleichem Inhalt, Ablauf, Bemerkung, Empfängern und Gruppe – der alte geht nicht mehr */
function share_renew_row(array $o): string
{
    $U = udb();
    $token = rtrim(strtr(base64_encode(random_bytes(12)), '+/', '-_'), '=');
    $U->beginTransaction();
    $U->prepare('insert into shares(token, kind, ref, title, expires, user, note, recipients, rgroup, holder, pers, orderno, pcode, pid, pat, voices) values(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
        ->execute([$token, $o['kind'], $o['ref'], $o['title'], $o['expires'], $o['user'], $o['note'], $o['recipients'], $o['rgroup'] ?? null, $o['holder'] ?? '',
            (int)($o['pers'] ?? 0), $o['orderno'] ?? '', $o['pcode'] ?? '', $o['pid'] ?? '', $o['pat'] ?? null, (int)($o['voices'] ?? 0)]);
    $U->prepare('delete from shares where token=?')->execute([$o['token']]);
    $U->commit();
    return $token;
}

/**
 * Datei oder Stück in einem Heft finden.
 * uid: "src/pfad.pdf" bzw. "src/pfad.pdf#12";  h: sha1 bzw. "sha1#12" (Stück ab Seite 12)
 */
function get_file_by($uid, $h): ?array
{
    $I = idx();
    if ($uid && str_starts_with((string)$uid, 'up/')) return upload_by_id((int)substr((string)$uid, 3));
    if ($uid) {
        [$puid, $pg] = array_pad(explode('#', (string)$uid, 2), 2, null);
        $q = $I->prepare('select * from files where uid=?');
        $q->execute([$puid]);
        if ($r = $q->fetch()) return $pg === null ? $r : find_part($r, (string)$pg);
    }
    if ($h) {
        [$sha, $pg] = array_pad(explode('#', (string)$h, 2), 2, null);
        $q = $I->prepare('select * from files where sha1=? and parent is null order by id limit 1');
        $q->execute([$sha]);
        if ($r = $q->fetch()) return $pg === null ? $r : find_part($r, (string)$pg);
        if ($pg === null && ($u = upload_by_sha($sha))) return $u;
    }
    return null;
}

/** Stück eines Hefts, das auf Seite $pg beginnt (sonst das Stück, das diese Seite enthält). */
function find_part(array $parent, string $suffix): ?array
{
    $parts = heft_parts($parent);
    foreach ($parts as $x) if (($x['key'] ?? '') === $parent['sha1'] . '#' . $suffix) return $x;
    $pg = (int)$suffix;
    foreach ($parts as $x) if ((int)$x['page_from'] === $pg) return $x;
    foreach ($parts as $x) if ((int)$x['page_from'] <= $pg && $pg <= (int)$x['page_to']) return $x;
    return null;
}

/**
 * Eingefügtes Inhaltsverzeichnis (z. B. aus einem Webshop) auswerten.
 * Erkennt "Titel ..... 12", "Titel 12", "12 Titel", "7. Titel" (ohne Seite).
 * Gedruckte Seitenzahlen werden über den Seitentext auf PDF-Seiten umgerechnet (Versatz).
 */
function toc_parse(array $f, string $text, $offset): array
{
    $n = (int)$f['pages'];
    $lines = preg_split('/\R/u', $text);
    $ents = [];
    $nums = [];   // reine Zahlenzeilen (Seitenspalte, die beim Kopieren getrennt wurde)
    foreach ($lines as $l) {
        $l = trim(preg_replace('/\s+/u', ' ', $l));
        if (preg_match('/^\d{1,4}$/', $l)) { $nums[] = (int)$l; continue; }
        if ($l === '' || mb_strlen($l) < 3) continue;
        $page = null;
        $t = $l;
        if (preg_match('/^(.*?\pL.*?)[\s.·…_\-–]*\s(\d{1,4})$/u', $l, $m)) {
            $t = $m[1];
            $page = (int)$m[2];
        } elseif (preg_match('/^(\d{1,4})\s+(?!\d)(\pL.*)$/u', $l, $m)) {
            $page = (int)$m[1];
            $t = $m[2];
        }
        $t = trim(preg_replace('/^\d{1,3}[.)]\s*/u', '', $t), " .:·…_-–\t");
        if ($t === '' || !preg_match('/\pL{2}/u', $t)) continue;
        if (preg_match('/^(inhalt|inhaltsverzeichnis|seite|titel)$/iu', $t)) continue;
        $ents[] = ['t' => $t, 'n' => $page];
    }
    // Titel ohne Seitenzahl + gleich viele Zahlenzeilen → der Reihe nach zuordnen
    $nop = array_keys(array_filter($ents, fn($e) => $e['n'] === null));
    if ($nop && count($nop) === count($nums)) {
        foreach ($nop as $i => $k) $ents[$k]['n'] = $nums[$i];
    }
    // Seitentexte zum Abgleich
    $pt = [];
    $q = idx()->prepare('select page, text from pagetext where sha1=? order by page');
    $q->execute([$f['sha1']]);
    foreach ($q->fetchAll() as $r) $pt[(int)$r['page']] = $r['text'];
    // Inhaltsseiten (enthalten viele der Titel) nicht als Fundstelle werten
    $firstWords = array_filter(array_map(function ($e) {
        $w = array_values(array_filter(explode(' ', norm($e['t'])), fn($x) => strlen($x) >= 4));
        return $w[0] ?? null;
    }, $ents));
    foreach ($pt as $pg => $txt) {
        $c = 0;
        foreach ($firstWords as $w) if (str_contains($txt, $w)) $c++;
        if ($c >= 4) unset($pt[$pg]);
        else $pt[$pg] = mb_substr($txt, 0, 400);
    }
    $best = function (string $title) use ($pt): array {
        $words = array_filter(explode(' ', norm($title)), fn($w) => strlen($w) >= 3);
        if (!$words) return [0, 0.0];
        $bp = 0;
        $bs = 0.0;
        $phrase = norm($title);
        foreach ($pt as $pg => $txt) {
            $hit = 0;
            foreach ($words as $w) if (str_contains($txt, $w)) $hit++;
            $s = $hit / count($words);
            // ganzer Titel oben auf der Seite = sehr wahrscheinlich der Stückanfang
            if (strlen($phrase) >= 5 && str_contains(substr($txt, 0, 120), $phrase)) $s += 0.5;
            if ($s > $bs) { $bs = $s; $bp = $pg; }
        }
        return [$bp, $bs];
    };
    $diffs = [];
    foreach ($ents as &$e) {
        [$bp, $bs] = $best($e['t']);
        $e['match'] = $bs >= 0.6 ? $bp : null;
        if ($e['n'] !== null && $bs >= 0.75) $diffs[] = $bp - $e['n'];
    }
    unset($e);
    if ($offset === null || $offset === '') {
        $offset = 0;
        if ($diffs) {
            $c = array_count_values($diffs);
            arsort($c);
            $offset = (int)array_key_first($c);
        }
    }
    $offset = (int)$offset;
    $out = [];
    foreach ($ents as $e) {
        $p = $e['n'] !== null ? $e['n'] + $offset : $e['match'];
        $out[] = ['t' => $e['t'], 'p' => ($p !== null && $p >= 1 && $p <= $n) ? $p : null, 'printed' => $e['n'], 'found' => $e['match']];
    }
    // Liste ganz ohne Seitenzahlen: der Reihe nach auf die erkannten Stückanfänge verteilen,
    // wenn die Anzahl genau passt (zuverlässiger als einzelne Textfunde)
    $noPrinted = !array_filter($out, fn($x) => $x['printed'] !== null);
    if ($noPrinted && count($out) > 1) {
        $sq = idx()->prepare('select page_from from files where parent=? order by page_from');
        $sq->execute([$f['uid']]);
        $starts = array_map('intval', $sq->fetchAll(PDO::FETCH_COLUMN));   // automatisch erkannte Anfänge
        if (count($starts) !== count($out)) $starts = array_map(fn($x) => (int)$x['page_from'], heft_parts($f));
        if (count($starts) === count($out)) foreach ($out as $i => &$x) $x['p'] = $starts[$i];
        unset($x);
    }
    return ['entries' => $out, 'offset' => $offset, 'matched' => count($diffs), 'pages' => $n];
}

function search(callable $p): array
{
    $I = idx();
    $U = udb();
    $where = [];
    $args = [];
    $q = trim((string)$p('q', ''));
    $scope = $p('in', 'all');
    $rank = [];
    $snips = [];
    $useFts = false;

    if ($q !== '') {
        $terms = array_values(array_filter(explode(' ', norm($q))));
        $fts = [];
        foreach ($terms as $t) {
            if (strlen($t) >= 3) {
                $fts[] = ($scope === 'title' ? 'title : ' : '') . '"' . $t . '"';
            } else {
                $where[] = '(f.id in (select rowid from search where title like ?' . ($scope === 'title' ? '' : ' or path like ?') . '))';
                $args[] = "%$t%";
                if ($scope !== 'title') $args[] = "%$t%";
            }
        }
        if ($fts) {
            $useFts = true;
            $m = $I->prepare("select rowid, bm25(search, 10.0, 2.0, 5.0, 1.0) r,
                    snippet(search, 3, '«', '»', '…', 10) s, title like ? as intitle, title
                    from search where search match ?");
            $m->execute(['%' . $terms[0] . '%', implode(' AND ', $fts)]);
            foreach ($m->fetchAll() as $r) {
                // alle Suchwörter im Titel → immer vor Treffern nur im Text (z. B. Liederheft-Seite)
                $nt = norm((string)$r['title']);
                $allInTitle = !array_filter($terms, fn($t) => !str_contains($nt, $t));
                $rank[(int)$r['rowid']] = (float)$r['r'] - ($allInTitle ? 100.0 : 0.0);
                if (!$r['intitle'] && str_contains($r['s'], '«')) $snips[(int)$r['rowid']] = $r['s'];
            }
            if (!$rank && !user_tocs() && !upload_rows()) return ['total' => 0, 'items' => []];
        }
    }

    $srcs = array_filter(explode(',', (string)$p('src', '')));
    if ($srcs) {
        // Kategorie = Quellordner, außer bei Einträgen mit eigener Kategorie-Korrektur (werden in PHP geprüft)
        $ovu = cat_override_uids();
        $srcKeys = srcs_for_cats($srcs) ?: $srcs;
        $w = 'f.src in (' . implode(',', array_fill(0, count($srcKeys), '?')) . ')';
        array_push($args, ...$srcKeys);
        if ($ovu) {
            $ph = implode(',', array_fill(0, count($ovu), '?'));
            $w = "($w or f.uid in ($ph) or f.parent in ($ph))";
            array_push($args, ...$ovu, ...$ovu);
        }
        $where[] = $w;
    }
    $folder = (string)$p('folder', '');
    // deep=0: wie im Datei-Explorer nur die Dateien genau dieses Ordners, ohne Unterordner
    $deep = (string)$p('deep', '1') !== '0';
    if ($folder !== '') {
        if ($deep) {
            $where[] = '(f.folder = ? or f.folder like ?)';
            $args[] = $folder;
            $args[] = $folder . '/%';
        } else {
            $where[] = 'f.folder = ?';
            $args[] = $folder;
        }
    }
    // top = Hauptordner (oberste Ebene), mehrere mit Komma: Filter-Knöpfe in der Suche
    $tops = array_values(array_filter(explode(',', (string)$p('top', '')), fn($x) => $x !== ''));
    if ($tops) {
        $w = [];
        foreach ($tops as $t) {
            $w[] = '(f.folder = ? or substr(f.folder, 1, ?) = ?)';
            array_push($args, $t, mb_strlen($t) + 1, $t . '/');
        }
        $where[] = '(' . implode(' or ', $w) . ')';
    }
    $inFolder = fn(string $fo) => ($folder === '' || $fo === $folder || ($deep && str_starts_with($fo, $folder . '/')))
        && (!$tops || in_array(explode('/', $fo)[0], $tops, true));
    $kinds = array_filter(explode(',', (string)$p('kind', '')));
    if ($kinds) {
        $where[] = 'f.kind in (' . implode(',', array_fill(0, count($kinds), '?')) . ')';
        array_push($args, ...$kinds);
    }
    $dances = array_filter(explode(',', (string)$p('dance', '')));
    $tags = array_filter(explode(',', (string)$p('tag', '')));
    $special = $p('special');
    $pf = ['author' => (string)$p('author', ''), 'source' => (string)$p('psource', ''), 'rights' => (string)$p('rights', '')];
    $pfOn = array_filter($pf, fn($x) => $x !== '');
    if ($special === 'uploads') {   // nur neu Dazugekommenes: am PC neu eingelesen (hier) oder im Browser hochgeladen (unten)
        $fr = array_keys(fresh_shas());
        $where[] = $fr ? 'f.sha1 in (' . implode(',', array_fill(0, count($fr), '?')) . ')' : '0';
        array_push($args, ...$fr);
    }
    // Stücke in Heften nur beim Suchen/Filtern zeigen, beim Durchblättern nur ganze Dateien
    $hiddenK = hidden_keys();
    $includeParts = $q !== '' || $dances || $tags || $pfOn || in_array($special, ['stars', 'recent'], true);
    // Stücke in Heften werden immer gelesen: beim Durchblättern nur für die Tanzart-Auswahl gezählt, nicht gezeigt
    if ($hid = hidden_srcs()) {
        $where[] = 'f.src not in (' . implode(',', array_fill(0, count($hid), '?')) . ')';
        array_push($args, ...$hid);
    }
    $sql = 'select f.id, f.uid, f.src, f.label, f.relpath, f.folder, f.name, f.title, f.ext, f.kind, f.size, f.mtime,
            f.sha1, f.pages, f.dance, f.tags, f.piece, f.thumb, f.dup, f.text_source, f.variant, f.instrument,
            f.key, f.parent, f.page_from, f.page_to, f.part_src from files f'
        . ($where ? ' where ' . implode(' and ', $where) : '');
    $st = $I->prepare($sql);
    $st->execute($args);

    $stars = [];
    foreach ($U->query('select sha1 from stars where user=' . $U->quote(ukey())) as $r) $stars[$r['sha1']] = 1;
    $recent = [];
    if ($special === 'recent') {
        foreach ($U->query('select sha1, opened from recent where user=' . $U->quote(ukey()) . ' order by opened desc limit 100') as $r) $recent[$r['sha1']] = $r['opened'];
    }
    $pieceCount = [];
    // Fassungen zählen – ohne Quellen, die auf diesem Server fehlen (z. B. Videos am Webspace)
    $hidSql = hidden_srcs() ? ' where src not in (' . implode(',', array_map(fn($x) => $I->quote($x), hidden_srcs())) . ')' : '';
    foreach ($I->query("select piece, count(distinct key) n from files$hidSql group by piece") as $r) $pieceCount[$r['piece']] = (int)$r['n'];
    foreach (upload_rows() as $r) $pieceCount[piece_of($r)] = ($pieceCount[piece_of($r)] ?? 0) + 1;
    // umgehängte Stücke: beim neuen Stück zählen, beim alten abziehen
    $ovp = array_filter(overrides(), fn($o) => ($o['piece'] ?? '') !== '' && !str_starts_with((string)$o['uid'], 'up/'));
    if ($ovp) {
        $ph = implode(',', array_fill(0, count($ovp), '?'));
        $oq = $I->prepare("select uid, piece from files where uid in ($ph)");
        $oq->execute(array_keys($ovp));
        $orig = array_column($oq->fetchAll(), 'piece', 'uid');
        foreach ($ovp as $u => $o) {
            if (($orig[$u] ?? null) === $o['piece']) continue;
            $pieceCount[$o['piece']] = ($pieceCount[$o['piece']] ?? 0) + 1;
            if (isset($orig[$u])) $pieceCount[$orig[$u]] = max(1, ($pieceCount[$orig[$u]] ?? 1) - 1);
        }
    }
    $utocs = user_tocs();

    $ovAll = overrides();
    $bySha = [];   // Schlüssel: sha1 bzw. sha1#seite (exakte Kopien zusammenfassen)
    $minr = (string)$p('minr', '');
    $dfac = [];   // Tanzarten in der aktuellen Auswahl (ohne den Tanzart-Filter selbst) → nur passende anbieten
    $add = function (array $f, float $rk, ?string $snip, bool $facetOnly = false) use (&$dfac, &$bySha, $stars, $recent, $special, $dances, $tags, $pieceCount, $srcs, $minr, $pfOn, $hiddenK) {
        $key = $f['key'] ?? $f['sha1'];
        if (private_for_me($f)) return;   // privat: nur Besitzer und wer es privat gestellt hat
        // gelöschte (am PC noch nicht im Papierkorb) zeigt die App nicht mehr
        if (isset($hiddenK[$key])) return;
        if ($special === 'stars' && !isset($stars[$key])) return;
        if ($special === 'recent' && !isset($recent[$key])) return;
        $item = present($f);
        if ($srcs && !in_array($item['cat'], $srcs, true)) return;
        if ($tags && !array_intersect($tags, $item['tags'])) return;
        // Komponist, Quelle, Rechte ('offen' = ungeklärt)
        foreach ($pfOn as $k => $want) if ($item[$k] !== ($want === 'offen' ? '' : $want)) return;
        // Bewertungsfilter: „ab n Sternen“ zeigt nur Stücke mit mindestens n Sternen (unbewertete nicht), „nur bewertete“
        if ($minr === 'rated' && !$item['rating']) return;
        if (is_numeric($minr) && (int)$item['rating'] < (int)$minr) return;
        if ($item['dance'] !== '') $dfac[$item['dance']][$key] = 1;
        if ($facetOnly) return;
        if ($dances && !in_array($item['dance'], $dances, true)) return;
        if (isset($bySha[$key])) {
            // exakte Kopie (z. B. in einer anderen Spielliste) → zusammenfassen
            $bySha[$key]['also'][] = $f['folder'];
            return;
        }
        $item['also'] = [];
        $item['star'] = isset($stars[$key]);
        $item['versions'] = max(0, ($pieceCount[$item['piece']] ?? 1) - 1);
        $item['rank'] = $rk;
        if ($snip) $item['snippet'] = $snip;
        if ($special === 'recent') $item['opened'] = $recent[$key];
        $bySha[$key] = $item;
    };
    foreach ($st->fetchAll() as $f) {
        if ($useFts && !isset($rank[(int)$f['id']])) continue;
        // geänderter Titel ersetzt den ursprünglichen (meist eine Korrektur): beim Suchen nur im Titel zählt der neue
        if ($useFts && $scope === 'title' && ($ovT = norm((string)($ovAll[$f['uid']]['title'] ?? ''))) !== ''
            && array_filter($terms, fn($t) => !str_contains($ovT, $t))) continue;
        if ($f['parent'] && isset($utocs[$f['sha1']])) continue;   // eigenes Inhaltsverzeichnis ersetzt das automatische
        $add($f, $rank[(int)$f['id']] ?? 0, $snips[(int)$f['id']] ?? null, !$includeParts && $f['parent']);
    }
    // Im Browser hochgeladene Dateien
    {
        $uterms = $q !== '' ? array_values(array_filter(explode(' ', norm($q)))) : [];
        foreach (upload_matches($uterms, (string)$scope) as [$r, $rk]) {
            if (!$inFolder((string)$r['folder'])) continue;
            if ($kinds && !in_array($r['kind'], $kinds, true)) continue;
            // „Neu hochgeladen“: nur die letzten Tage – sonst gehören Uploads einfach in ihren Ordner
            if ($special === 'uploads' && $r['mtime'] < time() - NEW_DAYS * 86400) continue;
            $add($r, $rk, null);
        }
    }
    // Treffer beim Komponisten/Autor (nicht bei der Quelle)
    if ($q !== '' && $scope !== 'text') {
        $at = array_values(array_filter(explode(' ', norm($q))));
        $hid = hidden_srcs();
        foreach (pinfo() as $u => $r) {
            if ($r['author'] === '' || array_filter($at, fn($t) => !str_contains(norm($r['author']), $t))) continue;
            $f = get_file_by((string)$u, null);
            if (!$f || isset($bySha[$f['key'] ?? $f['sha1']]) || in_array($f['src'], $hid, true)) continue;
            if (!$inFolder((string)$f['folder'])) continue;
            if ($kinds && !in_array($f['kind'], $kinds, true)) continue;
            $add($f, -60.0, null);
        }
    }
    // selbst geänderte Titel (z. B. Suchbegriff „Holzhauer“ ergänzt) – der Suchindex kennt nur den ursprünglichen Titel
    if ($q !== '') {
        $ot = array_values(array_filter(explode(' ', norm($q))));
        $hid = hidden_srcs();
        foreach (overrides() as $u => $o) {
            $nt = norm((string)($o['title'] ?? ''));
            if ($nt === '' || array_filter($ot, fn($t) => !str_contains($nt, $t))) continue;
            $f = get_file_by((string)$u, null);
            if (!$f || in_array($f['src'], $hid, true)) continue;
            $k = $f['key'] ?? $f['sha1'];
            if (isset($bySha[$k])) { $bySha[$k]['rank'] = min($bySha[$k]['rank'], -120.0); unset($bySha[$k]['snippet']); continue; }
            if (!$inFolder((string)$f['folder'])) continue;
            if ($kinds && !in_array($f['kind'], $kinds, true)) continue;
            $add($f, -120.0, null);
        }
    }
    // Gelöschte Dubletten: Original auch im früheren Ordner und unter dem früheren Namen zeigen
    $mg = merged();
    if ($mg && ($folder !== '' || $q !== '')) {
        $qt = $q !== '' ? array_values(array_filter(explode(' ', norm($q)))) : [];
        $inF = $inFolder;
        $cand = [];
        foreach ($mg as $sha => $lst) {
            foreach ($lst as [$fo, $nm]) {
                $nameHit = $qt && !array_filter($qt, fn($t) => !str_contains(norm($nm), $t));
                if (($folder !== '' && $inF($fo)) || $nameHit) $cand[$sha] = ($cand[$sha] ?? false) || $nameHit;
            }
        }
        if ($cand) {
            $ph = implode(',', array_fill(0, count($cand), '?'));
            $cq = $I->prepare("select * from files where parent is null and sha1 in ($ph)");
            $cq->execute(array_keys($cand));
            foreach ($cq->fetchAll() as $f) {
                if (isset($bySha[$f['sha1']])) continue;
                if ($kinds && !in_array($f['kind'], $kinds, true)) continue;
                $virtFolder = (bool)array_filter($mg[$f['sha1']], fn($x) => $inF($x[0]));
                $okFolder = $inF($f['folder']) || $virtFolder;
                $okQ = $q === '' || isset($rank[(int)$f['id']]) || $cand[$f['sha1']];
                if (!$okFolder || !$okQ) continue;
                $add($f, $rank[(int)$f['id']] ?? -5.0, null);
            }
        }
    }

    // Stücke aus eigenen Inhaltsverzeichnissen
    if ($utocs) {
        $terms = $q !== '' ? array_values(array_filter(explode(' ', norm($q)))) : [];
        $ph = implode(',', array_fill(0, count($utocs), '?'));
        $pq = $I->prepare("select * from files where parent is null and sha1 in ($ph)");
        $pq->execute(array_keys($utocs));
        $ptq = $I->prepare('select page, text from pagetext where sha1=?');
        foreach ($pq->fetchAll() as $parent) {
            if ($srcs && !in_array(item_cat($parent), $srcs, true)) continue;
            if (!$inFolder((string)$parent['folder'])) continue;
            if ($kinds && !in_array($parent['kind'], $kinds, true)) continue;
            $ptxt = null;
            foreach (user_parts($parent) as $part) {
                $nt = norm($part['title']);
                $rk = 0.0;
                if ($terms) {
                    $inTitle = !array_filter($terms, fn($t) => !str_contains($nt, $t));
                    $ok = $inTitle;
                    if (!$ok && $scope !== 'title') {
                        if ($ptxt === null) {
                            $ptq->execute([$parent['sha1']]);
                            $ptxt = array_column($ptq->fetchAll(), 'text', 'page');
                        }
                        $body = $nt . ' ' . norm($parent['folder']);
                        for ($i = (int)$part['page_from']; $i <= (int)$part['page_to']; $i++) $body .= ' ' . ($ptxt[$i] ?? '');
                        $ok = !array_filter($terms, fn($t) => !str_contains($body, $t));
                    }
                    if (!$ok) continue;
                    $rk = $inTitle ? -150.0 : -1.0;
                }
                $add($part, $rk, null, !$includeParts);
            }
        }
    }
    // Lernvideos: Varianten eines Stücks (langsam, Ü-Tempo, 1. Teil …) im selben Ordner zu einer Zeile zusammenfassen
    $items = [];
    $groups = [];
    $vrank = fn($it) => $it['variant'] === '' ? 0 : (str_contains($it['variant'], 'Original') ? 1 : 2);
    foreach ($bySha as $it) {
        if ($it['kind'] !== 'video' && $it['kind'] !== 'audio') {
            $items[] = $it;
            continue;
        }
        $g = $it['folder'] . '|' . $it['piece'];
        if (!isset($groups[$g])) {
            $groups[$g] = count($items);
            $it['variants'] = [$it];
            $items[] = $it;
            continue;
        }
        $head = &$items[$groups[$g]];
        $head['variants'][] = $it;
        if ($vrank($it) < $vrank($head)) {   // „Original“/ohne Zusatz als Hauptzeile
            $vars = $head['variants'];
            $rk = min($head['rank'], $it['rank']);
            $head = $it;
            $head['variants'] = $vars;
            $head['rank'] = $rk;
        }
        unset($head);
    }
    foreach ($items as &$it) {
        if (isset($it['variants'])) {
            usort($it['variants'], fn($a, $b) => $vrank($a) <=> $vrank($b) ?: strnatcasecmp($a['variant'], $b['variant']));
            if (count($it['variants']) < 2) unset($it['variants']);
            else foreach ($it['variants'] as &$v) unset($v['variants']);
            unset($v);
        }
    }
    unset($it);

    $sort = (string)$p('sort', 'title') ?: 'title';
    // norm() je Text nur einmal berechnen (usort vergleicht n·log n mal)
    $nc = [];
    $coll = function ($a, $b) use (&$nc) {
        return strnatcasecmp($nc[$a] ??= norm((string)$a), $nc[$b] ??= norm((string)$b));
    };
    usort($items, match ($sort) {
        // Suchwort im Titel zuerst; in beiden Gruppen (und ohne Suchwort) 4- und 5-Sterne-Fassungen ganz oben (5 vor 4),
        // dann wie gefunden
        'rank' => fn($a, $b) => ($a['rank'] > -90) <=> ($b['rank'] > -90)
            ?: (($b['rating'] >= 4 ? $b['rating'] : 0) <=> ($a['rating'] >= 4 ? $a['rating'] : 0))
            ?: $a['rank'] <=> $b['rank'] ?: $coll($a['title'], $b['title']),
        'folder' => fn($a, $b) => $coll($a['folder'], $b['folder']) ?: $coll($a['title'], $b['title']),
        'new' => fn($a, $b) => $b['mtime'] <=> $a['mtime'],
        'dance' => fn($a, $b) => $coll($a['dance'] ?: 'zzz', $b['dance'] ?: 'zzz') ?: $coll($a['title'], $b['title']),
        'rating' => fn($a, $b) => $b['rating'] <=> $a['rating'] ?: $coll($a['title'], $b['title']),
        'opened' => fn($a, $b) => strcmp($b['opened'] ?? '', $a['opened'] ?? ''),
        default => fn($a, $b) => $coll($a['title'], $b['title']),
    });
    $total = count($items);
    $off = max(0, (int)$p('offset', 0));
    $lim = min(2000, max(1, (int)$p('limit', 200)));
    $page = array_slice($items, $off, $lim);
    // Treffer im Text eines Hefts: Seite merken, damit „Öffnen“ gleich dort aufschlägt
    if ($q !== '') {
        $terms = array_values(array_filter(explode(' ', norm($q)), fn($t) => strlen($t) >= 3));
        usort($terms, fn($a, $b) => strlen($b) <=> strlen($a));
        if ($terms) {
            $pq = $I->prepare('select page, text from pagetext where sha1=? order by page');
            foreach ($page as &$it) {
                if (!empty($it['from']) || ($it['pages'] ?? 1) < 3 || ($it['kind'] ?? '') !== 'pdf') continue;
                if (!array_filter($terms, fn($t) => !str_contains(norm($it['title']), $t)) ) continue;   // Titel passt: kein Sprung
                // 1. Stück im Inhaltsverzeichnis des Hefts mit passendem Titel → dessen Seite
                $hf = get_file_by($it['uid'], null);
                if ($hf) foreach (heft_parts($hf) as $pt) {
                    $pn = norm((string)$pt['title']);
                    if (!array_filter($terms, fn($t) => !str_contains($pn, $t))) { $it['hitpage'] = (int)$pt['page_from']; break; }
                }
                if (!empty($it['hitpage'])) continue;
                // 2. sonst die erste Seite mit dem Text – Inhaltsverzeichnis- und Werbeseiten überspringen
                $pq->execute([$it['sha1']]);
                $fallback = null;
                $adOnly = false;
                foreach ($pq->fetchAll() as $r) {
                    $nt = norm((string)$r['text']);
                    if (array_filter($terms, fn($t) => !str_contains($nt, $t))) continue;
                    if (is_ad_page($nt)) { $adOnly = true; continue; }
                    $isToc = str_contains($nt, 'inhalt') || preg_match_all('/\b\d{1,3}\b/', $nt) > 25;
                    if ($isToc) { $fallback ??= (int)$r['page']; continue; }
                    $it['hitpage'] = (int)$r['page'];
                    $adOnly = false;
                    break;
                }
                if (empty($it['hitpage']) && $fallback) { $it['hitpage'] = $fallback; $adOnly = false; }
                // nur auf Werbeseiten gefunden (Titel/Ordner passen nicht): Treffer verwerfen
                if ($adOnly && empty($it['hitpage'])) {
                    $hay = norm($it['title'] . ' ' . ($it['name'] ?? '') . ' ' . ($it['folder'] ?? '') . ' ' . implode(' ', $it['tags'] ?? []));
                    if (array_filter($terms, fn($t) => !str_contains($hay, $t))) $it['drop'] = true;
                }
            }
            unset($it);
            $n0 = count($page);
            $page = array_values(array_filter($page, fn($x) => empty($x['drop'])));
            $total -= $n0 - count($page);
        }
    }
    return ['total' => $total, 'items' => $page, 'dances' => array_map('count', $dfac)];
}

/** eigener Notizzettel zu einem Stück ('' = keiner) */
function my_note(array $f): string
{
    $q = udb()->prepare('select text from notes where user=? and (sha1=? or uid=?) limit 1');
    $q->execute([ukey(), $f['key'] ?? $f['sha1'], $f['uid']]);
    return (string)($q->fetchColumn() ?: '');
}

/** Mappen der anderen Benutzer (nur mit Recht „Mappen der anderen sehen“) */
function others_lists(): array
{
    if (!user_can('see_all')) return [];
    $q = udb()->prepare('select l.id, l.name, l.user, l.grp, count(i.id) n from lists l left join list_items i on i.list_id=l.id
        where l.user != ? group by l.id order by l.user, l.pos, l.id');
    $q->execute([ukey()]);
    $owner = owner_user();
    return array_map(fn($r) => $r + ['owner' => $r['user'] === '' ? $owner : $r['user']], $q->fetchAll());
}

/** Werbeseite eines Notenhefts (Verlagsprogramm, Bestellhinweise) – Treffer dort zählen nicht */
function is_ad_page(string $nt): bool
{
    static $marks = ['weitere notenausgaben', 'weitere ausgaben', 'notenausgaben fur', 'bestellnummer', 'bestell nr', 'best nr',
        'im fachhandel', 'erhaltlich bei', 'erhaltlich im', 'unser programm', 'verlagsprogramm', 'isbn', 'gesamtverzeichnis'];
    foreach ($marks as $m) if (str_contains($nt, $m)) return true;
    return false;
}

function lists_overview(): array
{
    $q = udb()->prepare("select l.id, l.name, l.pos, l.grp, count(i.id) n, sum(i.done) done
        from lists l left join list_items i on i.list_id=l.id
            and not exists(select 1 from uploads u where u.deleted is not null and i.uid = 'up/' || u.id)   -- nicht, was im Papierkorb liegt
        where l.user=? group by l.id order by l.pos, l.id");
    $q->execute([ukey()]);
    return $q->fetchAll();
}

function list_add(int $id, array $uids): int
{
    $U = udb();
    $I = idx();
    $pos = (int)$U->query("select coalesce(max(pos),0) from list_items where list_id=$id")->fetchColumn();
    $exists = $U->prepare('select 1 from list_items where list_id=? and sha1=?');
    $ins = $U->prepare('insert into list_items(list_id, uid, sha1, title, pos) values(?,?,?,?,?)');
    $n = 0;
    $U->beginTransaction();
    foreach ($uids as $uid) {
        $f = get_file_by($uid, null);
        if (!$f) continue;
        $key = $f['key'] ?? $f['sha1'];
        $exists->execute([$id, $key]);
        if ($exists->fetchColumn()) continue;
        $ins->execute([$id, $f['uid'], $key, present($f)['title'], ++$pos]);
        $n++;
    }
    $U->exec("update lists set updated=datetime('now') where id=$id");
    $U->commit();
    return $n;
}

function list_items(int $id): array
{
    $U = udb();
    $I = idx();
    $l = $U->prepare('select * from lists where id=?');
    $l->execute([$id]);
    $list = $l->fetch();
    if (!$list) json_out(['error' => 'Mappe fehlt'], 404);
    $it = $U->prepare('select * from list_items where list_id=? order by pos, id');
    $it->execute([$id]);
    $items = [];
    // hochgeladene Stücke im Papierkorb: nicht zeigen (der Eintrag bleibt, damit er nach dem Zurückholen wieder da ist)
    $gone = array_fill_keys($U->query("select 'up/' || id from uploads where deleted is not null")->fetchAll(PDO::FETCH_COLUMN), 1);
    foreach ($it->fetchAll() as $row) {
        if (isset($gone[(string)$row['uid']])) continue;
        if (str_starts_with((string)$row['uid'], 'text:')) {
            $items[] = ['title' => $row['title'], 'uid' => $row['uid'], 'sha1' => $row['uid'], 'key' => $row['uid'],
                'kind' => 'text', 'textonly' => true, 'label' => 'ohne Noten', 'cat' => 'text', 'url' => null, 'thumb' => null,
                'dance' => find_dance(norm((string)$row['title'])), 'tags' => [], 'folder' => '',
                'item' => (int)$row['id'], 'done' => (bool)$row['done'], 'star' => (bool)$row['star'], 'note' => $row['note']];
            continue;
        }
        $f = get_file_by($row['uid'], null);
        if (!$f && $row['sha1']) {   // Datei verschoben/umbenannt → über Inhalt wiederfinden
            $f = get_file_by(null, $row['sha1']);
            if ($f) $U->prepare('update list_items set uid=? where id=?')->execute([$f['uid'], $row['id']]);
        }
        if ($f && private_for_me($f)) continue;
        $base = $f ? present($f) : ['title' => $row['title'], 'missing' => true, 'uid' => $row['uid'], 'sha1' => $row['sha1']];
        $items[] = array_merge($base, [
            'item' => (int)$row['id'], 'done' => (bool)$row['done'], 'star' => (bool)$row['star'], 'note' => $row['note'],
        ]);
    }
    return ['list' => $list, 'items' => $items];
}

function share_view(string $token): array
{
    $s = udb()->prepare("select * from shares where token=? and (expires is null or expires > datetime('now'))");
    $s->execute([$token]);
    $sh = $s->fetch();
    if (!$sh) json_out(['error' => 'Diese Freigabe ist abgelaufen oder existiert nicht.'], 404);
    $GLOBALS['NM_SHARE'] = true;   // bewusste Freigabe: auch private Stücke zeigen
    udb()->prepare('update shares set hits=hits+1 where token=?')->execute([$token]);
    $tk = rawurlencode($token);
    // personalisiert: aus einem Heft gehen nur die freigegebenen Seiten hinaus – die Seitenzahlen in der Kopie
    // zählen deshalb neu (from/to); sfrom/sto sind die Seiten im Heft, für die Anzeige
    $sf = !empty($sh['pers']) ? share_files($sh) : [];
    $fileOut = function (array $f) use ($tk, $sf) {
        $from = $f['from'] ?? null;
        $to = $f['to'] ?? null;
        $pl = $sf[$f['sha1']]['_pages'] ?? null;
        $map = [];
        if ($pl && $from && strtolower((string)$f['ext']) === '.pdf') {
            $pos = array_flip($pl);
            $map = ['sfrom' => $from, 'sto' => $to];
            $from = ($pos[$from] ?? 0) + 1;
            $to = ($pos[$to ?? $map['sfrom']] ?? $from - 1) + 1;
        }
        return [
            'title' => $f['title'], 'name' => $f['name'], 'kind' => $f['kind'], 'pages' => $f['pages'], 'ext' => $f['ext'],
            'label' => $f['label'], 'sha1' => $f['sha1'], 'key' => $f['key'], 'instrument' => $f['instrument'], 'cat' => $f['cat'],
            'url' => $f['url'] ? $f['url'] . '&t=' . $tk : null,
            'heft' => $f['heft'] ?? null, 'from' => $from, 'to' => $to,
            'thumb' => $f['thumb'] ? $f['thumb'] . '&t=' . $tk : null,
        ] + $map;
    };
    // zuerst die freigegebene Datei, dann auf Wunsch alle anderen Stimmen und Fassungen des Stücks
    // ($skip: sha1, die ohnehin in der Liste stehen)
    $voicesOut = function (array $it, array $skip = []) use ($fileOut, $sh) {
        $voices = [$fileOut($it)];
        if (empty($sh['voices'])) return $voices;
        $rows = array_filter(share_voice_rows($it['piece'], (string)($sh['user'] ?? '')), fn($r) => !isset($skip[$r['sha1']]));
        foreach ($rows ? piece_voices($it['piece'], $rows) : [] as $v) {
            if ($v['url'] && $v['key'] !== $it['key']) $voices[] = $fileOut($v);
        }
        return $voices;
    };
    $items = [];
    if ($sh['kind'] === 'file') {
        $f = get_file_by(null, $sh['ref']);
        if ($f) { $pf = present($f); $items[] = ['title' => $pf['title'], 'dance' => $pf['dance'], 'voices' => $voicesOut($pf)]; }
    } elseif ($sh['kind'] === 'folder') {
        // Ordner: jede Datei einzeln, gruppiert nach Unterordner (relativ zum freigegebenen Ordner)
        $base = (string)$sh['ref'];
        $tree = folder_tree_files($base, (string)($sh['user'] ?? ''));
        $inTree = array_flip(array_map(fn($x) => $x[0]['sha1'], $tree));
        foreach ($tree as [$f, $where]) {
            $pf = present($f);
            $items[] = ['title' => $pf['title'], 'dance' => $pf['dance'], 'voices' => $voicesOut($pf, $inTree),
                'group' => str_replace('/', ' › ', ltrim(substr($where, strlen($base)), '/'))];
        }
    } else {
        // Mappe: die Stücke darin; auf Wunsch je Stück alle Stimmen (Instrumente), damit jeder Mitspieler seine sieht
        $addList = function (int $id, array $extra = []) use (&$items, $voicesOut) {
            foreach (list_items($id)['items'] as $it) {
                if (!empty($it['missing'])) continue;
                if (!empty($it['textonly'])) {
                    $items[] = ['title' => $it['title'], 'dance' => $it['dance'], 'note' => $it['note'] ?? '', 'voices' => [], 'textonly' => true] + $extra;
                    continue;
                }
                $items[] = ['title' => $it['title'], 'dance' => $it['dance'], 'note' => $it['note'] ?? '', 'voices' => $voicesOut($it)] + $extra;
            }
        };
        if ($sh['kind'] === 'group') {
            // Sammelmappe: alle Mappen darin in der Reihenfolge des Absenders; der Empfänger wählt eine Mappe (li = Nummer der Mappe)
            $lists = [];
            foreach (group_lists((string)$sh['ref'], (string)($sh['user'] ?? '')) as $i => $l) {
                $lists[] = $l['name'];
                $addList((int)$l['id'], ['li' => $i]);
            }
        } else {
            $addList((int)$sh['ref']);
        }
    }
    return ['title' => $sh['title'], 'kind' => $sh['kind'], 'expires' => $sh['expires'], 'items' => $items, 'lists' => $lists ?? null];
}

/** Korrektur speichern, ohne andere Felder derselben Zeile zu verlieren */
function set_override(array $f, array $fields): void
{
    $U = udb();
    $q = $U->prepare('select * from overrides where uid=?');
    $q->execute([$f['uid']]);
    $row = array_merge(['title' => '', 'dance' => '', 'tags' => '', 'cat' => null, 'instrument' => null, 'piece' => null], $q->fetch() ?: [], $fields);
    $U->prepare('insert or replace into overrides(uid, sha1, title, dance, tags, cat, instrument, piece) values(?,?,?,?,?,?,?,?)')
        ->execute([$f['uid'], $f['key'] ?? $f['sha1'], $row['title'], $row['dance'], $row['tags'], $row['cat'], $row['instrument'], $row['piece']]);
}

function set_piece(array $f, string $piece): void
{
    if ($f['src'] === 'up') udb()->prepare('update uploads set piece=? where id=?')->execute([$piece, $f['upload_id']]);
    else set_override($f, ['piece' => $piece]);
}

/** maximale Upload-Größe in Bytes laut PHP-Einstellungen */
function upload_limit(): int
{
    $b = function (string $v): int {
        $v = trim($v);
        $n = (int)$v;
        return match (strtolower(substr($v, -1))) { 'g' => $n << 30, 'm' => $n << 20, 'k' => $n << 10, default => $n };
    };
    return min($b(ini_get('upload_max_filesize') ?: '2M'), $b(ini_get('post_max_size') ?: '8M'));
}

/**
 * Hochladen (multipart): file = Datei (PDF/Bild/Audio/Video), thumb = Vorschaubild (JPEG, im Browser erzeugt),
 * meta = JSON {title, cat, instrument, dance, tags, text, pages, piece_uid, list_id, name}
 */
/** Größte erlaubte Datei (in Stücken hochgeladen): config 'upload_max_mb', Standard 500 MB */
function upload_total_max(): int
{
    return (int)(cfg('upload_max_mb') ?? 500) * 1048576;
}

/**
 * Ein Stück einer großen Datei annehmen (POST: token, index, total, size, chunk; beim letzten zusätzlich meta, thumb).
 * Die Stücke werden in upload_dir()/tmp/<token>.part aneinandergehängt; nach dem letzten geht es weiter wie beim normalen Hochladen.
 */
function handle_upload_chunk(): array
{
    $token = (string)($_POST['token'] ?? '');
    $index = (int)($_POST['index'] ?? -1);
    $total = (int)($_POST['total'] ?? 0);
    $size = (int)($_POST['size'] ?? 0);
    if (!preg_match('/^[a-z0-9]{16,64}$/', $token) || $index < 0 || $total < 1 || $index >= $total || $size < 1)
        json_out(['error' => 'Ungültiges Stück'], 400);
    if ($size > upload_total_max()) json_out(['error' => 'Datei zu groß (höchstens ' . round(upload_total_max() / 1048576) . ' MB)'], 400);
    if ($index === 0) demo_upload_check($size);
    $ch = $_FILES['chunk'] ?? null;
    if (!$ch || ($ch['error'] ?? 1) !== UPLOAD_ERR_OK) json_out(['error' => 'Stück nicht empfangen (Fehler ' . ($ch['error'] ?? -1) . ')'], 400);
    $dir = upload_dir() . '/tmp';
    if (!is_dir($dir) && !@mkdir($dir, 0775, true)) json_out(['error' => 'Upload-Ordner kann nicht angelegt werden'], 500);
    foreach (glob("$dir/*.part") ?: [] as $old) if (filemtime($old) < time() - 86400) @unlink($old);   // Abgebrochenes aufräumen
    $part = "$dir/$token.part";
    if ($index === 0) @unlink($part);
    elseif (!is_file($part)) json_out(['error' => 'Upload unterbrochen – bitte neu starten'], 409);
    $in = fopen($ch['tmp_name'], 'rb');
    $out = fopen($part, 'ab');
    if (!$in || !$out) json_out(['error' => 'Stück konnte nicht gespeichert werden'], 500);
    stream_copy_to_stream($in, $out);
    fclose($in);
    fclose($out);
    clearstatcache(true, $part);
    if (filesize($part) > $size) { @unlink($part); json_out(['error' => 'Upload fehlerhaft – bitte neu starten'], 400); }
    if ($index < $total - 1) return ['ok' => true, 'next' => $index + 1];
    if (filesize($part) !== $size) { @unlink($part); json_out(['error' => 'Datei unvollständig angekommen – bitte neu starten'], 400); }
    try {
        return handle_upload($part);
    } finally {
        @unlink($part);
    }
}

/** Demo: Grenzen fürs Hochladen (je Besucher und insgesamt, bis zum nächsten Zurücksetzen) */
function demo_upload_check(int $size): void
{
    if (!demo()) return;
    $q = udb()->prepare('select coalesce(sum(size), 0) from uploads where user=?');
    $q->execute([upload_key()]);
    if ((int)$q->fetchColumn() + $size > DEMO_UP_VISITOR)
        json_out(['error' => 'In der Demo kann jeder bis zu ' . round(DEMO_UP_VISITOR / 1048576) . ' MB hochladen – mehr passt nicht. Lösch etwas oder versuch es morgen wieder.'], 413);
    if ((int)udb()->query('select coalesce(sum(size), 0) from uploads')->fetchColumn() + $size > DEMO_UP_TOTAL)
        json_out(['error' => 'Der Platz für Uploads in der Demo ist für heute voll. Morgen ist wieder Platz.'], 413);
}

function handle_upload(?string $assembled = null): array
{
    $U = udb();
    $meta = json_decode((string)($_POST['meta'] ?? '{}'), true) ?: [];
    $fl = $assembled !== null ? ['tmp_name' => $assembled, 'name' => (string)($meta['name'] ?? 'datei'), 'error' => UPLOAD_ERR_OK] : ($_FILES['file'] ?? null);
    if (!$fl || ($fl['error'] ?? 1) !== UPLOAD_ERR_OK) {
        $err = $fl['error'] ?? -1;
        json_out(['error' => in_array($err, [UPLOAD_ERR_INI_SIZE, UPLOAD_ERR_FORM_SIZE], true)
            ? 'Datei zu groß (höchstens ' . round(upload_limit() / 1048576) . ' MB)' : 'Keine Datei empfangen (Fehler ' . $err . ')'], 400);
    }
    $kinds = ['.pdf' => 'pdf', '.jpg' => 'image', '.png' => 'image', '.webp' => 'image', '.gif' => 'image',
        '.mp3' => 'audio', '.m4a' => 'audio', '.wav' => 'audio', '.ogg' => 'audio',
        '.mp4' => 'video', '.m4v' => 'video', '.mov' => 'video', '.webm' => 'video'];
    $name = basename(str_replace('\\', '/', (string)($meta['name'] ?? $fl['name'])));
    $ext = strtolower('.' . pathinfo($name, PATHINFO_EXTENSION));
    if ($ext === '.jpeg') $ext = '.jpg';
    if (!isset($kinds[$ext])) json_out(['error' => 'Dateityp ' . $ext . ' wird nicht unterstützt (PDF, Bild, Audio, Video MP4/MOV/WEBM)'], 400);
    $kind = $kinds[$ext];
    // Inhalt prüfen, nicht nur die Endung
    $head = (string)file_get_contents($fl['tmp_name'], false, null, 0, 16);
    if ($kind === 'pdf' && !str_starts_with($head, '%PDF')) json_out(['error' => 'Das ist keine gültige PDF-Datei'], 400);
    if ($kind === 'image' && @getimagesize($fl['tmp_name']) === false) json_out(['error' => 'Das Bild ist nicht lesbar'], 400);
    if ($kind === 'video' && !(in_array(substr($head, 4, 4), ['ftyp', 'moov', 'mdat', 'wide', 'free', 'skip'], true)
            || str_starts_with($head, "\x1A\x45\xDF\xA3"))) json_out(['error' => 'Das ist keine lesbare Videodatei'], 400);
    $sha = sha1_file($fl['tmp_name']);
    if (demo()) {
        demo_upload_check((int)filesize($fl['tmp_name']));
        $q = $U->prepare('select user from uploads where sha1=?');
        $q->execute([$sha]);
        $who = $q->fetchColumn();
        if ($who !== false && $who !== upload_key()) json_out(['error' => 'Diese Datei hat heute schon jemand anderes in die Demo geladen – bitte nimm eine andere.'], 409);
    }

    $title = trim((string)($meta['title'] ?? '')) ?: make_heft_title($name);
    $target = !empty($meta['piece_uid']) ? get_file_by((string)$meta['piece_uid'], null) : null;
    $piece = $target ? piece_of($target) : piece_key($title);

    // dieselbe Datei liegt noch im Papierkorb? Dann zurückholen statt doppelt speichern
    $back = $U->prepare("update uploads set deleted=null, deleted_by='' where sha1=? and deleted is not null");
    $back->execute([$sha]);
    if ($back->rowCount()) upload_rows(true);
    // gleicher Inhalt schon vorhanden? Dann nicht doppelt speichern
    $exists = get_file_by(null, $sha);
    $linked = false;
    if ($exists) {
        if ($target) set_piece($exists, $piece);
        $uid = $exists['uid'];
        // schon vorhanden: zusätzlich im gewählten Ordner zeigen (Verknüpfung wie bei gelöschten Dubletten)
        $folder = clean_folder((string)($meta['folder'] ?? ''));
        if ($folder !== '' && ($exists['folder'] ?? '') !== $folder && !demo()) {   // Demo: nichts für alle verknüpfen
            if (($exists['src'] ?? '') === 'up' && in_array($exists['folder'], ['', 'Hochgeladen', $exists['cat']], true)) {
                $U->prepare('update uploads set folder=? where id=?')->execute([$folder, $exists['upload_id']]);
            } elseif (empty($exists['parent'])) {
                $U->prepare('insert or ignore into merged(sha1, keeper_uid, removed_uid, removed_folder, removed_name, at)
                    values(?,?,?,?,?,current_timestamp)')->execute([$sha, $uid, 'link/' . $folder . '/' . $name, $folder, $name]);
            }
            $linked = true;
        }
    } else {
        $dir = upload_dir() . '/' . substr($sha, 0, 2);
        if (!is_dir($dir) && !@mkdir($dir, 0775, true)) json_out(['error' => 'Upload-Ordner kann nicht angelegt werden'], 500);
        $moved = $assembled !== null ? @rename($fl['tmp_name'], "$dir/$sha$ext") : move_uploaded_file($fl['tmp_name'], "$dir/$sha$ext");
        if (!$moved) json_out(['error' => 'Datei konnte nicht gespeichert werden'], 500);
        $th = $_FILES['thumb'] ?? null;
        if ($th && ($th['error'] ?? 1) === UPLOAD_ERR_OK && @getimagesize($th['tmp_name'])) {
            @mkdir(upload_dir() . '/thumbs', 0775, true);
            move_uploaded_file($th['tmp_name'], upload_dir() . "/thumbs/$sha.jpg");
        }
        $cat = (string)($meta['cat'] ?? '');
        $dance = trim((string)($meta['dance'] ?? ''));
        $tags = implode('|', array_filter(array_map('trim', explode(',', (string)($meta['tags'] ?? '')))));
        if ($dance === '') $dance = find_dance(norm($title));
        // virtueller Ordner: erste Ebene = Kategorie
        $folder = clean_folder((string)($meta['folder'] ?? ''));
        if ($folder !== '') $cat = explode('/', $folder)[0];
        $U->prepare('insert into uploads(sha1, name, ext, kind, size, pages, title, dance, tags, instrument, cat, piece, text, folder, user)
            values(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')->execute([
            $sha, $name, $ext, $kind, filesize("$dir/$sha$ext"), max(1, (int)($meta['pages'] ?? 1)), $title, $dance, $tags,
            trim((string)($meta['instrument'] ?? '')), $cat !== '' ? $cat : 'noten', $piece,
            mb_substr((string)($meta['text'] ?? ''), 0, 20000), $folder, upload_key(),
        ]);
        $uid = 'up/' . $U->lastInsertId();
        upload_rows(true);
    }
    $pv = array_intersect_key($meta, ['author' => 1, 'source' => 1, 'rights' => 1]);
    if ($pv && ($uf = get_file_by($uid, null))) pinfo_save($uf, $pv);
    // gleich beim Hochladen privat (nicht für schon vorhandene Dateien anderer)
    if (!empty($meta['private']) && !demo() && (!$exists || is_owner() || (($exists['upload_user'] ?? null) === upload_key()))) {
        $U->prepare('insert or replace into private(key, user) values(?, ?)')->execute(['f:' . $sha, ukey()]);
        private_rules(true);
    }
    $added = 0;
    if (!empty($meta['list_id'])) own_list((int)$meta['list_id']);
    if (!empty($meta['list_id'])) $added = list_add((int)$meta['list_id'], [$uid]);
    $f = get_file_by($uid, null);
    return ['ok' => true, 'exists' => (bool)$exists, 'linked' => $linked, 'item' => present($f), 'added' => $added];
}

/** Häufigkeit der Angaben (Komponist, Quelle, Rechte) für die Filter */
function pinfo_counts(string $k): array
{
    $m = [];
    foreach (pinfo() as $r) if (($r[$k] ?? '') !== '') $m[$r[$k]] = ($m[$r[$k]] ?? 0) + 1;
    ksort($m, SORT_NATURAL | SORT_FLAG_CASE);
    return $m;
}
