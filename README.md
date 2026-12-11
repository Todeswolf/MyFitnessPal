# MyFintessPal

Fitness-PWA mit **adaptivem, wissenschaftlich fundiertem Trainingsplan**:
2 Gym-Tage + Home-Workouts ohne Geräte, für **Abnehmen, Kraft und Fitness**.
Kein Ernährungstracking – bewusst.

**Local-first:** Die App läuft komplett auf dem Handy. Es gibt keinen Server, kein Konto und
keine Datenübertragung. Die Trainingsdaten liegen in einer SQLite-Datenbank im Browser und
funktionieren immer offline. Die App-Dateien kommen kostenlos von GitHub Pages.

## Was die App macht

- **Zwei Programme** (umschaltbar unter Profil):
  - *Standard (adaptiv):* Gym A/B mit Grundübungen, Körpergewichts-Kraft, Intervalle, Zone 2.
  - *Rekomposition (empfohlen):* 2× Ganzkörper im Gym (je 7 Übungen), 1–2× Zirkel zu Hause ohne
    Geräte, Startgewichte aus dem ersten Training, Phase 1 (Woche 1–4, 2–3 Wdh. Reserve), Phase 2
    (ab Woche 5, 1–2 Wdh. Reserve), Hinweis zur Überprüfung nach Woche 12. Bewertung und
    Begründung der Anpassungen: [docs/SCIENCE.md](docs/SCIENCE.md), Abschnitt 8.
- **Klare Anweisungen:** Jede Übung hat ein „So geht's“ (Gewicht, Wiederholungen, Pause, was du
  einträgst).
- **Heute-Screen:**
  - 30-Sekunden-Check-in (Schlaf, Energie, Muskelkater, Stress). Danach passt die App die
    Einheit an deinen persönlichen Normalwert an.
  - Vorschlag nach Wochenplan, Alternativen mit einem Tipp.
- **Workout-Modus:**
  - Gewichte aus deinem geschätzten 1RM, nach jedem Satz neu berechnet (Wiederholungen +
    Reserve/RIR).
  - Pausentimer mit Vibration, Supersätze, Intervall-Timer.
  - Varianten-Leitern für Körpergewichtsübungen.
- **Lernendes Modell:**
  - Kalman-Filter je Übung.
  - Körpergewichts-Kapazität: Abnehmen macht Übungen automatisch leichter, die App schlägt
    dann schwerere Varianten vor.
  - HIIT- und Zone-2-Progression per Session-RPE.
- **Blöcke à 4–6 Wochen:** Ab Woche 4 entscheidet die App anhand von Erholung und Fortschritt,
  wann die **Testwoche** (Benchmark + Entlastung) kommt. Danach kalibriert sie das Volumen pro
  Muskelgruppe neu.
- **Fortschritt:** Kraftkurven mit Unsicherheit, Gewichtstrend (geglättet), VO₂max, Trainingslast.
- **Deine Daten:**
  - Backup als `.sqlite`-Datei über den Teilen-Dialog, z. B. in Google Drive.
  - Erinnerung, wenn das letzte Backup älter als 7 Tage ist.
  - CSV-Export für Data Science.

## Dokumentation

| | |
|---|---|
| [docs/TUTORIAL.md](docs/TUTORIAL.md) | **Technik-Tutorial:** wie die App gebaut ist – zum Selbstlernen |
| [docs/SCIENCE.md](docs/SCIENCE.md) | Studienlage & warum der Plan so aussieht |
| [docs/ALGORITHMS.md](docs/ALGORITHMS.md) | Alle Formeln und Entscheidungsregeln |
| [docs/SECURITY.md](docs/SECURITY.md) | Sicherheitskonzept |
| [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) | Veröffentlichen (GitHub Pages), aufs Handy installieren, Backups |
| [docs/DATA.md](docs/DATA.md) | Datenmodell für Analysen |

## Architektur

```
GitHub Pages  ── liefert einmal die App-Dateien (HTML/JS/CSS/WASM) ──▶  Handy
                                                                         │
            PWA (Preact + TypeScript), Service Worker → läuft offline    │
            core/router.ts      „API" im Browser: Validierung, Transaktionen
            core/services.ts    Mesozyklus-Logik, Lernen nach jeder Einheit
            core/{strength,adaptation,planner,catalog}.ts   reine Algorithmen
            SQLite (sql.js / WebAssembly) ──▶ IndexedDB (eine Datei)
```

- `frontend/` – die ganze App. ~66 KB JavaScript + 340 KB SQLite-WebAssembly (gzip).
- `analysis/` – Beispielanalyse mit pandas für die exportierte `.sqlite`-Datei.
- `tools/` – Erzeugung des Referenzszenarios (Python → TypeScript-Port, siehe Tutorial).
- Branch `server-version` – die frühere Version mit Python-Server auf dem Raspberry Pi.

## Entwicklung & Tests

```bash
cd frontend
npm install
npm run dev      # http://localhost:5173
npm test         # 74 Tests, u. a. 16 Wochen Referenzszenario gegen die Python-Version
npm run build    # → frontend/dist
```

Hinweis: Die App ersetzt keine ärztliche Beratung. Bei Schmerzen, Schwindel oder Brustdruck
Training abbrechen.
