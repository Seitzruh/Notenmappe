# Notenmappe – Ziel und Strategie

Stand: 26.11.2026

## Ziel

Die Notenmappe wird **kostenlos an andere Musiker weitergegeben**. Jeder soll seine Noten so
verwalten können wie wir, auch ohne Ordnerstruktur und ohne Technikkenntnisse. Gruppen sollen
gemeinsam spielen können: Jeder sieht schnell genau seine Stimme.

## Leitlinien

1. **Einfach vor vollständig.** Ein Musiker muss ohne Anleitung hochladen, finden und spielen können.
2. **Hochladen ist der Hauptweg**, nicht die Ordnerstruktur. Foto mit dem Handy oder PDF genügt.
3. **So viel wie möglich automatisch erkennen** (Titel, Tanzart, Tonart, Instrument, Text),
   der Musiker ergänzt nur den Rest – mit Vorschlägen statt leerer Felder.
4. **Ein Stück, viele Stimmen.** Dasselbe Stück kann Griffschrift, Gitarrengriffe, Geigenstimme,
   Text usw. haben. Jeder Mitspieler wählt sein Instrument und sieht seine Stimme.
5. **Ordner werden zu Mappen und Merkmalen.** Unsere OneDrive-Ordner bleiben als Import-Weg,
   werden in der App aber zu Merkmalen/Mappen. Wer keine Ordner hat, verliert nichts.
6. **Kostenlos betreibbar.** Billiger PHP-Webspace genügt; keine laufenden Kosten für KI-Dienste.
   Erkennung (PDF-Text, OCR) läuft im Browser oder beim Einlesen, nicht über bezahlte Schnittstellen.
7. **Unsere Daten bleiben unsere Daten.** Originale werden nie verändert; Export jederzeit möglich.

## Kernbegriffe (Datenmodell, Zielbild)

| Begriff | Bedeutung |
|---|---|
| **Stück** | Ein Musikstück (Titel, Komponist, Tanzart, Tonart, Merkmale) |
| **Stimme / Fassung** | Eine Datei zu einem Stück für ein Instrument bzw. eine Art (Griffschrift, Noten, Akkorde, Text, Video) – auch eine Seitenspanne in einem Heft |
| **Instrument** | Steirische, Gitarre, Geige, Klarinette, Gesang … – bestimmt, welche Stimme ein Mitspieler sieht |
| **Bibliothek** | Alle Stücke eines Musikers |
| **Mappe** | Zusammenstellung von Stücken in Reihenfolge (heute „Liste“), z. B. „Tanzlmusik 05.12.2026“ |
| **Freigabe** | Link auf eine Mappe für Mitspieler; jeder wählt sein Instrument, sieht nur seine Stimmen, kann offline speichern |

## Gruppenspiel (wichtigster Anwendungsfall für andere)

1. Ich lege eine Mappe an, z. B. „Tanzlmusik 05.12.2026“, und lege die Stücke hinein –
   mit allen Stimmen für alle Instrumente.
2. Ich gebe die Mappe per Link frei (WhatsApp).
3. Der Mitspieler öffnet den Link, wählt einmal sein Instrument (wird gemerkt) und sieht
   die Mappe in der richtigen Reihenfolge mit **seiner** Stimme; fehlt sie, sieht er, was es gibt.
4. „Offline speichern“ vor dem Auftritt; Blättern mit Tippen/Pedal.
5. Später möglich: „Mitlaufen“ – wenn ich das nächste Stück aufrufe, springen alle mit.

## Hochladen (Ziel)

- Foto(s) mit dem Handy oder PDF/Bild aus Dateien; mehrere Fotos = ein mehrseitiges Stück.
- Sofort-Erkennung im Browser: PDF-Text (pdf.js), OCR für Fotos (Tesseract.js, kostenlos, offline),
  Vorschaubild; daraus Vorschläge für Titel, Tanzart, Instrument/Notationsart.
- Kurzes Formular: Titel, Instrument/Stimme, Tanzart, Mappe – alles vorausgefüllt.
- Beim Hochladen gleich einer Mappe oder einem vorhandenen Stück (als weitere Stimme) zuordnen.
- Hefte: Inhaltsverzeichnis wie bisher (automatisch, Bild einfügen, korrigieren).

## Betrieb und Weitergabe (entschieden 26.11.2026)

- **Jeder Musiker betreibt seine eigene Notenmappe** auf eigenem Webspace (oder NAS).
  Ich will keine fremden Noten haben und nicht für deren Sicherung zuständig sein.
- Wir helfen nur beim **ersten Einrichten**: Paket (PHP + SQLite) hochladen, `check.php`,
  Einrichtungs-Assistent im Browser (Passwort setzen, fertig). Hosting-Möglichkeiten: `docs/HOSTING.md`.
- Einrichtung muss für Nicht-Techniker machbar sein: keine Kommandozeile, kein Python am Server.
- Speicher ist nicht an OneDrive gebunden: Hochladen im Browser oder Abgleich aus beliebiger Cloud (rclone).
- **Mitspieler brauchen kein Konto**: Link öffnen, Instrument wählen, spielen.
  Ein Konto ist optional (z. B. um eine Mappe in die eigene Notenmappe zu übernehmen).
- Hinweis Urheberrecht: Gedruckte Noten dürfen meist nicht vervielfältigt/geteilt werden;
  Freigaben sind für die eigene Gruppe gedacht, Links mit Ablaufdatum, keine öffentlichen Listen.

## Fahrplan

| Phase | Inhalt |
|---|---|
| 1 | Eigene Instanz auf dem Webspace (meine Sammlung, OneDrive-Abgleich, Anmeldung) |
| 2 | Datenmodell Stück ↔ Stimmen/Instrumente; Mappen mit Instrument-Auswahl für Mitspieler – **erste Fassung 26.11.** |
| 3 | Hochladen im Browser (Foto/PDF), Erkennung im Browser, Zuordnen zu Stück/Mappe – **erste Fassung 26.11.** (OCR für Fotos fehlt noch) |
| 4 | Mehrere Musiker: Konten, eigene Bibliotheken, Gruppen-Freigaben, Speichergrenzen |
| 5 | Weitergabe: Installationspaket, Anleitung, Einstieg für Nicht-Techniker |

Bestehende Funktionen (Suche, Filter, Hefte mit Inhaltsverzeichnis, Zwei-Seiten-Ansicht,
Offline, Listen, Struktur) bleiben und werden auf dieses Modell übertragen.
