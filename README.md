# Notenmappe

> **Ein Projekt von [KI simpel](https://kisimpel.de) – KI für normale Leut’.**
> Die Notenmappe ist komplett mit KI entstanden, ohne eine Zeile selbst zu programmieren.
> Wie das ging, mit allen Eingaben zum Nachmachen: **[kisimpel.de/projekt.html](https://kisimpel.de/projekt.html)**

Deine Notensammlung im Browser: Griffschrift, Noten, Liedtexte, Gitarrengriffe und Lernvideos. Du
kannst sie durchsuchen, in Mappen zusammenstellen, im Vollbild spielen und mit Mitspielern teilen.
Die Notenmappe läuft auf jedem Gerät (iPhone, iPad, Android, Laptop) und lässt sich wie eine App auf
den Startbildschirm legen. Auch offline funktioniert sie.

Kostenlos. Sie läuft auf deinem eigenen, günstigen PHP-Webspace, deshalb bleiben deine Noten bei dir.

### Ausprobieren

Eine Demo zum Anschauen gibt es unter **[notenmappe.kisimpel.de](https://notenmappe.kisimpel.de)**, ohne
Anmeldung. Du kannst suchen, blättern, Mappen anlegen, bewerten, freigeben und eigene Noten hochladen, die nur
du siehst. Jede Nacht wird alles zurückgesetzt.

Die Liedtexte in der Demo stammen aus der Sammlung *„Lieder für den Alltag – Sammlung der 1000
meistgesungenen Lieder im deutschsprachigen Raum“*, bearbeitet von Dr. Josef Siegele, Ried im Oberinntal.
Herzlichen Dank für die freundliche Genehmigung.

Die Noten, die Griffschrift und die Liedblätter mit Gitarrengriffen in der Demo beruhen auf der freien
[Ebersberger Liedersammlung](https://ebersberger-liedersammlung.de/doku.php/start). Die Griffschrift für die Steirische
Harmonika wurde daraus mit dem freien [Griffschrift-Wandler](https://jpascher.github.io/Harmonikabau/griffschrift-wandler/)
von Johann Pascher erzeugt.

Zwanzig Lieder in Noten und in Griffschrift für die Steirische Harmonika stammen von **Franz Fuchs**,
Klosterneuburg ([stammtischmusik.at](https://www.stammtischmusik.at/), [volksmusik.cc](https://www.volksmusik.cc/)).
Auswahl der Version und zweistimmiger Satz: Franz Fuchs. Herzlichen Dank für die freundliche Genehmigung;
alle Rechte an diesen Blättern bleiben bei ihm.

### Wofür?

Fast jeder Musiker hat seine Noten irgendwo verstreut: PDFs am PC, Fotos am Handy, Hefte im Regal,
Videos vom Lehrer im Chat. Die Notenmappe sammelt alles an einer Stelle und hat es über den Browser
überall dabei, auf jedem Gerät.

- **Ganze Hefte statt Einzelblätter:** Ein komplettes Notenheft als PDF wird in seine Stücke zerlegt.
  Jedes Stück ist einzeln auffindbar und öffnet direkt auf seiner Seite im Heft.
- **Nicht mehr blättern:** z. B. 90 Gitarren-Chords für den Kurs, alle sofort gefunden und immer dabei.
- **Mappen für jeden Anlass:** Stücke für eine Probe oder einen Abend zusammenstellen und den
  Mitspielern per Link freigeben, auf Wunsch nur für eine bestimmte Zeit, z. B. nur heute Abend zum Singen.
- **Lernvideos ganz einfach teilen:** Die Lehrerin lädt ihre Kursvideos hoch, die App verkleinert sie
  dabei automatisch. Ein Link an die Teilnehmer genügt, und jeder hat die Videos, ohne Konto.
- **Nur das Programm, keine fremden Noten:** Jeder betreibt seine eigene Notenmappe. Niemand speichert
  Noten für andere. Was privat ist, sieht nur der Besitzer.

### So sieht es aus

**Suchen** – mit passenden Titeln schon beim Tippen, auch einzelne Stücke aus ganzen Heften. Die Bilder stammen aus der Demo:

![Suche nach „Tannenbaum“: Liedtext aus einem Heft, Noten, Gitarre und Griffschrift](docs/bilder/suche.jpg)

**Eine Mappe für die Probe** – sortieren, offline speichern, für Mitspieler freigeben. Viele Mappen ordnest du
in Sammelmappen, die sich links zuklappen lassen:

![Mappe „Hüttenabend“ in der Sammelmappe „Tirol“](docs/bilder/mappe.jpg)

**Notizzettel über den Noten** – z. B. Kapo und Schlagmuster, verschiebbar, die Datei bleibt unverändert:

![Liedblatt mit Akkorden und gelbem Notizzettel](docs/bilder/notizzettel.jpg)

**So sehen es die Mitspieler** – ohne Konto, die Mappe in deiner Reihenfolge, mit Suche:

<img src="docs/bilder/freigabe-mitspieler.jpg" alt="Freigegebene Mappe" width="480">

### Deine Noten bleiben sicher bei dir

Deine Stücke landen nicht irgendwo in einer fremden Cloud, sondern auf deinem eigenen Webspace.
Nur du entscheidest, wer sie sehen darf.

**Keine KI liest deine Noten.** Künstliche Intelligenz wurde nur zum Programmieren der App verwendet
(siehe unten). Die fertige Notenmappe schickt nichts an eine KI oder an andere fremde Dienste:
Deine Noten, Mappen und Videos bleiben privat. Auch die Texterkennung läuft nur auf deinem eigenen Gerät.

- **Üblicher Weg:** ein günstiger Webspace bei einem Hoster, etwa 1 bis 5 € im Monat.
- **Alternative dazu:** Wer zu Hause schon einen Homeserver oder ein NAS laufen hat, kann die Notenmappe
  stattdessen dort betreiben. Dann liegen die Stücke bei dir zu Hause
  (kurze Anleitung in [docs/HOSTING.md](docs/HOSTING.md#optional-eigener-homeserver-linux-z-b-ubuntu)).

**Projekt:** https://github.com/Seitzruh/Notenmappe

**→ Loslegen: [docs/ERSTEINRICHTUNG.md](docs/ERSTEINRICHTUNG.md)**. Welcher Webspace passt, steht in [docs/HOSTING.md](docs/HOSTING.md).

Kurzfassung:

1. Webspace mit PHP 8.1+ und HTTPS besorgen, FTP-Zugang notieren
2. `Einrichten.bat`: Sammlungsordner, Anmeldung und Webspace angeben
3. `Index aktualisieren.bat`: Sammlung einlesen (Originale bleiben unverändert)
4. `Webspace aktualisieren.bat`: per FTP (oder SSH) hochladen, danach immer nur Geändertes
5. Im Alltag: `Alles aktualisieren.bat` gleicht PC und Webspace in beide Richtungen ab

**Mit [Claude Code](https://claude.com/claude-code) geht es einfacher:** Du sagst, was du willst, und Claude Code richtet ein, liest ein und lädt hoch.
Es erkennt Titel auf Fotos besser und erstellt für Hefte und Liederbücher saubere Inhaltsverzeichnisse.
Einen fertigen Text zum Eingeben findest du in der [Ersteinrichtung](docs/ERSTEINRICHTUNG.md#einfacher-mit-claude-code).

## Ordner, Suche, Mappen: drei Sichten auf dieselben Noten

Die Notenmappe zeigt deine Stücke auf drei Arten. Es sind immer dieselben Dateien, nur anders sortiert.

**Zuerst kommt jede Datei in einen Ordner – genau wie am PC.** Dort liegt sie, und zwar nur einmal.
Beim Hochladen wählst du den Hauptordner und den Ordner (oder legst einen neuen an). Hast du schon eine Sammlung
am PC, übernimmt die Notenmappe deine Ordner so, wie sie dort sind. Alles Weitere baut darauf auf.

| Sicht | Was sie zeigt | Wofür |
|---|---|---|
| **📁 Ordner** | Wo die Datei liegt: Hauptordner, Unterordner, Stücke – wie im Datei-Explorer | Ablegen und aufräumen: verschieben, umbenennen, löschen |
| **🔍 Suche** | Alle Stücke auf einmal, eingegrenzt nach Hauptordner (z. B. „Griffschrift“, „Noten“, „Gitarre“), Tanzart, Merkmal und Bewertung | Schnell finden, egal in welchem Unterordner etwas liegt |
| **☰ Mappen** | Stücke, die du für einen Anlass zusammenstellst (Probe, Auftritt, Kurs), in deiner Reihenfolge | Spielen und für Mitspieler freigeben |

- **Ordner** sind der Ablageplatz. Ein Klick auf „Ordner“ zeigt die oberste Ebene (die Hauptordner), von dort geht es
  Ebene für Ebene hinunter und mit „Ebene höher“ wieder zurück. Ein Ordner zeigt seine Unterordner und nur die Stücke,
  die direkt darin liegen. Jeder Hauptordner hat ein Symbol (🪗, 𝄞, 🎸 … oder einfach 📁), das der Besitzer beim
  Anlegen oder später über „Symbol ändern“ wählt.
- **Suche** durchsucht alles. Über der Liste stehen die Hauptordner als Knöpfe mit ihrem Symbol; ein Tipp grenzt auf
  diesen Hauptordner ein. Eigene Kategorien gibt es nicht mehr – die Hauptordner sind die Einteilung. Liegt ein Stück
  im falschen Hauptordner, verschiebst du es einfach.
- **Mappen** enthalten keine Kopien, sondern nur Verweise. Dasselbe Stück kann in beliebig vielen Mappen liegen und
  bleibt trotzdem in seinem Ordner. Nimmst du ein Stück aus einer Mappe oder löschst die ganze Mappe, bleibt die Datei
  erhalten. Verschiebst du ein Stück in einen anderen Ordner, bleibt es in seinen Mappen.

Kurz gesagt: **Ordner** sagen, wo etwas liegt. Die **Suche** findet es. **Mappen** sagen, wann du es spielst.

Das Menü links folgt derselben Reihenfolge: Suche, Favoriten, Meine Mappen, Ordner. Unter „Weiteres“ stehen
Freigaben, Benutzer, Zuletzt geöffnet, Neu hochgeladen, Offline gespeichert und der Papierkorb. Am Tablet hochkant blendet sich das
Menü aus, sobald die Eigenschaften eines Stücks aufgehen; mit ☰ holst du es zurück.

## Was die App kann

- **Suche** über Titel, Ordner, PDF-Eigenschaften und den Text in den Dateien (bei Fotos per Texterkennung).
  Unter dem Suchfeld stehen deine letzten Suchbegriffe und beim Tippen passende Titel. Umlaute sind egal
  („landler“ findet auch „Ländler“).
- **Filter**: Hauptordner (z. B. Griffschrift, Noten), Tanzart, Merkmale (Lied, Weihnachten …), kombinierbar.
- **Bewertung**: Jedes Stück bekommt bis zu fünf Sterne. Der Filter „ab ★★★“ zeigt nur Stücke mit mindestens so
  vielen Sternen. Bei „Beste Treffer zuerst“ stehen 5- und 4-Sterne-Stücke immer oben.
- **Ordner** wie am PC. Exakte Kopien in mehreren Ordnern erscheinen in der Suche nur einmal.
  Jeder Hauptordner ist zugleich ein Filter. Neue Hauptordner legt man mit „+“ bei „Ordner“ oder beim Hochladen an.
- **Ordnen wie im Datei-Explorer**: Ein Ordner zeigt seine Unterordner und nur die Stücke, die direkt darin liegen.
  Stücke lassen sich verschieben (am PC auch mit der Maus auf einen Ordner ziehen) und löschen, Ordner umbenennen,
  verschieben und – wenn leer – löschen. In der App gilt das sofort. Stammt ein Stück aus der Sammlung am PC,
  zieht „Alles aktualisieren“ dort nach: Die Dateien werden genauso verschoben und umbenannt; Gelöschtes kommt
  in den Ordner `_Papierkorb` und wird nie endgültig gelöscht. Ein eigenes „Ausblenden“ gibt es nicht: Was weg soll,
  wird gelöscht.
- **Papierkorb** (links unter „Weiteres“, sobald etwas darin liegt): Gelöschtes lässt sich mit „↩ Zurückholen“ wieder
  an seinen Platz legen – auch in den Mappen ist es dann wieder da. Hochgeladene Stücke bleiben 30 Tage im Papierkorb
  und werden danach endgültig gelöscht. Stücke aus der Sammlung am PC lassen sich zurückholen, bis dort das nächste
  Mal „Alles aktualisieren“ läuft; danach liegt die Datei am PC im Ordner `_Papierkorb` und man legt sie von Hand zurück.
- **Mappen**: Stücke zusammenstellen (z. B. für eine Probe) und per Ziehen (⋮⋮) sortieren. Favoriten markierst du mit einem Stern.
  Viele Mappen ordnest du in **Sammelmappen** (z. B. „Auftritte 2026“), die sich links auf- und zuklappen lassen.
  Bei jedem Stück siehst du, in welchen Mappen es schon liegt. Beim Ablegen ist die zuletzt benutzte Mappe gleich markiert.
- **📝 Notizzettel**: Zu jedem Stück eine kurze Notiz, z. B. Schlagmuster (↓ ↓↑ ↑↓↑), Kapo oder Tonart.
  Sie liegt beim Spielen als kleiner gelber Zettel über den Noten, lässt sich verschieben und zusammenklappen
  und funktioniert bei PDF, Fotos und Bildern gleich. Die Datei selbst bleibt unverändert, die Notiz sieht nur du.
- **Spielen ▶**: Alle Stücke der Ansicht laufen hintereinander, wahlweise 1, 2 oder 3 Seiten nebeneinander.
  Blättern geht mit Tippen, Wischen, den Pfeilen ‹ › (am Rand und oben in der Leiste), den Pfeiltasten oder einem
  Bluetooth-Fußpedal. Nach der letzten Seite kommt von selbst das nächste Stück.
- **Zoomen**: In der Notenansicht mit „+“ und „−“, am Tablet mit zwei Fingern, am PC mit Strg + Mausrad.
  Das vergrößerte Blatt lässt sich mit dem Finger oder der Maus verschieben; beim Blättern zeigt die App wieder die ganze Seite.
- **Hochladen im Browser**: Foto mit dem Handy, PDF oder Bild. Mehrere Fotos werden zu einer PDF, und der
  „Scan-Look“ macht das Papier weiß. Titel, Tanzart und Instrument werden vorgeschlagen.
  Bitte gruppiert hochladen: Griffschrift und Noten in getrennten Durchgängen.
- **Lernvideos hochladen und freigeben**: Ein Lehrer lädt z. B. mit dem iPhone aufgenommene Videos hoch
  (MP4/MOV/WEBM, Hauptordner „Lernvideo“). Chrome, Edge und Safari verkleinern sie dabei automatisch auf 720p,
  auch große Handy-Videos; ohne Verkleinern gilt die Grenze von 500 MB je Datei. Er gibt seinem Schüler gezielt einzelne
  Videos oder eine Mappe per Link frei. Der Schüler sieht nur diese, spult vor und zurück und braucht kein Konto.
  Große Dateien werden automatisch in Stücken übertragen. Darum stört die Upload-Grenze des Webspace
  (oft 10 MB) nicht. Ob eine Datei zu groß ist, prüft die App schon vor dem Hochladen.
  Richtwert iPhone: 1080p ≈ 60 MB pro Minute, 720p ≈ 45 MB pro Minute.
- **Ganze Hefte**: Ein Heft als PDF wird in seine Stücke zerlegt, über PDF-Lesezeichen, die erkannten Titel auf
  den Seiten oder ein eingefügtes Inhaltsverzeichnis (z. B. aus einem Webshop, Seitenzahlen werden umgerechnet).
  Jedes Stück lässt sich einzeln suchen, bewerten, in Mappen legen und öffnet direkt auf seiner Seite.
  Fehlt ein Stück, trägt man es in der Notenansicht ein („ab Seite … beginnt ein anderes Stück“).
- **Stimmen & Fassungen**: Ein Stück kann mehrere Dateien haben (Griffschrift, Noten, Gitarre, Text, Video).
  Beim Stück siehst du immer alle und blätterst sie mit „Fassungen vergleichen“ durch.
- **🔗 Freigabe**: Ein Link zu einem Stück, einem Ordner oder einer Mappe, gültig 1 Tag, 2/7/30 Tage oder unbegrenzt.
  Ein einzelnes Stück lässt sich dort auch direkt als Datei senden (WhatsApp, Mail …).
  Mitspieler sehen die Mappe in deiner Reihenfolge und können darin suchen, ohne Konto.
  Bei einer Sammelmappe wählen sie die Mappe.
  Beim Freigeben wählst du, was mitgeht: nur diese Fassung (bei Mappe oder Ordner: nur, was darin liegt) oder
  alle Stimmen und Fassungen. Dann findet jeder Mitspieler zu jedem Stück auch seine Stimme (Geige, Gitarre,
  Steirische …). Videos und Tonaufnahmen gehen dabei nicht automatisch mit.
- **Für wen ist der Link?** Beim Freigeben trägst du auf Wunsch einen Namen ein („Für wen?“) oder wählst eine
  **Gruppe** (z. B. „Kirchenchor“, mit „+ Gruppe“ anlegen und die Mitglieder eintragen), dazu eine Bemerkung
  wie „für die Probe am Freitag“. Jede Person und jede Gruppe bekommt so ihren eigenen Link.
  Unter „Freigaben“ steht dann, wer was bekommen hat: zuerst deine Gruppen, dann einzelne Personen, dann Links
  ohne Namen. Bei jedem Link siehst du, was genau dahintersteckt (Mappe mit Anzahl der Stücke, ganzer Ordnerpfad),
  und öffnest es mit einem Tipp auf den Titel. Was bald abläuft, ist rot markiert; „⏳ Verlängern“
  macht den Link länger gültig, ohne dass jemand einen neuen braucht. Scheidet jemand aus der Gruppe aus, nimmst du
  ihn bei „✎ Mitglieder“ heraus – die App bietet dann an, alle Links der Gruppe zu erneuern und den anderen zu schicken.
- **🖋 Noten personalisieren**: Mit dem Haken „Noten personalisieren“ steht auf jeder Seite blass quer der Name
  der Person oder der Gruppe und unten eine Zeile mit Name, Datum und Uhrzeit, auf Wunsch mit einer Bestellnummer.
  Das passt, wenn Noten nicht einfach weitergereicht werden sollen: die Singmappe für den Chor, Unterlagen für
  einen Kurs, eigene Stücke, die du verkaufst. Wer so ein Blatt weitergibt, gibt seinen Namen mit.
  Der Link liefert nur diese Fassung aus, auch beim Herunterladen; dein Original bleibt, wie es ist.
  Beschriftet wird in deinem Browser, ohne fremde Dienste. Aus einem Heft gehen dabei nur die Seiten des Stücks
  hinaus, nicht das ganze Heft. Bei sehr vielen Dateien oder ganzen Heften fragt die App vorher nach.
  Kommt später etwas in die Mappe dazu, tippst du unter „Freigaben“ auf „🖋 Personalisieren“; bis dahin ist das
  Neue über den Link gesperrt. Videos und Tonaufnahmen bleiben unverändert.
- **Offline speichern**: Ein Stück, eine Mappe, ein Ordner oder gleich alles wird aufs Gerät geladen
  und klappt dann auch ohne Netz (vor großen Mengen kommt eine Warnung mit Größe und freiem Platz).
- **Benutzer**: Der Besitzer legt Mitspieler mit eigenen Mappen und Rechten an (Hochladen, Mappen der anderen sehen).
- **Abgleich mit dem PC, in beide Richtungen**: Deine Sammlung auf dem PC (z. B. in OneDrive) wird
  eingelesen und auf den Webspace übertragen, danach immer nur Neues und Geändertes. Umgekehrt landen Noten
  und Videos, die du unterwegs im Browser hochlädst, mit `Alles aktualisieren.bat` automatisch in deiner
  Sammlung am PC, und zwar genau in dem Ordner, den du beim Hochladen gewählt hast. Verschieben und Umbenennen am PC
  wird erkannt, Mappen und Favoriten bleiben erhalten. Deine Originale am PC werden nie gelöscht.
- **🔒 Private Dateien, auch vor angemeldeten Benutzern geschützt**: Gibst du z. B. einem Freund einen
  eigenen Zugang, soll er trotzdem nicht alles sehen. Private Ordner (samt Unterordnern) und Stücke sieht
  nur der Besitzer und, bei eigenen Uploads, wer sie hochgeladen hat. **Kein anderer Benutzer sieht sie, auch
  wenn er angemeldet ist.** Er findet sie weder in der Suche noch in Ordnern oder Mappen und kann sie auch nicht
  direkt abrufen.
  Ob ein Stück privat bleibt, entscheidest du gleich beim Hochladen. Später schaltest du es im Detail
  eines Stücks oder in der Ordnerleiste um. Ein Freigabe-Link zeigt ein privates Stück trotzdem, denn das ist
  eine bewusste Einzelfreigabe (z. B. ein Lernvideo für einen Schüler, der gar keinen Zugang hat).

## Aufbau

```
Einrichten.bat                Assistent für die Ersteinrichtung (tools/einrichten.py)
Index aktualisieren.bat       Sammlung einlesen (indexer/notenindex.py)
Webspace aktualisieren.bat    hochladen (deploy/hochladen.py)
Alles aktualisieren.bat       Ordnung nachziehen + Uploads holen + einlesen + hochladen in einem
                              (deploy/ordnung_nachziehen.py, deploy/uploads_holen.py)
Notenmappe starten.bat        lokal ansehen (braucht portables PHP in tools/php)

indexer/          liest die Sammlungsordner ein (läuft am PC)
  config.json       deine Ordner – erzeugt der Assistent (Vorlage: config.sample.json)
  notenindex.py     kopiert, liest Eigenschaften/Text/OCR, erzeugt Vorschaubilder und index.db
  ocr_win.py        Texterkennung über die in Windows eingebaute OCR
public/           die Web-App (PHP + JavaScript) – kommt auf den Webspace
deploy/           Hochladen per FTP/FTPS oder SSH
  ziel.local.json   Webspace-Zugang (Vorlage: ziel.sample.json)
  zugang.local.json Benutzer + Passwort-Hash
data/             erzeugt: files/ (Kopie der Noten), thumbs/, index.db, user.db
docs/             Anleitungen
```

**Die Originalordner werden nie verändert.** `data/files` ist nur eine Kopie.

Am Server ist `_data/user.db` (Mappen, Favoriten, Freigaben, Benutzer) führend. Das gilt auch für
`_data/uploads/` (im Browser hochgeladene Noten). `Alles aktualisieren.bat` holt hochgeladene Noten in die
Sammlung am PC (in den Ordner, der beim Hochladen gewählt wurde); nach dem nächsten
Hochladen hängt die App Mappen, Favoriten und Korrekturen auf die eingelesene Datei um. Das Hochladen vom PC überschreibt beides nicht
(außer mit `--userdb`).

## Für Entwickler

- Server: PHP 8.1+ mit pdo_sqlite (FTS5), keine weitere Datenbank, kein Build-Schritt.
- PC: Python 3.10+, Pakete in `requirements.txt` (PyMuPDF, Pillow, unter Windows winrt für die OCR).
- Lokal testen: `tools\php\php.exe -S 127.0.0.1:8080 -t public` mit `public/config.php` (Vorlage:
  `config.sample.php`). Eine andere Konfiguration lädst du per Umgebungsvariable `NM_CONFIG=Pfad\zur\config.php`.
- Nach Änderungen an App-Dateien die Cache-Version `SHELL` in `public/sw.js` erhöhen.
- Persönliche Daten und Zugänge stehen in `.gitignore` (`data/`, `*.local.json`, `indexer/config.json`, `public/config.php`).

Enthaltene Bibliotheken: [PDF.js](https://mozilla.github.io/pdf.js/) und [Tesseract.js](https://tesseract.projectnaptha.com/)
(beide Apache-2.0), [Mediabunny](https://mediabunny.dev/) (MPL-2.0, verkleinert Videos beim Hochladen im Browser)
und [pdf-lib](https://pdf-lib.js.org/) (MIT, schreibt bei personalisierten Freigaben den Namen auf die Seiten)
in `public/vendor/`.

## Entstehung: 100 % mit Claude Code

Die Notenmappe wurde **vollständig mit [Claude Code](https://claude.com/claude-code)** erstellt, dem
KI-Programmierwerkzeug von Anthropic. Das betrifft den ganzen Code, die Skripte und die Anleitungen. Die Ideen,
Anforderungen und Tests kommen von Musikern aus der Praxis. Programmiert wurde im Gespräch: beschreiben,
was gebraucht wird, Claude Code setzt es um, ausprobieren, nachbessern.

**Wichtig:** Die KI war nur das Werkzeug zum Programmieren. Die App selbst enthält keine KI und hat keine
Verbindung zu Anthropic oder einem anderen KI-Anbieter. Niemand außer dir und den Leuten, denen du etwas
freigibst, bekommt deine Noten zu sehen.

## Mitmachen

**💡 Du hast eine Idee oder einen Fehler gefunden?** Schreib es uns einfach in deinen eigenen Worten über
**[dieses Formular](https://docs.google.com/forms/d/e/1FAIpQLSdO3_UJC3hp2OEoyZqXlJ3u_i2mNfj5Z_JsMF9chBybWgAHaA/viewform)**.
Du brauchst kein Konto und keine Technikkenntnisse. Wir lesen jede Einsendung und setzen gute Ideen mit Claude Code um.
Den Link findest du auch in der App unter „ⓘ Über die Notenmappe“.

**Pull Requests sind herzlich willkommen!** Wer selbst programmiert (gern auch mit Claude Code, die Projektregeln stehen
in [`CLAUDE.md`](CLAUDE.md)), schickt einen Pull Request. Fehlerberichte gehen auch als
[Issue](https://github.com/Seitzruh/Notenmappe/issues). Hinweise für Änderungen:

- Die Oberfläche ist auf Deutsch und soll für Musiker ohne Technikkenntnisse verständlich bleiben.
- Kein Build-Schritt, keine weitere Datenbank: PHP + SQLite am Server, reines JavaScript im Browser.
- Nach Änderungen an App-Dateien die Cache-Version in `public/sw.js` erhöhen.
- Keine Noten, Datenbanken oder Zugangsdaten mitschicken (siehe `.gitignore`).
- Beiträge stehen unter derselben Lizenz (AGPL-3.0-or-later, mit der Urheberangabe aus `NOTICE.md`).

## Lizenz

Die Notenmappe ist freie Software unter der **GNU Affero General Public License v3.0 oder neuer**
(AGPL-3.0-or-later). Den vollständigen Text findest du in [LICENSE](LICENSE).

- Jeder darf sie kostenlos **verwenden**, **weitergeben** und **verändern**, auch für Vereine und Gruppen.
- **Veränderte Fassungen müssen ebenfalls frei bleiben.** Wer sie weitergibt oder für andere im Internet
  betreibt, muss den Quellcode seiner Änderungen unter derselben Lizenz zugänglich machen.
- **Wer weiterentwickelt, muss auf das Ursprungsprojekt verweisen.** Das ist eine Zusatzbedingung
  nach Abschnitt 7(b) der AGPL, siehe [NOTICE.md](NOTICE.md). Zu erhalten sind die Datei `NOTICE.md`,
  der Hinweis „Über die Notenmappe“ in der App (© Helmut Seitz und Mitwirkende, Link auf dieses
  Projekt) und die Urheberzeilen in den Quelldateien. Veränderte Fassungen müssen als solche erkennbar sein.
- Es gibt keine Gewährleistung, die Nutzung geschieht auf eigene Verantwortung.

Die Lizenz gilt für den Programmcode, nicht für deine Noten. Die gehören weiterhin dir bzw. den Rechteinhabern.

## Urheberrecht

Gekaufte Noten dürfen meist nicht vervielfältigt oder weitergegeben werden. Freigaben sind für die
eigene Spielgruppe gedacht: Links mit Ablaufdatum, nichts öffentlich auffindbar.

**Für die Inhalte ist verantwortlich, wer die Notenmappe betreibt.** Die Notenmappe ist nur das Programm.
Welche Noten, Texte und Videos jemand in seiner eigenen Installation speichert, zeigt oder freigibt, entscheidet
er selbst – und er muss selbst dafür sorgen, dass er das darf. Die Urheber des Programms kennen diese Inhalte
nicht, haben keinen Zugriff darauf und haften nicht dafür.
