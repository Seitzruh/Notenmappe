<?php
// Notenmappe – © 2026 Helmut Seitz und Mitwirkende – AGPL-3.0-or-later, siehe LICENSE und NOTICE.md
// Liefert Dateien und Vorschaubilder aus (mit Range-Unterstützung für PDF/Video).
declare(strict_types=1);
require __DIR__ . '/lib.php';

$share = $_GET['t'] ?? null;
if ($share !== null) {
    $GLOBALS['NM_SHARE'] = true;   // Freigabe-Link: auch private Stücke (bewusst freigegeben)
    $s = udb()->prepare("select * from shares where token=? and (expires is null or expires > datetime('now'))");
    $s->execute([$share]);
    $sh = $s->fetch();
    if (!$sh) {
        http_response_code(404);
        exit('Freigabe abgelaufen oder unbekannt.');
    }
} else {
    if (current_user() === null) {
        http_response_code(401);
        exit('Bitte anmelden.');
    }
}

// Vorschaubild
if (isset($_GET['thumb'])) {
    $h = (string)$_GET['thumb'];
    if (!preg_match('/^(v[0-9a-f]{39}|[0-9a-f]{40})(_p\d{1,4})?$/', $h)) {   // v…: Video aus einem Ordner
        http_response_code(404);
        exit;
    }
    $p = cfg('thumbs') . '/' . substr($h, 0, 2) . '/' . $h . '.jpg';
    if (!is_file($p)) $p = upload_dir() . '/thumbs/' . $h . '.jpg';   // im Browser hochgeladen
    if (!is_file($p)) {
        http_response_code(404);
        exit;
    }
    header('Content-Type: image/jpeg');
    header('Cache-Control: private, max-age=31536000, immutable');
    readfile($p);
    exit;
}

$h = preg_replace('/[^0-9a-fv]/', '', (string)($_GET['h'] ?? ''));
$rows = idx()->prepare('select * from files where sha1=? and parent is null order by id');
$rows->execute([$h]);
$file = null;
foreach ($rows->fetchAll() as $r) {
    if (file_path($r)) {
        $file = $r;
        break;
    }
}
$path = $file ? file_path($file) : null;
if (!$file && ($u = upload_by_sha($h)) && ($up = upload_path($u))) {
    $file = $u;
    $path = $up;
}
if (!$file) {
    http_response_code(404);
    exit('Datei nicht gefunden.');
}
if ($share === null && private_for_me($file)) {
    http_response_code(404);
    exit('Datei nicht gefunden.');
}
if ($share !== null && !share_allows($sh, $file)) {
    http_response_code(403);
    exit('Nicht freigegeben.');
}

$types = [
    '.pdf' => 'application/pdf', '.jpg' => 'image/jpeg', '.jpeg' => 'image/jpeg', '.png' => 'image/png',
    '.gif' => 'image/gif', '.webp' => 'image/webp', '.bmp' => 'image/bmp', '.tif' => 'image/tiff',
    '.tiff' => 'image/tiff', '.mp4' => 'video/mp4', '.m4v' => 'video/mp4', '.mov' => 'video/quicktime',
    '.webm' => 'video/webm', '.mp3' => 'audio/mpeg', '.m4a' => 'audio/mp4', '.wav' => 'audio/wav', '.ogg' => 'audio/ogg',
];
$ctype = $types[$file['ext']] ?? 'application/octet-stream';
$name = $file['name'];
// TIFF kann kein Browser anzeigen: zum Ansehen die PNG-Kopie aus dem Index ausliefern (Laden = Original)
if (in_array(strtolower($file['ext']), ['.tif', '.tiff'], true) && !isset($_GET['dl'])) {
    $web = cfg('thumbs') . '/' . substr($file['sha1'], 0, 2) . '/' . $file['sha1'] . '_web.png';
    if (!is_file($web) && class_exists('Imagick')) {
        try {
            $im = new Imagick($path . '[0]');
            $im->setImageFormat('png');
            @mkdir(dirname($web), 0775, true);
            $im->writeImage($web);
        } catch (Throwable $e) { /* dann Original */ }
    }
    if (is_file($web)) {
        $path = $web;
        $ctype = 'image/png';
        $name = preg_replace('/\.tiff?$/i', '.png', $name);
    }
}
// personalisierte Freigabe: nur die gestempelte Kopie ausliefern, nie das Original
$stamped = false;
if ($share !== null && !empty($sh['pers'])) {
    $sp = stamp_file($sh, $file);
    if ($sp === false) {
        http_response_code(409);
        header('Content-Type: text/plain; charset=utf-8');
        exit('Diese Datei wird noch vorbereitet. Bitte später noch einmal versuchen.');
    }
    if ($sp !== null) {
        $stamped = true;
        $path = $sp;
        if (str_ends_with($sp, '.jpg')) {
            $ctype = 'image/jpeg';
            $name = preg_replace('/\.[^.]+$/', '', $name) . '.jpg';
        }
    }
}
$size = filesize($path);
header('Content-Type: ' . $ctype);
header('X-Content-Type-Options: nosniff');
header('Accept-Ranges: bytes');
header('Cache-Control: private, max-age=86400');
$etag = '"' . $file['sha1'] . ($stamped ? '-p' . $sh['pid'] . '-' . filemtime($path)
    : ($ctype === 'image/png' && $path !== ($file ? file_path($file) : '') ? '-web' : '')) . '"';
header('ETag: ' . $etag);
$disp = isset($_GET['dl']) ? 'attachment' : 'inline';
header("Content-Disposition: $disp; filename=\"" . preg_replace('/[^\x20-\x7e]/', '_', $name) . "\"; filename*=UTF-8''" . rawurlencode($name));

if (($_SERVER['HTTP_IF_NONE_MATCH'] ?? '') === $etag) {
    http_response_code(304);
    exit;
}

$start = 0;
$end = $size - 1;
if (isset($_SERVER['HTTP_RANGE']) && preg_match('/bytes=(\d*)-(\d*)/', $_SERVER['HTTP_RANGE'], $m)) {
    if ($m[1] === '' && $m[2] !== '') {
        $start = max(0, $size - (int)$m[2]);
    } else {
        $start = (int)$m[1];
        if ($m[2] !== '') $end = min((int)$m[2], $size - 1);
    }
    if ($start > $end || $start >= $size) {
        http_response_code(416);
        header("Content-Range: bytes */$size");
        exit;
    }
    http_response_code(206);
    header("Content-Range: bytes $start-$end/$size");
}
header('Content-Length: ' . ($end - $start + 1));
if ($_SERVER['REQUEST_METHOD'] === 'HEAD') exit;

set_time_limit(0);
$fp = fopen($path, 'rb');
fseek($fp, $start);
$left = $end - $start + 1;
while ($left > 0 && !feof($fp) && !connection_aborted()) {
    $chunk = fread($fp, (int)min(1 << 16, $left));
    echo $chunk;
    $left -= strlen($chunk);
    flush();
}
fclose($fp);

function share_allows(array $sh, array $file): bool
{
    // Freigaben beziehen sich auf den Inhalt (sha1) bzw. ein Stück in einem Heft (sha1#seite)
    if ($sh['kind'] === 'file') {
        if ($sh['ref'] === $file['sha1'] || str_starts_with($sh['ref'], $file['sha1'] . '#')) return true;
        return !empty($sh['voices']) && isset(share_files($sh)[$file['sha1']]);   // auf Wunsch: alle Stimmen des Stücks
    }
    if ($sh['kind'] === 'list') {
        // die Stücke der Mappe; auf Wunsch auch alle Stimmen dazu (jeder Mitspieler sieht sein Instrument)
        return isset(list_share_shas((int)$sh['ref'], !empty($sh['voices']), (string)($sh['user'] ?? ''))[$file['sha1']]);
    }
    if ($sh['kind'] === 'group') {
        // Sammelmappe: alle Mappen darin
        foreach (group_lists((string)$sh['ref'], (string)($sh['user'] ?? '')) as $l) {
            if (isset(list_share_shas((int)$l['id'], !empty($sh['voices']), (string)($sh['user'] ?? ''))[$file['sha1']])) return true;
        }
        return false;
    }
    if ($sh['kind'] === 'folder') {
        // ganzer Ordner samt Unterordnern
        foreach (folder_tree_files((string)$sh['ref'], (string)($sh['user'] ?? '')) as [$r]) if ($r['sha1'] === $file['sha1']) return true;
        return !empty($sh['voices']) && isset(share_files($sh)[$file['sha1']]);
    }
    return false;
}
