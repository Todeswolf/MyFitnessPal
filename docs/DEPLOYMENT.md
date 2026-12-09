# Deployment auf dem Raspberry Pi 4 (4 GB) mit Tunnel

Ziel: App läuft dauerhaft auf dem Pi, erreichbar per HTTPS vom Handy – obwohl der
Mobilfunkrouter keine öffentliche IP / Portfreigabe hat (CGNAT). Lösung: **Cloudflare Tunnel**
(ausgehende Verbindung, kein offener Port). Ressourcenbedarf: ~80–150 MB RAM.

## 0. Voraussetzungen

* Raspberry Pi OS **64-bit** (Bookworm oder neuer), idealerweise von USB-SSD gebootet.
* Eine eigene Domain, deren DNS bei Cloudflare liegt (Free-Plan reicht).
  Keine Domain? → Alternative mit Tailscale am Ende.

## 1. Pi vorbereiten

```bash
sudo apt update && sudo apt full-upgrade -y
sudo apt install -y git unattended-upgrades
curl -fsSL https://get.docker.com | sh
sudo usermod -aG docker $USER   # danach neu einloggen
```

## 2. Code holen und konfigurieren

```bash
git clone <dein-repo-url> ~/myfintesspal
cd ~/myfintesspal
cp .env.example .env
openssl rand -base64 24          # -> als MFP_SETUP_TOKEN in .env eintragen
chmod 600 .env
```

## 3. Cloudflare Tunnel anlegen

1. Cloudflare Dashboard → **Zero Trust → Networks → Tunnels → Create a tunnel** (cloudflared).
2. Token kopieren → in `.env` als `TUNNEL_TOKEN`.
3. **Public Hostname** hinzufügen: z. B. `fit.deinedomain.de` → Service `HTTP` → `app:8000`.
4. `MFP_ALLOWED_ORIGINS=https://fit.deinedomain.de` in `.env` setzen.
5. Empfohlen: **Zero Trust → Access → Applications** → Self-hosted für `fit.deinedomain.de`,
   Policy „Emails = deine Adresse", Login per One-Time-PIN. Session-Dauer z. B. 1 Monat,
   damit die installierte PWA nicht ständig neu fragt.

## 4. Starten

```bash
docker compose build        # baut Frontend + Backend für arm64 (dauert beim 1. Mal einige Minuten)
docker compose up -d
docker compose ps           # app sollte "healthy" werden
```

Dann `https://fit.deinedomain.de` am Handy öffnen → Setup-Token, Benutzername, Passwort →
im Browser-Menü **„Zum Startbildschirm hinzufügen"** (Android: Chrome; iOS: Safari → Teilen).

## 5. Backups

```bash
deploy/backup.sh                                   # manuell
sudo cp deploy/myfintesspal-backup.* /etc/systemd/system/
# Pfade/User in der .service-Datei anpassen, dann:
sudo systemctl daemon-reload && sudo systemctl enable --now myfintesspal-backup.timer
```

Verschlüsselt (empfohlen, wenn Backups den Pi verlassen): `sudo apt install age`,
Schlüssel mit `age-keygen` erzeugen, `AGE_RECIPIENT=age1…` in der Service-Datei als
`Environment=` setzen. Wiederherstellen: `deploy/restore.sh backups/<datei>.sqlite3.gz`.

## 6. Updates

```bash
cd ~/myfintesspal && git pull
docker compose build --pull && docker compose up -d
```

Datenbank-Migrationen laufen automatisch beim Start (`backend/app/migrations/NNN_*.sql`).
Vor Updates sicherheitshalber `deploy/backup.sh`. Das `cloudflared`-Image in
`docker-compose.yml` sollte auf eine feste Version gepinnt werden.

## Alternative ohne Domain: Tailscale

Tailscale auf Pi und Handy installieren, dann auf dem Pi:

```bash
# Compose: tunnel-Service entfernen, beim app-Service "ports: ['127.0.0.1:8000:8000']" ergänzen
# und dort networks durch das Default-Netz ersetzen (internal-Netze können keine Ports veröffentlichen)
sudo tailscale serve --bg 8000
```

Ergebnis: `https://<pi-name>.<tailnet>.ts.net` mit gültigem Zertifikat, nur für deine eigenen
Geräte erreichbar (Ende-zu-Ende verschlüsselt, kein Dritter sieht den Klartext). Nachteil: Das
Handy braucht die Tailscale-App aktiv. `MFP_ALLOWED_ORIGINS` und `MFP_TRUST_PROXY_HEADER`
entsprechend anpassen (Header leer lassen).

## Lokal auf dem PC testen (Docker Desktop)

```bash
docker compose -f docker-compose.local.yml up --build
```

Browser: http://localhost:8000 · Setup-Token: `local-test-token`. Beenden mit Strg+C;
Daten löschen: `docker compose -f docker-compose.local.yml down -v`.

## Lokale Entwicklung

```bash
cd backend && pip install -r requirements-dev.txt
MFP_COOKIE_SECURE=0 MFP_SETUP_TOKEN=dev-token-123 python -m uvicorn app.main:app_factory --factory --reload
cd frontend && npm install && npm run dev     # http://localhost:5173, /api wird proxied
```

Tests: `cd backend && pytest` · `cd frontend && npm test && npm run typecheck`.
