# Sicherheitskonzept

MyFintessPal ist **local-first**: Es gibt keinen Server, kein Konto und keine Datenübertragung.
Die App besteht nur aus statischen Dateien (HTML, JS, CSS, WebAssembly), die einmal von
GitHub Pages geladen werden. Alle Trainingsdaten bleiben in einer SQLite-Datenbank im Browser
des Handys.

Die frühere Server-Version (FastAPI auf dem Raspberry Pi, Login, Tunnel) liegt auf dem Branch
`server-version`. Ihr Sicherheitskonzept ist dort in `docs/SECURITY.md` beschrieben.

## Bedrohungsmodell

Die Daten sind Gesundheitsdaten (DSGVO Art. 9). Weil sie das Gerät nie verlassen, fallen ganze
Angriffsklassen weg: Datenlecks beim Server, Credential-Stuffing, Brute-Force-Logins,
Session-Diebstahl, CSRF und offene Ports.

Was bleibt:

| Risiko | Gegenmaßnahme |
|---|---|
| **Datenverlust** (Handy weg/kaputt, Browserdaten gelöscht, Speicher geräumt) | Backup-Erinnerung nach 7 Tagen; Backup per Teilen-Dialog (z. B. Google Drive); `navigator.storage.persist()` schützt vor automatischem Räumen; App installieren (Startbildschirm) |
| **Eingeschleuster Code (XSS / Supply Chain)** könnte Daten auslesen | Strikte CSP; keine Fremd-Domains; keine Laufzeit-Abhängigkeiten außer Preact und sql.js; `package-lock.json` gepinnt; `npm audit` in der CI |
| **Manipulierte Version auf GitHub Pages** (z. B. kompromittiertes GitHub-Konto) | 2-Faktor-Login für GitHub aktivieren; nur `main` wird veröffentlicht, nur nach grünen Tests |
| **Jemand hat das entsperrte Handy** | Bildschirmsperre des Handys; die App hat bewusst keine eigene PIN (falsche Sicherheit, die Daten liegen ohnehin unverschlüsselt im Browserprofil) |
| **Kaputte/fremde Backup-Datei** wird eingespielt | Prüfung auf SQLite-Format, `PRAGMA quick_check`, Schema-Version, genau ein lokaler Nutzer. Die vorherige Datenbank wird als `db.beforeImport` aufbewahrt |
| **Zwei Tabs überschreiben sich gegenseitig** | Exklusive Web-Lock: Ein zweiter Tab wird blockiert |

## Web-Härtung

* **Content Security Policy** (als `<meta>`-Tag, weil GitHub Pages keine eigenen Header erlaubt):
  `default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; connect-src 'self'; …`
  * keine Inline-Skripte und -Styles
  * keine fremden Domains, also auch keine Fonts, CDNs oder Tracker
  * `connect-src 'self'`: Die App *kann* gar keine Daten an andere Server schicken
  * `'wasm-unsafe-eval'` ist nötig, damit SQLite als WebAssembly laufen darf. Es erlaubt kein
    `eval()` für JavaScript.
* `Referrer-Policy: no-referrer` (per Meta-Tag).
* Der Service Worker cacht nur die App-Dateien, keine Trainingsdaten.

## Datenintegrität

* **Validierung:** Alle Eingaben laufen durch dieselben Prüfregeln, die vorher der Server
  hatte (`core/validate.ts`): Typen, Wertebereiche, keine unbekannten Felder. Das schützt den
  Datensatz und die Algorithmen vor Tippfehlern.
* **Atomarität:** Jede Änderung ist eine SQLite-Transaktion. Danach wird die *ganze*
  Datenbankdatei in einer IndexedDB-Transaktion gespeichert. Ein Absturz verliert also
  höchstens die letzte Eingabe und kann die Datei nicht beschädigen.
* **SQL nur mit Platzhaltern** (`?`), nie mit eingesetzten Nutzereingaben.
* **Migrationen** sind versioniert (`PRAGMA user_version`). Eine Datenbank aus einer *neueren*
  App-Version wird abgelehnt statt beschädigt.

## Grenzen (ehrlich)

* Die Datenbank liegt **unverschlüsselt** im Browserprofil, wie bei fast allen Apps.
  Geschützt ist sie durch die Geräteverschlüsselung und die Bildschirmsperre des Handys.
* Backups sind normale `.sqlite`-Dateien. Wer sie in einer Cloud speichert, vertraut diesem
  Anbieter. Wer das nicht will, verschlüsselt die Datei vorher (z. B. mit `age`) oder speichert
  sie lokal auf dem PC.
* Die App-Dateien sind öffentlich (bei öffentlichem Repo). Das ist unkritisch, weil sie keine
  Daten oder Geheimnisse enthalten.
