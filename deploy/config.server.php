<?php
// Notenmappe – Konfiguration auf dem Webspace (wird von hochladen.py erzeugt, nicht von Hand ändern).
// Daten liegen in _data/ (per .htaccess gesperrt, nur über file.php/api.php mit Anmeldung erreichbar).
return [
    'app_name'    => __APP_NAME__,
    'index_db'    => __DIR__ . '/_data/index.db',
    'user_db'     => __DIR__ . '/_data/user.db',
    'thumbs'      => __DIR__ . '/_data/thumbs',
    'session_dir' => __DIR__ . '/_data/sessions',
    // je Hauptordner aus indexer/config.json (nur Quellen mit "copy": true werden hochgeladen)
    'sources'     => __SOURCES__,
    'auth' => [
        'enabled' => true,
        'users'   => __USERS__,
    ],
];
