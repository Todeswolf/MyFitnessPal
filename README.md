# MyFintessPal

Selbst gehostete Fitness-PWA mit **adaptivem, wissenschaftlich fundiertem Trainingsplan**:
2 Gym-Tage + Home-Workouts ohne Geräte, für **Abnehmen, Kraft und Fitness**.
Läuft dauerhaft auf einem Raspberry Pi 4 hinter einem Cloudflare Tunnel (kein offener Port,
funktioniert mit Mobilfunkrouter/CGNAT). Kein Ernährungstracking – bewusst.

## Was die App macht

- **Heute-Screen:** 30-Sekunden-Check-in (Schlaf, Energie, Muskelkater, Stress) → passt die
  Einheit an deinen persönlichen Normalwert an. Vorschlag nach Wochenplan, Alternativen mit einem Tipp.
- **Workout-Modus:** Gewichte aus deinem geschätzten 1RM, nach jedem Satz neu berechnet
  (Wiederholungen + Reserve/RIR). Pausentimer mit Vibration, Supersätze, Intervall-Timer,
  Varianten-Leitern für Körpergewichtsübungen. **Funktioniert offline** (Gym-Keller) und
  synchronisiert später.
- **Lernendes Modell:** Kalman-Filter je Übung, Körpergewichts-Kapazität (Abnehmen macht
  Übungen automatisch leichter → schwerere Varianten), HIIT-/Zone-2-Progression per Session-RPE.
- **Blöcke à 4–6 Wochen:** Ab Woche 4 entscheidet die App anhand von Erholung und Fortschritt,
  wann die **Testwoche** (Benchmark + Entlastung) kommt, und kalibriert danach das Volumen pro
  Muskelgruppe neu.
- **Fortschritt:** Kraftkurven mit Unsicherheit, Gewichtstrend (geglättet), VO₂max, Trainingslast.
- **Data Science:** Tidy-Schema mit Soll/Ist je Satz, CSV-/SQLite-Export, Beispielanalyse.

## Dokumentation

| | |
|---|---|
| [docs/TUTORIAL.md](docs/TUTORIAL.md) | **Technik-Tutorial:** wie die App gebaut ist – zum Selbstlernen |
| [docs/SCIENCE.md](docs/SCIENCE.md) | Studienlage & warum der Plan so aussieht |
| [docs/ALGORITHMS.md](docs/ALGORITHMS.md) | Alle Formeln und Entscheidungsregeln |
| [docs/SECURITY.md](docs/SECURITY.md) | Sicherheitskonzept |
| [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) | Raspberry Pi + Cloudflare Tunnel (oder Tailscale), Backups, Updates |
| [docs/DATA.md](docs/DATA.md) | Datenmodell für Analysen |

## Schnellstart (Pi)

```bash
git clone <repo> myfintesspal && cd myfintesspal
cp .env.example .env   # TUNNEL_TOKEN, MFP_ALLOWED_ORIGINS, MFP_SETUP_TOKEN setzen
docker compose up -d --build
```

## Architektur

```
Handy (PWA, Service Worker, Offline-Outbox)
   │ HTTPS
Cloudflare (TLS, optional Access/OTP)
   │ ausgehender Tunnel
Raspberry Pi: cloudflared ──(internes Docker-Netz, kein Internet)── FastAPI + SQLite (WAL)
```

- `backend/` – Python 3.12, FastAPI, SQLite, Argon2id. Engine in `app/engine/` (pure Funktionen).
- `frontend/` – Preact + TypeScript + Vite, ~26 KB gzip, keine Fremd-Requests.
- `deploy/` – Backup/Restore, systemd-Timer.

## Entwicklung & Tests

```bash
cd backend && pip install -r requirements-dev.txt && pytest && ruff check app tests
cd frontend && npm install && npm test && npm run build
```

Hinweis: Die App ersetzt keine ärztliche Beratung. Bei Schmerzen, Schwindel oder Brustdruck
Training abbrechen.
