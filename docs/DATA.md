# Daten für Data Science

Alle Daten liegen in einer SQLite-Datei – im Browser des Handys (IndexedDB). Das
Schema ist bewusst **long/tidy**: jede Zeile ist eine Beobachtung, und neben jedem Ist-Wert
steht der Soll-Wert (was der Algorithmus vorgeschrieben hat). Damit lässt sich sowohl der
eigene Fortschritt als auch der **Algorithmus selbst** evaluieren.

**Export:** In der App unter Profil → Deine Daten:

* **Backup (.sqlite)** – die komplette Datenbank als normale SQLite-Datei. Lässt sich direkt mit
  Python (`sqlite3`, pandas), R oder „DB Browser for SQLite“ öffnen und wieder in die App einspielen.
* **CSV-Export (ZIP)** – alle Tabellen unten als CSV (`mfp_<tabelle>.csv`, UTF-8, Komma-getrennt).

Schema-Version: `PRAGMA user_version` = 3 (Migrationen in `frontend/src/core/migrations/`).
Exporte der früheren Server-Version (Version 1) lassen sich einspielen und werden automatisch migriert.
Die Tabelle `users` enthält nur den einen lokalen Nutzer (id 1).

## Tabellen

### `sets` – ein Satz/Intervall-Block pro Zeile
| Spalte | Bedeutung |
|---|---|
| `id` | UUID (vom Client erzeugt, idempotent) |
| `workout_id`, `workout_date`, `workout_type` | Zugehörige Einheit |
| `block_key` | Slot (z. B. `a_squat`, `home_push`, `hiit`) |
| `exercise_id` | Übung/Variante (siehe `frontend/src/core/catalog.ts`) |
| `set_index`, `set_type` | Reihenfolge; `warmup`/`work`/`test`/`interval`/`steady`/`done` |
| `target_load_kg`, `target_reps`, `target_rir`, `target_seconds` | **Vorgabe** |
| `load_kg`, `reps`, `rir`, `seconds` | **Ist** (RIR = Wdh. in Reserve, 4 = „4+") |
| `distance_m`, `avg_hr`, `rounds` | Ausdauer |
| `bodyweight_kg` | Trendgewicht zum Zeitpunkt (bei Körpergewichtsübungen) |

### `workouts`
`date`, `type`, `status`, `meso_week`, `readiness_class`, `session_rpe` (CR-10), `duration_min`,
`notes`, `prescription_json` (komplette Vorgabe), `result_json` (Modell-Updates der Einheit).
Trainingslast = `session_rpe × duration_min` (Foster).

### `readiness` – täglicher Check-in
`sleep_quality`, `energy`, `soreness`, `stress` (1–5), `sleep_hours`, `steps`, `resting_hr`,
`composite` (1–5, höher = besser), `class`, `zscore` (gegen persönliche 28-Tage-Basis).

### `body_metrics`
`date`, `weight_kg`, `waist_cm`.

### `state_history` – Verlauf aller Modellzustände
`key` (`e1rm:<übung>`, `bwcap:<muster>`, `hold:core`, `hiit`, `zone2`), `value`, `variance`,
`observation` (Rohmessung der Einheit), `level`, `ref` (Variante), `bodyweight_kg`, `source`.
→ Mit `value ± sqrt(variance)` erhält man Glättung + Unsicherheit; `observation` ist die
ungefilterte Messung.

### `benchmarks`
Testergebnisse je Block: `test_id` (`e1rm:…`, `bwcap:…`, `max_reps:…`, `hold_max:…`,
`vo2max`, `weight_trend`, `waist`), `value`, `unit`, `raw_json`.

### `mesocycles`
Blöcke mit `start_date`, `end_date`, `status`, `volume_adj_json` (Satz-Anpassung je Gruppe),
`decisions_json` (Entscheidungen Woche 5/6 inkl. Signalen), `summary_json` (Auswertung).

## Beispiel

Siehe `analysis/example_analysis.py` (pandas): e1RM-Verlauf, RIR-Kalibrierung
(Soll- vs. Ist-Wiederholungen) und Zusammenhang Readiness ↔ Leistung.

## Programme

`profile.program` (`standard` | `rekomp`) und `profile.program_start` (Datum der Wahl, ab dem die
Phasen gezählt werden) kamen mit Migration 003. Beim Wechsel zu *Rekomposition* legt die App für
Übungen ohne bisherige Schätzung die Startgewichte des Plans als e1RM an
(`state_history.source = 'seed'`, `observation` = Startgewicht). Die Zirkel-Übungen zu Hause haben
eigene Kapazitäts-Schlüssel (`bwcap:rk_squat`, `bwcap:rk_push`, `bwcap:rk_bridge`, `bwcap:rk_lunge`,
`bwcap:rk_pull`, `bwcap:rk_deadbug`; `bwcap:rk_back` aus der ersten Version).
