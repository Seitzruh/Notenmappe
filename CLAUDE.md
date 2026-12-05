# Notenmappe – Hinweise für Claude Code

Diese Datei liest Claude Code automatisch. Sie gilt für alle, die an der Notenmappe mitarbeiten.

## Worum es geht

Web-App für Notensammlungen (Griffschrift, Noten, Liedtexte, Lernvideos) auf günstigem PHP-Webspace.
Zielgruppe: Musiker **ohne** Technikkenntnisse. Überblick: `README.md`, Einrichtung: `docs/ERSTEINRICHTUNG.md`.

## Regeln

- **Oberfläche und Texte auf Deutsch**, kurz und verständlich. Keine Fachbegriffe in der App.
- **Kein Build-Schritt, keine Abhängigkeiten am Server:** PHP 8.1+ mit SQLite (FTS5), reines JavaScript
  (ES-Module) im Browser. Keine npm-Pakete, kein Framework, keine weitere Datenbank.
- **Einfach betreibbar bleiben:** muss auf Shared-Webspace laufen (nur FTP, kein SSH, kein cron, 10-MB-Upload-Grenze).
- **Nach Änderungen an Dateien in `public/`** die Cache-Version `SHELL` in `public/sw.js` erhöhen.
- **Neue Kopfzeile** in jeder neuen Quelldatei:
  `Notenmappe – © 2026 Helmut Seitz und Mitwirkende – AGPL-3.0-or-later, siehe LICENSE und NOTICE.md`.
  Urheberangaben, `NOTICE.md` und den Dialog „Über die Notenmappe“ nicht entfernen (Lizenz, Abschnitt 7(b)).
- **Nichts Privates ins Repository:** keine Noten, Datenbanken (`*.db`), Zugangsdaten, `*.local.json`,
  `indexer/config.json`, `public/config.php`, echte Namen oder Adressen in Beispielen (siehe `.gitignore`).
- **Originale der Nutzer nie löschen.** Skripte am PC lesen die Sammlungsordner nur, löschen höchstens in
  der Kopie `data/files` bzw. am Server. Einzige Ausnahme: `deploy/ordnung_nachziehen.py` zieht nach, was der
  Besitzer in der App geordnet hat – es **verschiebt und benennt um**, löscht und überschreibt aber nie
  („Löschen“ = verschieben nach `_Papierkorb` im Hauptordner; entfernt werden nur ganz leere Ordner).
- **`user.db` am Server ist führend** (Mappen, Favoriten, Freigaben, Benutzer, Uploads). Nie vom PC überschreiben.
- **Privat beachten:** Alles, was Dateien zeigt oder ausliefert, muss `private_for_me()` (in `public/lib.php`)
  berücksichtigen. Freigabe-Links dürfen private Stücke zeigen.
- **Neue Tabellen mit `uid`-Spalte in `user.db`** in `relink_moved()` (`public/lib.php`) ergänzen, damit sie
  beim Verschieben am PC mitwandern.

## Aufbau

- `public/` – die App (kommt auf den Webspace): `api.php` (JSON), `lib.php`, `stimmen.php`, `file.php`,
  `ordnen.php` (Stücke/Ordner verschieben, umbenennen, löschen; Merkliste `fileops` für den PC),
  `app.js`, `upload.js`, `viewer.js`, `share.html` (Freigabe-Seite)
- `indexer/notenindex.py` – liest die Sammlung am PC ein (Texterkennung, Vorschaubilder, `index.db`)
- `deploy/hochladen.py` (FTP/FTPS oder SSH), `deploy/uploads_holen.py` (Uploads zurück auf den PC),
  `deploy/ordnung_nachziehen.py` (in der App geänderte Ordnung in der Sammlung am PC nachziehen)
- `tools/einrichten.py` – Assistent für die Ersteinrichtung

## Testen

Lokal: `tools\php\php.exe -S 127.0.0.1:8080 -t public` mit eigener Konfiguration über die
Umgebungsvariable `NM_CONFIG` (Vorlage `public/config.sample.php`). Vor dem Abgeben:
`php -l` für geänderte PHP-Dateien, `node --check` für geänderte JS-Dateien.
