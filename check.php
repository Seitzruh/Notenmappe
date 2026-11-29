<?php
// Notenmappe – © 2026 Helmut Seitz und Mitwirkende – AGPL-3.0-or-later, siehe LICENSE und NOTICE.md
// Kurzer Server-Check fuer die Notenmappe. Nach dem Ablesen wieder loeschen!
header('Content-Type: text/plain; charset=utf-8');
$ok = fn($b) => $b ? 'ja' : 'NEIN';
echo "PHP-Version:        " . PHP_VERSION . "\n";
echo "SQLite (pdo_sqlite): " . $ok(extension_loaded('pdo_sqlite')) . "\n";
if (extension_loaded('pdo_sqlite')) {
    $v = (new PDO('sqlite::memory:'))->query('select sqlite_version()')->fetchColumn();
    $fts = true;
    try { (new PDO('sqlite::memory:'))->exec('create virtual table t using fts5(x)'); } catch (Throwable $e) { $fts = false; }
    echo "SQLite-Version:     $v\n";
    echo "Volltext (FTS5):    " . $ok($fts) . "\n";
}
echo "GD (Bilder):        " . $ok(extension_loaded('gd')) . "\n";
echo "Imagick:            " . $ok(extension_loaded('imagick')) . "\n";
echo "ZIP:                " . $ok(class_exists('ZipArchive')) . "\n";
echo "HTTPS aktiv:        " . $ok(!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off') . "\n";
echo "upload_max_filesize: " . ini_get('upload_max_filesize') . "\n";
echo "post_max_size:      " . ini_get('post_max_size') . "\n";
echo "memory_limit:       " . ini_get('memory_limit') . "\n";
echo "max_execution_time: " . ini_get('max_execution_time') . "\n";
echo "Webserver:          " . ($_SERVER['SERVER_SOFTWARE'] ?? '?') . "\n";
echo ".htaccess moeglich: " . (stripos($_SERVER['SERVER_SOFTWARE'] ?? '', 'apache') !== false ? 'vermutlich ja' : 'unklar') . "\n";
