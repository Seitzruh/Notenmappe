<?php
// Notenmappe – © 2026 Helmut Seitz und Mitwirkende – AGPL-3.0-or-later, siehe LICENSE und NOTICE.md
// Notenmappe – Konfiguration. Als config.php speichern und anpassen.
// Pfade dürfen relativ zu diesem Ordner (public/) sein.
return [
    'app_name'  => 'Notenmappe',

    // Vom Index-Skript erzeugte Dateien
    'index_db'  => __DIR__ . '/../data/index.db',
    // Eigene Listen, Favoriten, Freigaben (wird automatisch angelegt)
    'user_db'   => __DIR__ . '/../data/user.db',
    'thumbs'    => __DIR__ . '/../data/thumbs',

    // Wo liegen die Dateien je Quelle? (Schlüssel wie in indexer/config.json)
    // Quellen ohne Eintrag werden in der App nur angezeigt, aber nicht geöffnet.
    'sources'   => [
        'gs'      => __DIR__ . '/../data/files/gs',
        'noten'   => __DIR__ . '/../data/files/noten',
        'texte'   => __DIR__ . '/../data/files/texte',
        'gitarre' => __DIR__ . '/../data/files/gitarre',
        // 'videos' => 'C:/Pfad/zu/Lernvideos',
    ],

    // Anmeldung. Passwort-Hash erzeugen mit:
    //   php -r "echo password_hash('meinPasswort', PASSWORD_DEFAULT);"
    'auth' => [
        'enabled' => true,
        'users'   => [
            // 'ich' => '$2y$10$....',
        ],
    ],
];
