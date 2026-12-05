<?php
// Notenmappe – © 2026 Helmut Seitz und Mitwirkende – AGPL-3.0-or-later, siehe LICENSE und NOTICE.md
// Ordnen wie im Datei-Explorer: Stücke verschieben und löschen, Ordner umbenennen und verschieben.
//
// Hochgeladenes und in der App angelegte Ordner werden sofort wirklich geändert (user.db).
// Für Stücke aus der Sammlung am PC gilt die Änderung in der App sofort (Ordner im Index hier am Server
// werden umgeschrieben) und kommt zusätzlich auf die Merkliste „fileops“. Die arbeitet der PC bei
// „Alles aktualisieren“ ab (deploy/ordnung_nachziehen.py) und verschiebt dort die echten Dateien.
// Kommt danach ein neuer Index, gilt als erledigt, was dort schon so liegt; der Rest wird wieder angewendet.
declare(strict_types=1);

/**
 * Marke im Index: „die Merkliste ist hier schon angewendet“. Ein Index, den der PC neu hochlädt (auch derselbe
 * noch einmal), trägt sie nicht – daran erkennt fs_sync, dass die Merkliste wieder angewendet werden muss.
 */
function fs_index_stamp(): string
{
    return (string)idx()->query("select value from meta where key='fs_mark'")->fetchColumn();
}

function fs_set_stamp(): void
{
    $U = udb();
    $mark = (string)$U->query("select value from fs_state where key='index'")->fetchColumn();
    if ($mark === '') {
        $mark = bin2hex(random_bytes(8));
        $U->prepare("insert or replace into fs_state(key, value) values('index', ?)")->execute([$mark]);
    }
    if (fs_index_stamp() !== $mark) idx()->prepare("insert or replace into meta(key, value) values('fs_mark', ?)")->execute([$mark]);
}

/** Zahl der Änderungen, die der PC noch nachziehen muss */
function fs_pending(): int
{
    return (int)udb()->query('select count(*) from fileops')->fetchColumn();
}

/** Neuer Index vom PC? Dann die Merkliste darauf anwenden (läuft bei jedem Aufruf, kostet ohne Merkliste nichts). */
function fs_sync(): void
{
    static $done = false;
    if ($done) return;
    $done = true;
    $U = udb();
    if (!fs_pending()) return;
    $old = $U->query("select value from fs_state where key='index'")->fetchColumn();
    if ($old === fs_index_stamp()) return;
    // nur einer wendet an: ein zweiter Aufruf wartet hier und sieht danach die neue Kennung
    $U->exec('begin immediate');
    try {
        $old = $U->query("select value from fs_state where key='index'")->fetchColumn();
        if ($old !== fs_index_stamp()) {
            fs_replay();
            fs_set_stamp();
        }
        $U->exec('commit');
    } catch (Throwable $e) {
        if (idx()->inTransaction()) idx()->rollBack();
        $U->exec('rollback');
        error_log('fs_sync: ' . $e->getMessage());
    }
}

/** Merkliste auf einen frischen Index anwenden; was am PC schon nachgezogen ist, fällt von der Liste. */
function fs_replay(): void
{
    $I = idx();
    $U = udb();
    $drop = $U->prepare('delete from fileops where id=?');
    $byUid = $I->prepare('select uid, folder from files where uid=? and parent is null');
    $byKey = $I->prepare('select uid, folder from files where key=? and parent is null order by id');
    $I->beginTransaction();
    foreach ($U->query('select * from fileops order by id')->fetchAll() as $op) {
        if ($op['kind'] === 'dir') {
            if (!fs_idx_dir((string)$op['src_folder'], (string)$op['dst'])) $drop->execute([$op['id']]);
            continue;
        }
        if ($op['kind'] === 'rmdir') { $drop->execute([$op['id']]); continue; }
        // Datei suchen: am alten Pfad, sonst über den Inhalt (am PC schon verschoben → neuer Pfad)
        $byUid->execute([$op['uid']]);
        $row = $byUid->fetch();
        $rows = $row ? [$row] : [];
        if (!$row) {
            $byKey->execute([$op['key']]);
            $rows = $byKey->fetchAll();
        }
        if ($op['kind'] === 'del') {
            if (!$rows) {   // am PC im Papierkorb: erledigt (weitere Kopien desselben Inhalts werden wieder sichtbar)
                $U->prepare('delete from hidden where key=?')->execute([$op['key']]);
                $drop->execute([$op['id']]);
            } elseif (!$row) $U->prepare('update fileops set uid=? where id=?')->execute([$rows[0]['uid'], $op['id']]);
            continue;
        }
        // kind = file
        if (!$rows || in_array($op['dst'], array_column($rows, 'folder'), true)) { $drop->execute([$op['id']]); continue; }
        fs_idx_file((string)$rows[0]['uid'], (string)$op['dst']);
        if (!$row) $U->prepare('update fileops set uid=? where id=?')->execute([$rows[0]['uid'], $op['id']]);
    }
    fs_rebuild_folders();
    $I->commit();
    hidden_keys(true);
}

/** Ordner im Suchindex nachführen (nicht entscheidend – Fehler hier dürfen nichts aufhalten) */
function fs_idx_search(int $id, string $folder): void
{
    static $st = null, $off = false;
    if ($off) return;
    try {
        $st ??= idx()->prepare('update search set path=? where rowid=?');
        $st->execute([norm($folder), $id]);
    } catch (Throwable $e) {
        $off = true;
    }
}

/** Index: Ordner $old samt Unterordnern heißt jetzt $new. Liefert die Zahl der betroffenen Einträge. */
function fs_idx_dir(string $old, string $new): int
{
    $I = idx();
    $q = $I->prepare('select id, folder from files where folder=? or substr(folder, 1, ?)=?');
    $q->execute([$old, mb_strlen($old) + 1, $old . '/']);
    $upd = $I->prepare('update files set folder=? where id=?');
    $n = 0;
    foreach ($q->fetchAll() as $r) {
        $nf = $new . substr($r['folder'], strlen($old));
        $upd->execute([$nf, $r['id']]);
        fs_idx_search((int)$r['id'], $nf);
        $n++;
    }
    return $n;
}

/** Index: Datei (samt ihren Stücken, wenn es ein Heft ist) liegt jetzt im Ordner $to. */
function fs_idx_file(string $uid, string $to): void
{
    $I = idx();
    $q = $I->prepare('select id from files where uid=? or parent=?');
    $q->execute([$uid, $uid]);
    $upd = $I->prepare('update files set folder=? where id=?');
    foreach ($q->fetchAll(PDO::FETCH_COLUMN) as $id) {
        $upd->execute([$to, $id]);
        fs_idx_search((int)$id, $to);
    }
}

/** Ordnerbaum des Index neu zählen (wie im Index-Skript: je Datei einmal, in jedem Ordner darüber) */
function fs_rebuild_folders(): void
{
    $I = idx();
    $by = [];
    foreach ($I->query('select folder, count(*) n from files where parent is null group by folder') as $r) {
        $segs = explode('/', (string)$r['folder']);
        for ($d = 1; $d <= count($segs); $d++) {
            $p = implode('/', array_slice($segs, 0, $d));
            $by[$p] ??= [$p, $segs[0], $segs[$d - 1], implode('/', array_slice($segs, 0, $d - 1)), $d - 1, 0];
            $by[$p][5] += (int)$r['n'];
        }
    }
    $I->exec('delete from folders');
    $ins = $I->prepare('insert into folders(path, src, name, parent, depth, n) values(?,?,?,?,?,?)');
    foreach ($by as $row) $ins->execute($row);
}

/** Gehört der Hauptordner zur Sammlung am PC? (nur dann muss der PC etwas nachziehen) */
function fs_is_pc_folder(string $path): bool
{
    $q = idx()->prepare('select 1 from folders where path=?');
    $q->execute([explode('/', $path)[0]]);
    return (bool)$q->fetchColumn();
}

function fs_add_op(string $kind, string $uid, string $key, string $from, string $to, string $name): void
{
    udb()->prepare('insert into fileops(kind, uid, key, src_folder, dst, name, user) values(?,?,?,?,?,?,?)')
        ->execute([$kind, $uid, $key, $from, $to, $name, ukey()]);
    fs_set_stamp();
}

/** Ordner, die durch Verschieben leer geworden sind, bleiben sichtbar (wie im Explorer) – löschen kann man sie eigens */
function fs_keep_folders(array $folders): void
{
    upload_rows(true);
    $have = array_column(all_folders(), 'path');
    $ins = udb()->prepare('insert or ignore into vfolders(path) values(?)');
    foreach (array_unique($folders) as $f) if ($f !== '' && !in_array($f, $have, true)) $ins->execute([$f]);
}

/**
 * Stücke in einen anderen Ordner legen. Hochgeladenes: wer es löschen darf. Sammlung am PC: nur der Besitzer.
 * Stücke in Heften lassen sich nicht einzeln verschieben (sie sind Seiten einer Datei).
 */
function fs_move(array $uids, string $to, string $from = ''): array
{
    $U = udb();
    $I = idx();
    $to = clean_folder($to);
    if ($to === '' || !in_array($to, array_column(all_folders(), 'path'), true)) json_out(['error' => 'Den Zielordner gibt es nicht'], 400);
    $res = ['ok' => true, 'n' => 0, 'pc' => 0, 'skipped' => 0];
    $left = [];
    $pc = [];
    foreach (array_slice($uids, 0, 5000) as $uid) {
        $f = get_file_by((string)$uid, null);
        if (!$f || private_for_me($f)) continue;
        if (!empty($f['parent'])) { $res['skipped']++; continue; }
        // im Ordner $from nur verknüpft (dort lag früher eine Kopie): die Verknüpfung wandert, das Original bleibt
        if (fs_is_link($f, $from)) {
            if (!is_owner()) { $res['skipped']++; continue; }
            foreach (fs_links($f, $from) as $m) {
                $nu = str_starts_with((string)$m['removed_uid'], 'link/') ? 'link/' . $to . '/' . $m['removed_name'] : $m['removed_uid'];
                if ($f['folder'] === $to) $U->prepare('delete from merged where removed_uid=?')->execute([$m['removed_uid']]);
                else $U->prepare('update or replace merged set removed_folder=?, removed_uid=? where removed_uid=?')->execute([$to, $nu, $m['removed_uid']]);
            }
            $left[] = $from;
            $res['n']++;
            continue;
        }
        if ($f['folder'] === $to) continue;
        if ($f['src'] === 'up') {
            if (!can_delete_upload($f)) { $res['skipped']++; continue; }
            $U->prepare('update uploads set folder=?, cat=? where id=?')->execute([$to, explode('/', $to)[0], $f['upload_id']]);
            $left[] = $f['folder'];
            $res['n']++;
        } elseif (is_owner()) {
            $pc[] = $f;
        } else {
            $res['skipped']++;
        }
    }
    if ($pc) {
        try {
            $I->beginTransaction();
            foreach ($pc as $f) fs_idx_file($f['uid'], $to);
            fs_rebuild_folders();
            $I->commit();
        } catch (Throwable $e) {
            if ($I->inTransaction()) $I->rollBack();
            json_out(['error' => 'Verschieben geht hier nicht (der Index am Server lässt sich nicht ändern): ' . $e->getMessage()], 500);
        }
        foreach ($pc as $f) {
            // je Datei nur ein Auftrag: der neueste zählt
            $U->prepare("delete from fileops where kind='file' and uid=?")->execute([$f['uid']]);
            fs_add_op('file', $f['uid'], (string)($f['key'] ?? $f['sha1']), (string)$f['folder'], $to, (string)$f['name']);
            $left[] = $f['folder'];
            $res['n']++;
            $res['pc']++;
        }
    }
    fs_keep_folders($left);
    return $res;
}

/**
 * Stücke löschen. Hochgeladenes wird wirklich gelöscht. Stücke aus der Sammlung am PC verschwinden in der App
 * sofort (ausgeblendet) und kommen am PC in den Ordner „_Papierkorb“ – endgültig gelöscht wird dort nie.
 */
function fs_delete(array $uids, string $from = ''): array
{
    $U = udb();
    $res = ['ok' => true, 'n' => 0, 'pc' => 0, 'skipped' => 0];
    foreach (array_slice($uids, 0, 5000) as $uid) {
        $f = get_file_by((string)$uid, null);
        if (!$f || private_for_me($f)) continue;
        if (!empty($f['parent'])) { $res['skipped']++; continue; }
        // im Ordner $from nur verknüpft: nur die Verknüpfung entfernen, das Original bleibt in seinem Ordner
        if (fs_is_link($f, $from)) {
            if (!is_owner()) { $res['skipped']++; continue; }
            foreach (fs_links($f, $from) as $m) $U->prepare('delete from merged where removed_uid=?')->execute([$m['removed_uid']]);
            $res['n']++;
            continue;
        }
        if ($f['src'] === 'up') {
            if (!can_delete_upload($f)) { $res['skipped']++; continue; }
            fs_delete_upload($f);
            $res['n']++;
            continue;
        }
        if (!is_owner()) { $res['skipped']++; continue; }
        $key = (string)($f['key'] ?? $f['sha1']);
        $U->prepare('insert or replace into hidden(key, uid, title, user) values(?,?,?,?)')->execute([$key, $f['uid'], $f['title'], ukey()]);
        $U->prepare("delete from fileops where kind='del' and uid=?")->execute([$f['uid']]);
        fs_add_op('del', $f['uid'], $key, (string)$f['folder'], '', (string)$f['name']);
        $res['n']++;
        $res['pc']++;
    }
    return $res;
}

/** Verknüpfungen der Datei im Ordner $from (dort lag früher eine gleiche Kopie, siehe merged()) */
function fs_links(array $f, string $from): array
{
    $q = udb()->prepare('select removed_uid, removed_name from merged where sha1=? and removed_folder=?');
    $q->execute([$f['sha1'], $from]);
    return $q->fetchAll();
}

/** Wird die Datei im Ordner $from nur als Verknüpfung gezeigt (sie selbst liegt woanders)? */
function fs_is_link(array $f, string $from): bool
{
    return $from !== '' && $f['folder'] !== $from && (bool)fs_links($f, $from);
}

/** Hochgeladene Datei samt Vorschaubild und Einträgen in Mappen entfernen */
function fs_delete_upload(array $f): void
{
    $U = udb();
    if ($path = upload_path($f)) @unlink($path);
    @unlink(upload_dir() . '/thumbs/' . $f['sha1'] . '.jpg');
    $U->prepare('delete from uploads where id=?')->execute([$f['upload_id']]);
    $U->prepare('delete from list_items where uid=?')->execute([$f['uid']]);
    $U->prepare('delete from overrides where uid=?')->execute([$f['uid']]);
    $U->prepare('delete from pinfo where uid=?')->execute([$f['uid']]);
}

/**
 * Ordner umbenennen oder verschieben: $old heißt danach $new (ganzer Pfad), samt allem darin.
 * Hauptordner (oberste Ebene) bleiben fest – sie sind die Kategorien.
 */
function fs_dir(string $old, string $new): array
{
    if (!is_owner()) json_out(['error' => 'Ordner umbenennen und verschieben darf nur der Besitzer'], 403);
    $U = udb();
    $I = idx();
    $old = clean_folder($old);
    $new = clean_folder($new);
    $paths = array_column(all_folders(), 'path');
    if ($old === '' || !in_array($old, $paths, true)) json_out(['error' => 'Den Ordner gibt es nicht'], 404);
    if (!str_contains($old, '/')) json_out(['error' => 'Hauptordner lassen sich nicht umbenennen oder verschieben'], 400);
    if ($new === '' || !str_contains($new, '/')) json_out(['error' => 'Bitte einen Namen angeben'], 400);
    if ($new === $old) return ['ok' => true, 'path' => $old, 'pc' => 0];
    if (str_starts_with($new . '/', $old . '/')) json_out(['error' => 'Ein Ordner kann nicht in sich selbst verschoben werden'], 400);
    if (!in_array(implode('/', array_slice(explode('/', $new), 0, -1)), $paths, true)) json_out(['error' => 'Den Zielordner gibt es nicht'], 400);
    $low = fn(string $s) => mb_strtolower($s, 'UTF-8');
    if ($low($new) !== $low($old)) foreach ($paths as $x) if ($low($x) === $low($new)) json_out(['error' => 'Dort gibt es schon einen Ordner mit diesem Namen'], 400);

    try {
        $I->beginTransaction();
        $n = fs_idx_dir($old, $new);
        if ($n) fs_rebuild_folders();
        $I->commit();
    } catch (Throwable $e) {
        if ($I->inTransaction()) $I->rollBack();
        json_out(['error' => 'Das geht hier nicht (der Index am Server lässt sich nicht ändern): ' . $e->getMessage()], 500);
    }
    // alles, was in user.db am Ordnernamen hängt
    $moved = fn(string $p) => $p === $old ? $new : (str_starts_with($p, $old . '/') ? $new . substr($p, strlen($old)) : null);
    $U->exec('create table if not exists private_snap(folder text, sha1 text, rel text, primary key(folder, sha1, rel))');
    $U->beginTransaction();
    foreach ($U->query('select id, folder from uploads')->fetchAll() as $r) {
        if (($np = $moved((string)$r['folder'])) !== null) $U->prepare('update uploads set folder=? where id=?')->execute([$np, $r['id']]);
    }
    foreach ($U->query('select path from vfolders')->fetchAll(PDO::FETCH_COLUMN) as $vp) {
        if (($np = $moved((string)$vp)) === null) continue;
        $U->prepare('delete from vfolders where path=?')->execute([$vp]);
        $U->prepare('insert or ignore into vfolders(path) values(?)')->execute([$np]);
    }
    foreach ($U->query('select removed_uid, removed_folder, removed_name from merged')->fetchAll() as $r) {
        if (($np = $moved((string)$r['removed_folder'])) === null) continue;
        $nu = str_starts_with((string)$r['removed_uid'], 'link/') ? 'link/' . $np . '/' . $r['removed_name'] : $r['removed_uid'];
        $U->prepare('update or ignore merged set removed_folder=?, removed_uid=? where removed_uid=?')->execute([$np, $nu, $r['removed_uid']]);
    }
    foreach ($U->query("select key from private where key like 'd:%'")->fetchAll(PDO::FETCH_COLUMN) as $k) {
        if (($np = $moved(substr((string)$k, 2))) === null) continue;
        $U->prepare('update or replace private set key=? where key=?')->execute(['d:' . $np, $k]);
    }
    foreach ($U->query('select distinct folder from private_snap')->fetchAll(PDO::FETCH_COLUMN) as $sf) {
        if (($np = $moved((string)$sf)) !== null) $U->prepare('update or replace private_snap set folder=? where folder=?')->execute([$np, $sf]);
    }
    foreach ($U->query("select token, ref from shares where kind='folder'")->fetchAll() as $r) {
        if (($np = $moved((string)$r['ref'])) !== null) $U->prepare('update shares set ref=? where token=?')->execute([$np, $r['token']]);
    }
    $U->commit();
    private_rules(true);
    $pc = $n > 0 || fs_is_pc_folder($old);
    if ($pc) fs_add_op('dir', '', '', $old, $new, '');
    // war der Ordner leer und nur aus der Sammlung bekannt, bleibt er unter dem neuen Namen sichtbar
    fs_keep_folders([$new]);
    return ['ok' => true, 'path' => $new, 'pc' => $pc ? 1 : 0];
}
