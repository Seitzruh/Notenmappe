# Wo kann ich meine Notenmappe betreiben?

Die Notenmappe läuft auf jedem einfachen Webspace mit PHP. Deine Noten liegen dann nur bei dir –
niemand sonst hat Zugriff, und du entscheidest selbst über Sicherung und Freigaben.

## Was der Webspace können muss

| Anforderung | Warum |
|---|---|
| **PHP 8.1 oder neuer** | Die App ist in PHP geschrieben |
| **SQLite (pdo_sqlite) mit FTS5** | Datenbank für Suche, Listen, Mappen – keine eigene Datenbank nötig |
| **HTTPS** (z. B. Let's Encrypt, meist kostenlos inklusive) | Nötig für Offline-Speichern und „App auf den Startbildschirm“ |
| **Speicher: mindestens 5 GB**, besser 25 GB+ | Eine typische Sammlung hat 2–5 GB, Fotos brauchen mehr |
| **Dateien bis 20 MB** hochladen | Ganze Hefte als PDF |
| **FTP-Zugang** (FTPS) oder SSH | `Webspace aktualisieren.bat` überträgt damit App und Sammlung – siehe [ERSTEINRICHTUNG.md](ERSTEINRICHTUNG.md) |

**Prüfen in einer Minute:** Die Datei `check.php` aus dem Paket hochladen und im Browser öffnen.
Sie zeigt, ob alles da ist. Danach wieder löschen.

## Möglichkeiten

### 1. Günstiger Webspace (empfohlen) – etwa 1 bis 5 € im Monat
Einfachster Weg: Anbieter mit deutschem/österreichischem Rechenzentrum, Speicher ab 25 GB, SSL inklusive.
Kandidaten (Preise ändern sich oft – auf der Anbieterseite prüfen, auf den Preis **nach** dem Einführungsjahr achten):

- **netcup** Webhosting 1000/2000 – günstig, viel Speicher, PHP wählbar
- **webhostone** – wird für die Referenz-Installation verwendet (PHP 8.5, SQLite mit FTS5, HTTPS – geprüft)
- **All-Inkl** Privat – ohne Mindestlaufzeit, erste Monate kostenlos
- **Hetzner** Webhosting – solide, gute PHP-Ausstattung
- **Hostinger / IONOS / Strato** – oft billiger Einstiegspreis, danach teurer

Wer schon Webspace für Vereinsseite, Familie oder Firma hat: Eine Subdomain (z. B. `noten.meinverein.de`)
reicht völlig.

### 2. Kostenloser Webspace – nur zum Ausprobieren
Kostenlose Angebote sind für eine Notensammlung meist zu klein oder verbieten das Ablegen vieler Dateien:

- **InfinityFree**: ca. 5 GB, aber Dateien nur bis ~10 MB, begrenzte Dateianzahl,
  laut Bedingungen nicht als Dateiablage gedacht. SQLite vorher mit `check.php` prüfen.
- **alwaysdata Free**: dauerhaft kostenlos, aber nur ca. 1 GB Speicher.

Für einen Test mit einigen Stücken geht das, für die ganze Sammlung nicht.

### 3. Zu Hause betreiben – ohne laufende Kosten
- **NAS** (z. B. Synology mit „Web Station“, PHP 8.2+) – Noten bleiben im Haus; für Zugriff
  unterwegs braucht es eine Freigabe nach außen (DSM-Zertifikat/Let's Encrypt).
- **Laptop/PC**: Die Notenmappe läuft auch lokal (`Notenmappe starten.bat`) – gut für eine Person,
  nicht für Freigaben an Mitspieler unterwegs.

## Woher kommen die Noten?

- **Hochladen im Browser** (Foto mit dem Handy, PDF, Bild) – kein Cloud-Speicher nötig.
- **Abgleich aus einer Cloud** für große bestehende Sammlungen: OneDrive, Google Drive, Dropbox,
  pCloud, Nextcloud … über das kostenlose Werkzeug `rclone` und das Index-Skript.

## Sicherung

Deine Noten und deine Listen gehören dir:
- Webspace-Anbieter sichern meist selbst (prüfen!).
- Zusätzlich: Ordner `data/` regelmäßig herunterladen (enthält Dateien, Datenbank, Listen) –
  oder per `rclone` in die eigene Cloud spiegeln.

## Hinweis zum Urheberrecht

Gekaufte Noten dürfen meist nicht vervielfältigt oder weitergegeben werden. Freigaben in der
Notenmappe sind für die eigene Spielgruppe gedacht: Links mit Ablaufdatum, nichts öffentlich.
