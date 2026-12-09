# Veröffentlichen, installieren, sichern

Die App besteht nur aus statischen Dateien. Jeder Webspace mit HTTPS kann sie ausliefern.
Hier beschrieben ist **GitHub Pages**: kostenlos und automatisch bei jedem Push.

> Warum überhaupt HTTPS-Hosting, wenn alles lokal läuft? Browser erlauben Service Worker
> (Offline-Betrieb), „Zum Startbildschirm hinzufügen“ und dauerhaften Speicher nur für Seiten
> über HTTPS. Nach dem ersten Laden braucht die App kein Netz mehr.

## 1. GitHub Pages einschalten (einmalig)

GitHub Pages ist für **öffentliche** Repositories kostenlos. Für private Repositories braucht
es einen bezahlten GitHub-Plan. Öffentlich machen ist hier unkritisch: Das Repo enthält nur
Code, keine Trainingsdaten und keine Geheimnisse.

1. GitHub → Repository → **Settings → General → Danger Zone → Change visibility → Public**
   (oder bezahlter Plan: dann unter **Settings → Secrets and variables → Actions → Variables**
   die Variable `DEPLOY_PAGES` = `true` anlegen).
2. **Settings → Pages → Build and deployment → Source: „GitHub Actions“.**
3. Unter **Actions** den Workflow „Deploy to GitHub Pages“ einmal per **Run workflow** starten
   (danach läuft er bei jedem Push auf `main` automatisch).
4. Die Adresse steht anschließend unter Settings → Pages, z. B.
   `https://<dein-github-name>.github.io/MyFitnessPal/`.

Der Workflow (`.github/workflows/deploy.yml`) führt vor jeder Veröffentlichung alle Tests aus.
Eine kaputte Version wird also nicht veröffentlicht.

**Alternative ohne öffentliches Repo:** Cloudflare Pages oder Netlify (beide kostenlos, auch
mit privaten Repos). Build-Befehl: `cd frontend && npm ci && npm run build`, Ausgabeordner:
`frontend/dist`.

## 2. Auf dem Handy installieren

* **Android (Chrome):** Adresse öffnen → Menü ⋮ → **„App installieren“** bzw. „Zum
  Startbildschirm hinzufügen“.
* **iPhone (Safari):** Adresse öffnen → Teilen-Symbol → **„Zum Home-Bildschirm“**.
  Wichtig auf dem iPhone: Die App *immer über das Home-Bildschirm-Symbol* öffnen. Safari-Tabs
  und die installierte App haben getrennte Speicher.

Die Installation ist mehr als Kosmetik. Installierte Apps bekommen vom Browser eher
**dauerhaften Speicher** zugesprochen, der nicht automatisch geräumt wird. Den Status zeigt die
App unter Profil → Deine Daten.

## 3. Backups – das Wichtigste

Weil es keinen Server gibt, existieren deine Daten **nur auf dem Handy**. Deshalb:

* **Profil → Backup teilen / speichern** öffnet den Teilen-Dialog. Dort z. B. „In Drive
  speichern“ wählen oder dir die Datei per Mail schicken.
* Die App erinnert auf dem Heute-Screen, wenn das letzte Backup älter als 7 Tage ist.
* **Wiederherstellen** (neues Handy, Browserdaten gelöscht): App öffnen → im ersten Schritt
  „Ich habe schon ein Backup – einspielen“, oder später unter Profil → Backup einspielen.
* Ein Backup ist eine normale SQLite-Datei. Man kann sie am PC direkt analysieren
  (`python analysis/example_analysis.py myfintesspal-2026-01-31.sqlite`).
* Exporte der früheren Server-Version (`myfintesspal.sqlite3`) lassen sich genauso einspielen.

## 4. Updates

Jeder Push auf `main` veröffentlicht automatisch eine neue Version. Die App holt sie beim
nächsten Öffnen mit Netz. Die Datenbank wird dabei bei Bedarf automatisch migriert, die Daten
bleiben erhalten.

## 5. Lokal entwickeln und testen

```bash
cd frontend
npm install
npm run dev            # Entwicklungsserver mit Hot Reload: http://localhost:5173
npm test               # alle Unit- und Integrationstests
npm run build          # Produktions-Build nach frontend/dist
npm run preview        # Build lokal ansehen: http://localhost:4173
```

Vom Handy im selben WLAN testen: `npm run dev -- --host` und die angezeigte
`http://192.168.…`-Adresse öffnen. Ohne HTTPS laufen dort aber weder Service Worker noch
Installation. Für einen echten Test also besser die GitHub-Pages-Adresse verwenden.

Browser-Ende-zu-Ende-Test (braucht das npm-Paket `playwright`):

```bash
npm run build && npm run preview &
npm run e2e
```

## Und der Raspberry Pi?

Wird nicht mehr gebraucht. Die frühere Server-Variante (FastAPI + Cloudflare Tunnel) liegt
vollständig auf dem Branch `server-version`, falls du sie dir ansehen oder weiterbetreiben willst.
