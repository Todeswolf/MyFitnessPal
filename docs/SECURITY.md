# Sicherheitskonzept

Bedrohungsmodell: Ein persönlicher Server, öffentlich über einen Tunnel erreichbar. Angreifer
sind automatisierte Scanner, Credential-Stuffing und Cross-Site-Angriffe auf deinen Browser.
Die Daten sind Gesundheitsdaten (DSGVO Art. 9) → Vertraulichkeit hat Priorität.

## Netzwerk

* **Kein offener Port** am Router oder Pi: `cloudflared` baut nur eine **ausgehende** Verbindung
  auf (funktioniert hinter Mobilfunk-CGNAT). Compose veröffentlicht keine Ports.
* Der App-Container hängt an einem `internal: true`-Netz: **kein Internetzugang** (selbst bei
  einer Code-Ausführungslücke kein Nachladen/Exfiltrieren über das Netz).
* TLS terminiert bei Cloudflare; empfohlen zusätzlich **Cloudflare Access** (Zero Trust,
  E-Mail-OTP oder Passkey) vor die App schalten → Angreifer erreichen die App gar nicht erst.
  Hinweis: Cloudflare sieht den entschlüsselten Verkehr (TLS-Terminierung). Wer das nicht will:
  Tailscale (Ende-zu-Ende, nur eigene Geräte) – siehe DEPLOYMENT.md.

## Authentifizierung

* Erstes Konto nur mit **Setup-Token** (aus `.env` oder einmalig in den lokalen Logs) –
  verhindert, dass jemand die frisch gestartete Instanz „übernimmt".
* Passwörter: **Argon2id** (argon2-cffi, RFC-9106-Profil), min. 12 Zeichen, automatisches Rehash.
* Sitzungen: 256-bit-Zufallstoken im Cookie `__Host-mfp_session`
  (`Secure; HttpOnly; SameSite=Strict; Path=/`). In der DB liegt nur der SHA-256-Hash.
  30 Tage gleitend; „Überall abmelden"; Passwortwechsel beendet alle anderen Sitzungen.
* Brute-Force: 10 Versuche/15 min pro IP (echte Client-IP über `CF-Connecting-IP`, nur wenn
  konfiguriert) + Konto-Sperre ab 5 Fehlversuchen (1 min, verdoppelnd bis 1 h).
  Konstante Antwortzeiten bei unbekanntem Nutzer (Dummy-Hash).
* Audit-Log (`audit_log`): Logins, Fehlversuche, Sperren, Passwortwechsel.

## Web-Härtung

* **CSRF:** SameSite=Strict + Pflicht-Header `X-MFP-CSRF` bei allen schreibenden Requests
  (Formulare fremder Seiten können ihn nicht setzen; CORS-Preflights werden nie erlaubt)
  + Origin-Prüfung.
* **CSP:** `default-src 'self'`, keine Inline-Skripte/-Styles, keine Fremd-Domains,
  `frame-ancestors 'none'`. Keine externen Fonts/CDNs/Tracker.
* HSTS, `nosniff`, `Referrer-Policy: no-referrer`, COOP/CORP, restriktive Permissions-Policy.
* API-Antworten `Cache-Control: no-store`; der Service Worker cacht **nie** `/api/*`.
* Strikte Eingabevalidierung (Pydantic, `extra="forbid"`, Wertebereiche), parametrisierte SQL.
* Pfad-Traversal-Schutz bei statischen Dateien; keine OpenAPI-/Docs-Endpunkte in Produktion.

## Container

* Non-root (UID 10001), `read_only` Root-FS, `cap_drop: ALL`, `no-new-privileges`,
  Speicher-/PID-Limits, nur `/data` beschreibbar.
* Abhängigkeiten gepinnt (`requirements.txt`, `package-lock.json`); Frontend-Tests laufen im Build.

## Daten

* SQLite mit WAL; tägliches Backup über die SQLite-Backup-API mit Integritätsprüfung,
  optional verschlüsselt mit `age`, Rotation 30 Tage.
* Der Datenbank-Export entfernt Passwort-Hash, Sitzungen und Audit-Log.

## Empfohlene Pi-Härtung

* SSH nur mit Schlüssel, `PasswordAuthentication no`; `unattended-upgrades`.
* Docker-Images regelmäßig aktualisieren (`docker compose pull && docker compose build --pull`).
* USB-SSD statt SD-Karte für `/var/lib/docker` (Langlebigkeit, Datenverlust).
* Backups zusätzlich **außerhalb** des Pis speichern (verschlüsselt).

## Bekannte Restrisiken / nächste Schritte

* Passkeys/WebAuthn als zweiter Faktor (bis dahin: Cloudflare Access davorschalten).
* Rate-Limit ist prozesslokal (ein Worker – passt für den Pi).
