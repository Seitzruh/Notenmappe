# Ersteinrichtung – Schritt für Schritt

Diese Anleitung bringt deine Notensammlung vom PC auf deinen eigenen Webspace. Danach kannst du
sie auf Handy, Tablet und Laptop nutzen und Mappen mit Mitspielern teilen.

Zeitbedarf: etwa 30 Minuten Einrichtung. Dazu kommt das erste Einlesen und Hochladen, das je nach
Größe der Sammlung einige Minuten bis mehrere Stunden läuft (unbeaufsichtigt).

---

## Einfacher mit Claude Code

Alles in dieser Anleitung kannst du selbst machen, Schritt für Schritt wie beschrieben. Wenn du
[Claude Code](https://claude.com/claude-code) hast (kostenpflichtig, läuft am PC), geht es einfacher:
Du sagst Claude Code in normalem Deutsch, was du willst, und es erledigt Einrichten, Einlesen und
Hochladen für dich. Die Notenmappe ist selbst vollständig so entstanden.

Das bringt zwei Vorteile gegenüber dem reinen Einlesen:

- **Fotos und Scans:** Claude Code sieht sich ein Blatt an und erkennt Titel, Tanzart und Verfasser auch
  dort, wo die eingebaute Texterkennung nichts Brauchbares liefert (Handschrift, schiefe Fotos, verschnörkelte Titel).
- **Hefte und Liederbücher:** Claude Code erstellt ein sauberes Inhaltsverzeichnis, auch wenn im Heft
  keines gedruckt ist oder das gedruckte nicht zu den Seiten passt. So findest du jedes einzelne Stück.
  In der [Demo](https://notenmappe.kisimpel.de) ist ein Liederbuch mit über 1000 Liedern so erschlossen.

So gehst du vor: Schritt 0 bis 2 dieser Anleitung erledigen (Webspace besorgen, Notenmappe
herunterladen), dann Claude Code im Ordner der Notenmappe starten und diesen Text eingeben.
Du musst nichts daran anpassen – Claude Code fragt dich nach allem, was es braucht:

```text
Richte mir die Notenmappe ein. Lies dazu zuerst CLAUDE.md, README.md und docs/ERSTEINRICHTUNG.md.

Frag mich zuerst nach allem, was du von mir brauchst, eins nach dem anderen und in einfachen
Worten: wo meine Noten am PC liegen, die Adresse meines Webspace und die Zugangsdaten dazu
(Server, Benutzer, Ordner). Sag mir jeweils, wo ich die Angabe finde.

1. Sieh dir meine Sammlung an und schlage mir vor, welche Hauptordner es geben soll.
   Frag nach, bevor du etwas festlegst.
2. Richte alles ein (Werkzeuge, Sammlungsordner, Anmeldung, Webspace). Passwörter gebe ich selbst
   ein – sag mir, wann und wo.
3. Lies die Sammlung ein. Meine Originale darfst du nur lesen, nie ändern, umbenennen oder löschen.
4. Prüfe danach das Ergebnis: Wo ein Stück keinen brauchbaren Titel hat (Fotos, Scans), sieh dir das
   Blatt an und trag den richtigen Titel ein. Bei Heften und Liederbüchern prüfe das
   Inhaltsverzeichnis und erstelle ein besseres, wo Stücke fehlen oder Seiten nicht stimmen.
   Zeig mir bei jedem Heft kurz, was du geändert hast.
5. Lade alles auf den Webspace hoch und prüfe, ob die Seite läuft. Schreib am Server nur in den
   Ordner der Notenmappe.
6. Erklär mir zum Schluss in drei Sätzen, wie ich später neue Noten dazubekomme.
```

Später reicht dann ein Satz wie „Ich habe neue Noten im Ordner Griffschrift, lies sie ein und lade
sie hoch“. Deine Zugangsdaten bleiben dabei auf deinem PC, in denselben Dateien wie beim Einrichten von Hand.

> **Gut zu wissen:** Claude Code liest dabei deine Noten, um Titel und Inhalt zu erkennen. Die Seiten
> gehen dafür an den Dienst von Anthropic. Bei einer großen Sammlung kann das Durchsehen aller Fotos
> und Hefte dein Kontingent spürbar belasten – sag dann z. B. „erst nur den Ordner Griffschrift“.

---

## 0. Was du brauchst

| | |
|---|---|
| **PC mit Windows 10/11** | Zum Einlesen der Sammlung. Mac/Linux geht auch, siehe [unten](#ohne-windows) |
| **Python 3.10 oder neuer** | Kostenlos von [python.org](https://www.python.org/downloads/). Beim Installieren **„Add python.exe to PATH“** anhaken. Oder in der Eingabeaufforderung: `winget install Python.Python.3.13` |
| **Webspace mit PHP 8.1+, SQLite (FTS5), HTTPS** | Siehe [HOSTING.md](HOSTING.md). Ein günstiger Tarif für 1 bis 5 € im Monat reicht. Ebenso reicht ein eigener günstiger Homeserver oder ein NAS zu Hause ([Anleitung](HOSTING.md#optional-eigener-homeserver-linux-z-b-ubuntu)) |
| **FTP-Zugang zum Webspace** | Findest du im Kundenbereich deines Anbieters. SSH geht auch und ist schneller |

Deine Noten sollten in Ordnern liegen, zum Beispiel so:

```
Noten\                         ← diesen Ordner wählst du beim Einrichten
  Griffschrift\                ← wird Hauptordner „Griffschrift“ (= Filter in der App)
    Walzer\                    ← bleibt Unterordner
    Polka\
  Noten\                       ← Hauptordner „Noten“
  Liedtexte\                   ← Hauptordner „Liedtexte“
```

> **Wichtig:** Jeder Hauptordner wird in der App zugleich ein **Suchbegriff/Filter**, z. B. die
> Filter-Knöpfe „Griffschrift“, „Noten“, „Liedtexte“. Lege darum wenige, grobe Hauptordner an
> (nach Art oder Instrument) und sortiere feiner in Unterordnern.

Unterstützt werden PDF, JPG, PNG, GIF, WEBP, BMP, TIF sowie Videos und Audio. Eine große Video-Sammlung
kann am PC bleiben und wird dann nicht hochgeladen. Einzelne Lernvideos lädst du in der App hoch
(Hauptordner „Lernvideo“, bis 500 MB je Datei) und gibst sie gezielt per Link frei, z. B. einem Schüler.

Keine Sammlung am PC? Kein Problem: Überspringe Schritt 2 des Assistenten. Die Noten kommen dann
später direkt im Browser per Foto oder PDF in die App.

---

## 1. Webspace vorbereiten (einmalig, im Kundenbereich des Anbieters)

1. **Subdomain anlegen**, z. B. `noten.meine-domain.de`. Als Zielordner einen neuen, leeren Ordner
   angeben, z. B. `noten`. Wer keine eigene Domain hat, nimmt die Adresse, die der Anbieter mitliefert.
2. **SSL/HTTPS einschalten** für diese Subdomain (meist „Let's Encrypt“, kostenlos). Ohne HTTPS
   funktionieren Offline-Speichern und „App auf den Startbildschirm“ nicht.
3. **PHP-Version** auf 8.1 oder neuer stellen (meist unter „PHP-Einstellungen“).
4. **FTP-Zugangsdaten** notieren: Server (z. B. `ftp.mein-anbieter.de`), Benutzername und Passwort.
   Gut zu wissen: In welchem Ordner landet man nach der FTP-Anmeldung? Der Zielordner im Assistenten
   wird **von dort aus** angegeben, z. B. `noten` oder `www/noten`.
5. *Optional prüfen:* Die Datei `check.php` aus diesem Paket per FTP in den Ordner laden und
   `https://noten.meine-domain.de/check.php` öffnen. Bei „SQLite“ und „Volltext (FTS5)“ muss **ja**
   stehen. Danach `check.php` wieder löschen.

---

## 2. Notenmappe herunterladen

- **Mit Git:** `git clone https://github.com/Seitzruh/Notenmappe.git C:\Notenmappe`
- **Ohne Git:** Auf [github.com/Seitzruh/Notenmappe](https://github.com/Seitzruh/Notenmappe) „Code → Download ZIP“ wählen und nach z. B. `C:\Notenmappe` entpacken.

Ein Ordner ohne OneDrive-Synchronisierung ist am besten, weil dort später viele Dateien entstehen.

---

## 3. Einrichten.bat – der Assistent

Doppelklick auf **`Einrichten.bat`**. Der Assistent fragt vier Dinge ab. Ein Eingabevorschlag steht in
`[Klammern]` und wird mit Enter übernommen:

1. **Werkzeuge installieren:** Das geschieht automatisch und dauert 1 bis 3 Minuten.
2. **Deine Sammlung:** Du wählst den Ordner mit deinen Noten. Jeder Unterordner wird ein Hauptordner.
   Je Hauptordner kannst du den Namen in der App ändern und ein Instrument vorgeben (z. B. Steirische,
   Gitarre, Gesang). Bei Video-Ordnern fragt der Assistent, ob sie nur am PC bleiben sollen.
3. **Deine Anmeldung:** Benutzername und Passwort für die App. Du bist damit der **Besitzer** und
   kannst später in der App Mitspieler anlegen. Das Passwort wird nur verschlüsselt (als Hash) gespeichert.
4. **Dein Webspace:** Adresse, FTP-Server, Benutzer und Zielordner. Die Verbindung wird gleich getestet.
   Das FTP-Passwort wird nur gespeichert, wenn du das ausdrücklich willst. Sonst fragt das Hochladen
   jedes Mal danach.

Einen einzelnen Schritt wiederholen (z. B. ein Passwort ändern) geht so:
`Einrichten.bat` erneut starten und bei den anderen Schritten Enter drücken. Für das Passwort
gibt es zusätzlich `deploy\Passwort setzen.bat`.

Der Assistent legt diese Dateien an. Sie enthalten deine Zugänge und gehören **nie** in ein
öffentliches Git:

| Datei | Inhalt |
|---|---|
| `indexer\config.json` | deine Sammlungsordner (Vorlage mit allen Optionen: `config.sample.json`) |
| `deploy\zugang.local.json` | Benutzer + Passwort-Hash für die App |
| `deploy\ziel.local.json` | Webspace-Zugang (Vorlage: `ziel.sample.json`) |

---

## 4. Sammlung einlesen – `Index aktualisieren.bat`

Doppelklick. Das Skript

- kopiert deine Noten nach `data\files`. **Die Originale werden nie verändert.**
- liest Titel, PDF-Eigenschaften und Text aus. Bei Fotos und Scans geschieht das per Texterkennung,
  damit die Suche auch Liedtexte findet.
- erkennt Tanzarten (Walzer, Polka …), Merkmale (Weihnachten, Lied …) und Hefte mit Inhaltsverzeichnis.
- erzeugt Vorschaubilder und den Suchindex `data\index.db`.

Das erste Einlesen dauert bei einigen tausend Dateien leicht eine Stunde oder länger. Danach werden
nur Neues und Geändertes eingelesen, meist in Sekunden.

**Texterkennung:** Sie nutzt die in Windows eingebaute Erkennung. Dafür muss die Sprache
„Deutsch“ installiert sein (Einstellungen → Zeit und Sprache → Sprache). Ohne sie läuft das Einlesen
trotzdem, Fotos sind dann nur über Titel und Ordner auffindbar.

*Optional: lokal ansehen.* `Notenmappe starten.bat` öffnet die App auf dem PC. Dafür braucht es
ein portables PHP im Ordner `tools\php`: Das Windows-ZIP „VS17 x64 Non Thread Safe“ von
[windows.php.net/download](https://windows.php.net/download/) dorthin entpacken.

---

## 5. Auf den Webspace hochladen – `Webspace aktualisieren.bat`

Doppelklick. Übertragen werden die App, deine Noten, die Vorschaubilder und der Suchindex.

- **Beim ersten Mal wird alles übertragen.** Bei 3 GB über FTP dauert das je nach Leitung 1 bis 4 Stunden.
  **Abbrechen und neu starten ist jederzeit möglich.** Das Skript macht dort weiter, wo es aufgehört hat.
- **Danach** wird nur Neues und Geändertes übertragen. Am Server wird gelöscht, was es am PC nicht mehr gibt.
- `Webspace aktualisieren.bat --probe` zeigt nur an, was passieren würde.

Dann im Browser die Adresse öffnen (z. B. `https://noten.meine-domain.de`) und anmelden. Fertig!

**Am Handy/Tablet:** Die Adresse öffnen und dann „Zum Home-Bildschirm“ wählen (iPhone: Teilen-Symbol;
Android: Menü ⋮). Danach startet die Notenmappe wie eine App.

---

## 6. Im Alltag

| Was | Wie |
|---|---|
| Neue Noten am PC in die Ordner gelegt | **`Alles aktualisieren.bat`** (oder einzeln: `Index aktualisieren.bat`, dann `Webspace aktualisieren.bat`) |
| Unterwegs ein Stück dazu | In der App **⬆ Hochladen** (Foto oder PDF) – kein PC nötig. Beim nächsten `Alles aktualisieren.bat` landet es auch in deiner Sammlung am PC: in dem Ordner, den du beim Hochladen gewählt hast. Online steht es ebenfalls gleich in diesem Ordner; „Neu hochgeladen“ zeigt nur die letzten 30 Tage. Mappen und Favoriten bleiben erhalten |
| Ordner umbenennen, verschieben, löschen | **Am PC** in den Sammlungsordnern (nicht per FTP am Server – das würde beim nächsten Hochladen wieder rückgängig gemacht), dann `Alles aktualisieren.bat`. Umbenennen/Verschieben behält Mappen und Favoriten |
| Mitspieler einladen | In der App unter Benutzer anlegen, oder eine Mappe per Link freigeben (1 Tag bis unbegrenzt) |
| Neuer Hauptordner | Am PC einen neuen Unterordner anlegen und `Einrichten.bat` erneut starten (Schritt 2), oder in der App beim Hochladen „+ neuer Hauptordner …“ |

**Mappen, Favoriten, Freigaben und Benutzer** liegen am Server in `_data/user.db`. Dasselbe gilt
für die im Browser hochgeladenen Noten in `_data/uploads/`. **Der Server ist hier führend.** Das
Hochladen vom PC überschreibt sie nie, außer mit `--userdb`, was du normalerweise nicht brauchst.

---

## 7. Sicherung

Lade den Ordner `_data` am Server ab und zu per FTP herunter (z. B. mit [FileZilla](https://filezilla-project.org/)).
Wichtig sind vor allem `_data/user.db` und `_data/uploads/`. Alles andere entsteht am PC neu.

---

## Ohne Windows

Mac und Linux gehen auch, nur ohne Texterkennung für Fotos:

```bash
python3 tools/einrichten.py                 # Assistent
.venv/bin/python indexer/notenindex.py      # Sammlung einlesen
.venv/bin/python deploy/hochladen.py        # hochladen
```

---

## Wenn etwas nicht klappt

| Meldung / Problem | Lösung |
|---|---|
| „FTP-Verbindung fehlgeschlagen“ mit Hinweis auf FTPS | Der Server kann kein verschlüsseltes FTP. Im Assistenten bei „Verschlüsselt (FTPS)?“ **nein** wählen. Das nur tun, wenn der Anbieter wirklich kein FTPS anbietet |
| „FTP-Anmeldung abgelehnt“ | Benutzer/Passwort prüfen. Manche Anbieter verlangen den Benutzer in der Form `name@domain` |
| „kann kein MLSD“ | Sehr alter FTP-Server. Anbieter fragen oder SSH verwenden |
| Im Browser „Fehler 500“ oder eine leere Seite | PHP-Version im Kundenbereich auf 8.1+ stellen. Mit `check.php` prüfen |
| Im Browser „config.php fehlt“ | `Webspace aktualisieren.bat` lief noch nicht vollständig. Erneut starten |
| Anmelden geht nicht | `deploy\Passwort setzen.bat`, dann `Webspace aktualisieren.bat` |
| Video ist „zu groß“ | Grenze sind 500 MB je Datei. Video kürzen oder in 720p aufnehmen. Die Upload-Grenze des Webspace selbst spielt keine Rolle, große Dateien gehen in Stücken |
| Video spielt auf manchen Geräten nicht | iPhone-Videos sind meist HEVC. Für alle Geräte: iPhone → Einstellungen → Kamera → Formate → „Maximale Kompatibilität“ (doppelt so groß) |
| Mappen/Uploads im Browser lassen sich nicht speichern | Der Ordner `_data` muss für PHP beschreibbar sein. Per FTP die Rechte von `_data` auf 755 setzen, bei manchen Anbietern 775 |
| Erstes Hochladen bricht immer wieder ab | Einfach neu starten. Es geht dort weiter, wo es aufgehört hat |

---

## Urheberrecht

Gekaufte Noten dürfen meist nicht vervielfältigt oder öffentlich weitergegeben werden. Die
Notenmappe ist für die **eigene** Sammlung und die eigene Spielgruppe gedacht. Freigabe-Links
laufen ab und sind nicht öffentlich auffindbar.
