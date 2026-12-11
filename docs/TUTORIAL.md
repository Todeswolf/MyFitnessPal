# Technik-Tutorial: Wie MyFintessPal gebaut ist – und wie du so etwas selbst baust

Dieses Tutorial geht den **echten Code** dieses Repos Schritt für Schritt durch. Es zeigt nicht
nur, *was* dort steht, sondern auch *warum*: welche Entscheidungen getroffen wurden, welche
Alternativen es gab, welche Fehler passiert sind und wie man sie findet. Wenn du es
durcharbeitest, solltest du am Ende eine vergleichbare App selbst planen und bauen können.

Die App hat eine kleine Geschichte, und die ist selbst lehrreich: Zuerst war sie eine klassische
**Client-Server-App** mit Python-Backend auf einem Raspberry Pi (Branch `server-version`).
Dann kam die Frage: *„Braucht es überhaupt einen Server, wenn die App nur für mich ist?“*
Die Antwort war nein. Die App wurde zu einer **Local-first-App** umgebaut, die komplett im
Browser läuft. Kapitel 14 zeigt, wie man so einen Umbau macht, ohne dabei etwas kaputtzumachen.

> **Wie lesen?** Kapitel 1–4 geben den Überblick. Danach kannst du linear lesen (empfohlen)
> oder direkt in einen Bereich springen. Öffne beim Lesen immer die genannte Datei daneben.
> Viele Kapitel enden mit **„Selbst ausprobieren“**.

---

## Inhalt

1. [Das große Bild](#1-das-große-bild)
2. [Technologie-Entscheidungen und Alternativen](#2-technologie-entscheidungen-und-alternativen)
3. [Arbeitsumgebung einrichten](#3-arbeitsumgebung-einrichten)
4. [Repo-Struktur](#4-repo-struktur)
5. [SQLite im Browser: Datenbank, Transaktionen, Migrationen](#5-sqlite-im-browser)
6. [Datenmodell: Daten so speichern, dass man sie analysieren kann](#6-datenmodell)
7. [Die Trainings-Engine: Algorithmen als reine Funktionen](#7-die-trainings-engine)
8. [Der Planer: Vom Modellzustand zur konkreten Einheit](#8-der-planer)
9. [Die Service-Schicht: Orchestrierung & Zustandsmaschine](#9-die-service-schicht)
10. [Eine „API“ ohne Server: Router & Validierung](#10-eine-api-ohne-server)
11. [Speichern im Browser: IndexedDB, Backups, Export](#11-speichern-im-browser)
12. [Sicherheit in einer Local-first-App](#12-sicherheit)
13. [Tests: Wie man weiß, dass es funktioniert](#13-tests)
14. [Vom Server zu Local-first: Portieren mit Golden-Master-Test](#14-portieren-mit-golden-master)
15. [Frontend-Grundlagen: Vite, TypeScript, Preact](#15-frontend-grundlagen)
16. [Der Workout-Screen: State-Management in der Praxis](#16-der-workout-screen)
17. [Design-System mit CSS & Diagramme ohne Bibliothek](#17-design-system--diagramme)
18. [PWA: Manifest & Service Worker](#18-pwa-manifest--service-worker)
19. [Veröffentlichen mit GitHub Pages & CI](#19-veröffentlichen)
20. [Debugging-Geschichten: Die echten Bugs](#20-debugging-geschichten)
21. [Übungen zum Weiterbauen](#21-übungen)
22. [Glossar](#22-glossar)
23. [Weiterlernen](#23-weiterlernen)

---

## 1. Das große Bild

### 1.1 Was die App tun muss

Bevor man eine Zeile Code schreibt, formuliert man **Anforderungen**, und zwar getrennt nach
*funktional* (was sie tut) und *nicht-funktional* (wie gut sie es tut):

| Funktional | Nicht-funktional |
|---|---|
| Trainings planen (Gym + Home) | Funktioniert offline (Gym-Keller) |
| Sätze erfassen, Pausentimer | Gute UX auf dem Handy |
| Plan passt sich an Leistung & Erholung an | Gesundheitsdaten: privat und sicher |
| Benchmark alle 4–6 Wochen | Kein Datenverlust |
| Daten exportierbar für Data Science | Wartbar & testbar („solide Basis“) |
| | Möglichst kein Betriebsaufwand |

Die nicht-funktionalen Anforderungen bestimmen die **Architektur** oft stärker als die
funktionalen. Die Zeile „Möglichst kein Betriebsaufwand“ hat hier am Ende den ganzen Server
überflüssig gemacht.

### 1.2 Architektur

```
GitHub Pages ── liefert einmalig statische Dateien ──▶ Handy
                                                        │
┌──────────────────────────── Handy ────────────────────┴──────────┐
│  PWA (Preact + TypeScript)                                       │
│   ├─ views/*            UI (Heute, Workout, Plan, Fortschritt…)  │
│   ├─ lib/api.ts         api("PUT", "/api/…")  ← wie früher fetch │
│   │      │                                                       │
│   │      ▼                                                       │
│   ├─ core/router.ts     „API“: URL → Funktion, Validierung, TX   │
│   ├─ core/services.ts   Orchestrierung, Mesozyklus-Logik         │
│   ├─ core/strength.ts … reine Algorithmen (ohne DB)              │
│   ├─ core/db.ts         SQLite (sql.js = SQLite als WebAssembly) │
│   ├─ core/storage.ts    IndexedDB: speichert die DB-Datei        │
│   └─ public/sw.js       Service Worker: App-Dateien offline      │
└──────────────────────────────────────────────────────────────────┘
```

Das wichtigste Prinzip dahinter ist die **Schichtentrennung** (*separation of concerns*):

- **Engine** (`strength.ts`, `adaptation.ts`, `planner.ts`, `catalog.ts`) weiß nichts von
  Datenbank oder UI. Sie bekommt Zahlen und gibt Zahlen zurück. Dadurch ist sie leicht zu
  testen, leicht zu verstehen und leicht auszutauschen.
- **services.ts** weiß, wie die Daten gespeichert sind, und ruft die Engine auf.
- **router.ts** bildet „Requests“ (Methode + Pfad + JSON) auf Services ab, prüft Eingaben und
  klammert alles in Transaktionen.
- **Views** kennen nur `api(...)`.

Diese Trennung hat sich beim Umbau ausgezahlt: Die Views mussten kaum geändert werden, weil
sie weiter `api("PUT", "/api/...")` aufrufen. Nur antwortet darauf jetzt `router.ts` statt
eines Servers.

### 1.3 Lebenszyklus einer Eingabe

Was passiert, wenn du im Gym auf ✓ für einen Satz tippst?

1. `Workout.tsx` → `logSet()` speichert den Satz sofort im lokalen Workout-Zustand
   (`localStorage`) und berechnet die nächsten Gewichte (`nextLoad` aus `strength.ts`).
2. `enqueue("PUT", "/api/workouts/<id>/sets/<uuid>", …)` ruft `api()` auf.
3. `api()` wartet, bis die Datenbank geladen ist (`ready()`), und ruft `router.handle()` auf.
4. Der Router findet die passende Route und **validiert** den Body gegen das Schema `SetIn`.
5. In einer **SQLite-Transaktion** läuft `services.upsertSet()`.
6. Danach wird die ganze Datenbankdatei (`db.export()`) in **IndexedDB** gespeichert.
7. Fertig, typischerweise in wenigen Millisekunden und ohne Netz.

---

## 2. Technologie-Entscheidungen und Alternativen

Gute Entwickler können **begründen**, warum sie ein Werkzeug wählen.

### Server oder kein Server?

| | Client-Server (Branch `server-version`) | Local-first (jetzt) |
|---|---|---|
| Betrieb | Pi, Docker, Tunnel, Updates, Backups-Cronjob | nichts (statische Dateien) |
| Offline | nur mit Outbox-Warteschlange | immer, von Natur aus |
| Mehrere Geräte | ja | nein (Backup/Import zum Wechseln) |
| Sicherheit | Login, Sessions, CSRF, Brute-Force-Schutz … | Daten verlassen das Gerät nie |
| Datenverlust-Risiko | Pi-Ausfall, SD-Karte | Handy-Verlust → **Backups nötig** |

Für **eine Person auf einem Gerät** gewinnt Local-first klar. Bräuchte man Handy *und* PC
gleichzeitig oder mehrere Nutzer, wäre ein Server (oder eine Sync-Lösung) wieder sinnvoll.

> **Merksatz:** Die beste Komponente ist die, die man nicht braucht. Jeder Server ist
> Wartungsaufwand und Angriffsfläche.

### Logik: Python-Prototyp, TypeScript-Produkt

Die Algorithmen wurden zuerst in **Python** geschrieben: schnell zu prototypen und nah an der
Data-Science-Welt (pandas, numpy). Weil jetzt alles im Browser laufen muss, wurden sie nach
**TypeScript** portiert. Wie man sicherstellt, dass dabei nichts schiefgeht, zeigt Kapitel 14.
Für Analysen bleibt Python das Werkzeug der Wahl (`analysis/example_analysis.py` liest die
exportierte Datenbank).

### Datenbank: SQLite – auch im Browser

- **SQLite** ist eine vollständige SQL-Datenbank in einer einzigen Datei.
- **sql.js** ist SQLite, mit *Emscripten* nach **WebAssembly** kompiliert. Es läuft im
  Browser fast so schnell wie nativ.
- Der Vorteil gegenüber der browser-eigenen IndexedDB als Datenbank: echtes SQL (JOINs,
  GROUP BY …), dasselbe Schema wie vorher, und ein Backup ist eine **normale `.sqlite`-Datei**,
  die pandas direkt lesen kann.
- **Nachteil:** sql.js hält die Datenbank im Arbeitsspeicher. Gespeichert wird, indem man
  die ganze Datei exportiert und in IndexedDB ablegt. Bei wenigen MB (Jahre an Trainingsdaten)
  ist das unproblematisch. Bei hunderten MB würde man **wa-sqlite mit OPFS** (Origin Private
  File System) nehmen, das direkt auf Dateiblöcke schreibt.
- **Kein ORM:** SQL wird direkt geschrieben. Bei ~10 Tabellen ist das lesbarer als eine
  Abstraktion, und SQL brauchst du für Data Science sowieso.

### Frontend: Preact + TypeScript + Vite

- **Preact** ist eine 4-KB-Variante von React mit (fast) derselben API. Was du hier lernst,
  funktioniert 1:1 in React.
- **TypeScript** findet Fehler, bevor der Code läuft.
- **Vite** ist das Build-Werkzeug: Dev-Server mit sofortigem Neuladen, Produktions-Build mit
  minimierten, gehashten Dateien.
- **Keine UI- und keine Chart-Bibliothek:** weniger Abhängigkeiten heißt weniger
  Angriffsfläche und ein kleineres Bundle. Außerdem bleibt die strenge Content-Security-Policy
  einfach. Laufzeit-Abhängigkeiten gibt es genau zwei: `preact` und `sql.js`.

### Hosting: GitHub Pages

Kostenlos, HTTPS inklusive, Deployment per GitHub Actions bei jedem Push. HTTPS ist nötig, weil
Browser Service Worker, Installation und dauerhaften Speicher nur über HTTPS erlauben.

> **Merksatz:** Wähle die **langweiligste** Technologie, die die Anforderungen erfüllt.

---

## 3. Arbeitsumgebung einrichten

| Werkzeug | Wozu | Installation |
|---|---|---|
| Git | Versionsverwaltung | git-scm.com |
| Node.js 22 (LTS) | Build, Tests | nodejs.org |
| VS Code | Editor | code.visualstudio.com, Erweiterungen: ESLint, SQLite Viewer |
| Python ≥ 3.12 (optional) | Datenanalyse, Referenzszenario | python.org |

```bash
git clone https://github.com/Todeswolf/MyFitnessPal.git
cd MyFitnessPal/frontend
npm install        # installiert exakt die Versionen aus package-lock.json
npm run dev        # http://localhost:5173
npm test           # alle Tests
```

`npm run dev` startet den **Vite-Dev-Server**: Änderungen am Code erscheinen sofort im Browser,
ohne Neuladen (*Hot Module Replacement*). Öffne die Browser-Entwicklertools (F12) →
**Application → IndexedDB → myfintesspal**: Dort siehst du die gespeicherte Datenbankdatei.

---

## 4. Repo-Struktur

```
MyFitnessPal/
├── frontend/
│   ├── index.html              Einstiegsseite
│   ├── vite.config.ts          Build-Konfiguration (+ Content-Security-Policy)
│   ├── public/                 sw.js (Service Worker), manifest, Icons
│   ├── e2e/smoke.mjs           Browser-Test mit Playwright
│   └── src/
│       ├── main.tsx            Einstieg, Service Worker registrieren
│       ├── App.tsx             Routing, Start, Onboarding-Gate, Tab-Leiste
│       ├── styles.css          Design-System
│       ├── core/               ← die „Backend“-Logik, läuft im Browser
│       │   ├── catalog.ts      Übungen, Slots, Leitern
│       │   ├── strength.ts     e1RM, Kalman, Autoregulation, Leitern
│       │   ├── adaptation.ts   Readiness, Gewichtstrend, Blockregeln
│       │   ├── planner.ts      Modellzustand → konkrete Einheit
│       │   ├── services.ts     Anwendungslogik (DB + Engine)
│       │   ├── router.ts       „API“: Pfade, Validierung, Transaktionen
│       │   ├── validate.ts     Eingabe-Schemas
│       │   ├── db.ts           sql.js-Wrapper, Migrationen
│       │   ├── storage.ts      IndexedDB, dauerhafter Speicher, Tab-Sperre
│       │   ├── exporter.ts     CSV + ZIP
│       │   ├── num.ts, dates.ts  Hilfsfunktionen (Rundung, Datum)
│       │   ├── migrations/     001_init.sql, 002_local.sql, 003_program.sql
│       │   ├── fixtures/       Referenzdaten für Tests
│       │   └── *.test.ts       Tests (Vitest)
│       ├── lib/                api.ts (Start, Speichern, Backup), store.ts, types.ts
│       ├── components/ui.tsx   Buttons, Stepper, Sheet, LineChart …
│       └── views/              Today, Workout, Plan, Progress, Settings, Onboarding
├── analysis/                   Beispiel-Datenanalyse (Python/pandas)
├── tools/                      Erzeugung des Referenzszenarios
├── docs/                       Doku (dieses Tutorial u. a.)
└── .github/workflows/          CI (Tests) und Deploy (GitHub Pages)
```

---

## 5. SQLite im Browser

Datei: `frontend/src/core/db.ts`.

### 5.1 Ein dünner Wrapper

```ts
export class DB {
  all<T = Row>(sql: string, params: Params = []): T[] {
    const st = this.raw.prepare(sql);
    try {
      st.bind(params);
      const out: T[] = [];
      while (st.step()) out.push(st.getAsObject() as T);
      return out;
    } finally {
      st.free();
    }
  }
  ...
}
```

sql.js hat eine etwas umständliche API (`prepare`, `bind`, `step`, `free`). Der Wrapper macht
daraus drei bequeme Methoden: `all` (alle Zeilen als Objekte), `get` (erste Zeile) und `run`
(schreiben, gibt die Anzahl geänderter Zeilen zurück).

**`try/finally` mit `st.free()`** ist wichtig: Ein Statement belegt Speicher im WebAssembly-
Heap, den JavaScripts Garbage Collector *nicht* aufräumt. Wer `free()` vergisst, hat ein
Speicherleck.

### 5.2 Transaktionen

```ts
tx<T>(fn: () => T): T {
  this.raw.run("BEGIN IMMEDIATE");
  try {
    const out = fn();
    this.raw.run("COMMIT");
    return out;
  } catch (e) {
    this.raw.run("ROLLBACK");
    throw e;
  }
}
```

Eine **Transaktion** bündelt mehrere Schreibvorgänge zu einem „Alles oder nichts“. Beispiel
`finishWorkout`: Es aktualisiert Modellzustände und schreibt Historie, Benchmarks und den
Workout-Status. Wirft etwas in der Mitte einen Fehler, darf nicht die Hälfte gespeichert sein.
Der Test `"a failed request changes nothing"` prüft genau das.

### 5.3 Migrationen

Die Datenbankstruktur ändert sich im Laufe eines Projekts. **Migrationen** sind nummerierte
SQL-Dateien, die genau einmal ausgeführt werden. Welche Version die Datenbank hat, merkt sich
SQLite in `PRAGMA user_version`:

```ts
export function migrate(db: DB): number {
  let current = Number(db.scalar("PRAGMA user_version"));
  if (current > SCHEMA_VERSION) throw new Error("Diese Datenbank stammt aus einer neueren App-Version.");
  for (const [version, sql] of MIGRATIONS) {
    if (version <= current) continue;
    db.tx(() => {
      for (const stmt of splitSql(sql)) db.run(stmt);
      db.run(`PRAGMA user_version = ${version}`);
    });
    current = version;
  }
  return current;
}
```

- `001_init.sql` ist das Schema der Server-Version, **unverändert**.
- `002_local.sql` löscht die Login-Tabellen, die lokal nicht mehr gebraucht werden.
- `003_program.sql` ergänzt im Profil die Programmwahl (Standard oder Rekomposition).

Dadurch kann man ein Backup der alten Server-Version einspielen: Es hat Version 1 und wird beim
Öffnen automatisch auf die aktuelle Version migriert (Test: `imports an export of the former server`).

**Regeln:**
- Eine veröffentlichte Migration ändert man nie wieder. Neue Änderung heißt neue Datei.
- Jede Migration ist eine Transaktion. Eine halb angewendete Migration ist einer der
  unangenehmsten Fehler überhaupt.
- Eine Datenbank aus einer *neueren* Version wird abgelehnt, statt sie zu beschädigen.

Die SQL-Dateien werden mit `import m001 from "./migrations/001_init.sql?raw"` eingebunden.
Das `?raw` ist ein Vite-Feature: Es importiert den Dateiinhalt als String.

### 5.4 Öffnen = prüfen

```ts
export function openDatabase(SQL, bytes?) {
  const db = new DB(new SQL.Database(bytes ?? undefined));
  const ok = db.scalar("PRAGMA quick_check");
  if (ok !== "ok") throw new Error("Datenbank ist beschädigt: " + ok);
  migrate(db);
  // genau ein lokaler Nutzer (id 1) …
}
```

Dieselbe Funktion öffnet die gespeicherte Datenbank beim Start *und* prüft importierte Backups.
**Eine Funktion für beide Wege** heißt: Es gibt keine Abkürzung, auf der eine Prüfung fehlt.

### Selbst ausprobieren

1. Mach in der App einen Check-in. Exportiere unter Profil ein Backup.
2. Öffne die Datei mit „SQLite Viewer“ in VS Code oder mit `python -c "import sqlite3; ..."`.
3. Führe `PRAGMA user_version;` und `SELECT * FROM readiness;` aus.

---

## 6. Datenmodell

Datei: `frontend/src/core/migrations/001_init.sql`.

### 6.1 Prinzip: „tidy data“

Für Analysen ist das **Long-Format** ideal: Eine Zeile ist eine Beobachtung. Statt einer
Tabelle `workouts` mit Spalten `satz1_gewicht, satz2_gewicht, …` gibt es eine Tabelle `sets`,
in der jeder Satz eine eigene Zeile ist. Das lässt sich direkt mit pandas gruppieren, filtern
und plotten.

### 6.2 Soll neben Ist

```sql
CREATE TABLE sets (
    ...
    target_load_kg  REAL,   -- was der Algorithmus vorgeschlagen hat
    target_reps     INTEGER,
    target_rir      REAL,
    load_kg         REAL,   -- was tatsächlich gemacht wurde
    reps            INTEGER,
    rir             REAL,
    bodyweight_kg   REAL,   -- Kontext für Körpergewichtsübungen
    ...
);
```

Damit kann man später nicht nur sich selbst bewerten, sondern auch **den Algorithmus**: Wie
oft lag die Vorgabe daneben? War sie systematisch zu leicht? Das ist der Unterschied zwischen
„Daten sammeln“ und „Daten sammeln, mit denen man etwas lernen kann“.

Aus demselben Grund speichert `workouts.prescription_json` die **komplette** Vorgabe der
Einheit. Man könnte sie zwar aus dem Modellzustand neu berechnen, aber der Modellzustand
ändert sich, die damalige Vorgabe nicht.

### 6.3 Aktueller Zustand vs. Historie

```sql
CREATE TABLE model_state (      -- genau eine Zeile pro Schlüssel: "wie ist es JETZT?"
    user_id, key, value, variance, level, ref, updated_at, PRIMARY KEY (user_id, key)
);
CREATE TABLE state_history (    -- jede Änderung als neue Zeile: "wie war es WANN?"
    id, user_id, key, date, value, variance, observation, bodyweight_kg, source, workout_id
);
```

Dieses Muster (Snapshot + Event-Log) siehst du in vielen Systemen. `model_state` lässt sich
schnell abfragen. `state_history` liefert die Kurven im Fortschritts-Screen und die Daten für
Analysen.

### 6.4 Weitere Designentscheidungen

- **`workouts.id` und `sets.id` sind UUIDs** (`crypto.randomUUID()`). Ein zweites Speichern
  desselben Satzes überschreibt den alten Eintrag, statt ein Duplikat anzulegen. Das nennt man
  **Idempotenz**.
- **`UNIQUE (user_id, date)` bei `readiness` und `body_metrics`**: höchstens ein Eintrag pro
  Tag; gespeichert per Upsert mit `INSERT … ON CONFLICT DO UPDATE`.
- **`CHECK (status IN (...))`**: Die Datenbank selbst verhindert ungültige Werte. Das ist die
  zweite Verteidigungslinie nach der Validierung.
- **Indizes** für häufige Abfragen, **`ON DELETE CASCADE`** für saubere Löschung.
- Die Spalte `user_id` gibt es noch, obwohl es nur einen Nutzer gibt. So bleibt das Schema
  kompatibel mit der Server-Version und allen Analyse-Skripten.

### Selbst ausprobieren

Schreibe eine SQL-Abfrage: „Durchschnittliche Abweichung Ist-Wdh. minus Soll-Wdh. pro Übung“.
(Die Lösung steht in `analysis/example_analysis.py`, Abschnitt 2.)

---

## 7. Die Trainings-Engine

Dateien: `strength.ts`, `adaptation.ts`, `catalog.ts`. Alle Funktionen sind **rein** (*pure*):
Gleiche Eingabe ergibt gleiche Ausgabe, ohne Seiteneffekte (keine Datenbank, keine Uhrzeit,
kein Zufall). Das macht sie trivial testbar und leicht zu durchdenken.

### 7.1 Kraft schätzen: Epley-Formel

Niemand soll jede Woche sein 1-Wiederholungs-Maximum (1RM) testen, das wäre riskant und
anstrengend. Stattdessen **schätzen** wir es aus normalen Sätzen. Die Epley-Formel lautet:

```
e1RM = Gewicht × (1 + Wiederholungen / 30)
```

Erweitert um die Reserve (RIR = *reps in reserve*): Wer 8 Wiederholungen schafft und noch 2 im
Tank hätte, hätte 10 bis zum Versagen geschafft.

```ts
export function epley1rm(load: number, reps: number, rir = 0): number {
  const rtf = Math.max(1, reps + Math.max(0, rir));      // reps to failure
  if (rtf <= 1) return load;
  return load * (1 + Math.min(rtf, MAX_RTF) / 30);
}

export function loadFor(e1rm: number, reps: number, rir: number): number {
  const rtf = Math.max(1, reps + rir);
  if (rtf <= 1) return e1rm;
  return e1rm / (1 + rtf / 30);                          // die Umkehrung
}
```

**Beispiel:**
- 80 kg × 8 Wiederholungen @ RIR 2 → e1RM = 80 × (1 + 10/30) = **106,7 kg**.
- Für 6 Wiederholungen @ RIR 2 → 106,7 / (1 + 8/30) = **84,2 kg**.

### 7.2 Messungen sind verrauscht → Kalman-Filter

Problem: Jede Einheit liefert einen etwas anderen e1RM (Tagesform, Schätzfehler beim RIR).
- Nimmt man einfach den letzten Wert, springt das Gewicht wild.
- Nimmt man den Durchschnitt aller Werte, reagiert es zu träge auf echten Fortschritt.

Der **Kalman-Filter** löst das elegant. Er hält zwei Zahlen pro Übung:
- `mean`: die beste Schätzung,
- `var`: wie *unsicher* wir sind (Varianz = Standardabweichung²).

Er arbeitet in zwei Schritten.

**(1) Vorhersage:** Zeit vergeht, also wird man unsicherer (Fortschritt oder Abbau möglich).

```ts
export function predict(est: Estimate, days: number): Estimate {
  const q = (PROCESS_REL_SD * est.mean) ** 2 * Math.max(0, days);   // PROCESS_REL_SD = 0.01
  return { mean: est.mean, var: est.var + q };
}
```

**(2) Update:** Eine neue Messung `z` mit eigenem Rauschen `r` kommt herein.

```ts
export function update(est: Estimate | null, z: number, relSd: number): Estimate {
  const r = (relSd * z) ** 2;
  if (est === null) return { mean: z, var: Math.max(r, (0.1 * z) ** 2) };
  const k = est.var / (est.var + r);           // Kalman-Gain: 0 … 1
  return { mean: est.mean + k * (z - est.mean), var: (1 - k) * est.var };
}
```

Der **Gain `k`** ist das Herz des Filters. Er entscheidet, wie sehr wir der neuen Messung glauben:
- Sind wir sehr unsicher (`var` groß) und ist die Messung genau (`r` klein), liegt `k` nahe 1:
  Die Messung zählt viel.
- Sind wir sehr sicher und ist die Messung ungenau, liegt `k` nahe 0: Die Messung zählt wenig.

**Durchgerechnetes Beispiel:**

| | Wert |
|---|---|
| Vorher | mean = 100 kg, var = 16 (also ±4 kg) |
| Satz | 80 kg × 8 @ RIR 2 → z = 106,67 kg |
| Messrauschen (siehe unten) | rel_sd = 0,025 + 0,015·2 + 0,006·(8−6) = 0,067 → r = (0,067·106,67)² ≈ 51,1 |
| Gain | k = 16 / (16 + 51,1) ≈ 0,238 |
| Neu | mean = 100 + 0,238·6,67 ≈ **101,6 kg**, var = 0,762·16 ≈ 12,2 (**±3,5 kg**) |

Die Schätzung bewegt sich vorsichtig in Richtung Messung, und die Unsicherheit sinkt.

**Woher kommt das Messrauschen?** Aus Domänenwissen:

```ts
export function measurementRelSd(reps: number, rir: number, o: { bodyweight?: boolean; test?: boolean } = {}) {
  const base = o.bodyweight ? 0.04 : 0.025;
  let rel = base + 0.015 * Math.max(0, rir) + (o.bodyweight ? 0.004 : 0.006) * Math.max(0, reps - 6);
  if (reps + rir > RELIABLE_RTF) rel *= o.bodyweight ? 1.5 : 2.0;   // > 12: Epley wird ungenau
  if (o.test) rel *= 0.6;                                            // Testsatz: RIR ist ~bekannt
  return rel;
}
```

Studien zeigen zweierlei: RIR-Schätzungen werden ungenauer, je weiter man vom Versagen weg ist,
und Epley wird bei vielen Wiederholungen ungenau. Genau das steht in dieser Formel. **Hier
steckt die eigentliche „Intelligenz“: Fachwissen in Zahlen übersetzen.**

**Welcher Satz zählt?** Pro Einheit wird nur der Satz mit dem *höchsten* e1RM verwendet
(`sessionObservation`), weil spätere Sätze durch Ermüdung systematisch niedriger ausfallen.
Würde man alle Sätze einzeln einspeisen, würde der Filter fälschlich „schwächer“ lernen.

> **Lernpunkt:** Ein Kalman-Filter in einer Dimension sind ~10 Zeilen Code. Das Konzept
> (Schätzung + Unsicherheit, gewichtet kombinieren) taucht überall auf: GPS, Robotik,
> Finanzdaten.

### 7.3 Autoregulation während der Einheit

Nach jedem Satz wird das Gewicht der übrigen Sätze angepasst:

```ts
export function nextLoad(prevLoad, reps, rir, targetReps, targetRir, increment): number {
  if (prevLoad <= 0 || reps <= 0) return prevLoad;
  const e = epley1rm(prevLoad, reps, rir);
  let raw = loadFor(e, targetReps, targetRir);
  raw = Math.min(Math.max(raw, prevLoad * 0.9), prevLoad * 1.1);   // Leitplanke: max ±10 % pro Satz
  return roundTo(raw, increment);                                  // auf Hantelscheiben runden
}
```

Beispiel: Die Vorgabe ist 6 Wiederholungen @ RIR 2. Du machst 80 kg × 8 @ RIR 3, also leichter
als gedacht:
- e = 80 × (1 + 11/30) = 109,3
- 109,3 / (1 + 8/30) = 86,3
- gerundet auf 2,5er-Schritte: **87,5 kg**

Die **Begrenzung auf ±10 %** ist eine Sicherheitsleitplanke: Ein Tippfehler (80 statt 8
Wiederholungen) darf nicht zu einem absurden Gewicht führen. **Gute Algorithmen haben
Leitplanken.**

### 7.4 Körpergewichts-Übungen als „Last“

Wie misst man Fortschritt bei Liegestützen, wenn es kein Gewicht gibt? Der Trick: Jede Variante
bewegt einen **Anteil des Körpergewichts**. Aus Studien gemessen sind das:
- normaler Liegestütz ~64 %,
- Knieliegestütz ~49 %,
- Füße erhöht ~74 %.

Damit wird jede Variante zu einer Last:

```
Last = Faktor × Körpergewicht
```

Dadurch funktionieren **dasselbe** e1RM-Modell und **derselbe** Kalman-Filter auch hier. Statt
e1RM heißt der Zustand „Kapazität“ `C` (in kg) pro Bewegungsmuster (`bwcap:push` usw.).

```ts
export function rtfFor(capacity: number, load: number): number {
  if (load <= 0) return MAX_RTF;
  return Math.max(0, Math.min(MAX_RTF, 30 * (capacity / load - 1)));
}
```

**Beispiel:** Eine 90-kg-Person schafft 15 Liegestütze @ RIR 2, also RTF 17.
Daraus folgt C = 0,64·90·(1 + 17/30) = 90,2 kg.
- Liegestütz mit erhöhten Füßen (0,74·90 = 66,6 kg): RTF = 30·(90,2/66,6 − 1) ≈ **10,6**.
- Nimmt die Person auf 85 kg ab, gilt für den normalen Liegestütz (0,64·85 = 54,4 kg):
  RTF ≈ **19,8** statt vorher 17.

**Abnehmen macht die Übungen also automatisch leichter**, und die App schlägt früher die
nächste Stufe vor. Das fällt ganz natürlich aus dem Modell heraus, ein Zeichen für ein gutes
Modell.

**Variante wählen** (`chooseVariation`): Die App nimmt die *schwerste* Variante, bei der noch
mindestens `Wdh_min + Ziel-RIR` möglich sind. Dabei gilt **Hysterese**: Um *aufzusteigen*,
braucht man 2 Wiederholungen Puffer. Ohne das würde die App bei Messrauschen zwischen zwei
Varianten hin- und herspringen. Hysterese kennst du vom Thermostat: Die Heizung geht bei 20 °C
an und bei 21 °C aus, nicht beides bei 20,5 °C.

### 7.5 Readiness: Persönlicher Normalwert statt fester Schwelle

```ts
export function readinessClass(today: number, history: number[], sleepHours: number | null = null) {
  const hist = history.slice(-28);
  if (hist.length >= 7) {
    const mu = fmean(hist);
    const sd = Math.max(pstdev(hist), 0.35);
    z = (today - mu) / sd;
    cls = z >= -0.75 ? "green" : z >= -1.75 ? "yellow" : "red";
  } else {
    cls = today >= 3.0 ? "green" : today >= 2.25 ? "yellow" : "red";
  }
  ...
}
```

**Konzept z-Wert:** „Wie viele Standardabweichungen liegt heute unter meinem Durchschnitt?“
Jemand, der sich *immer* mit 3 bewertet, ist bei 3 normal drauf. Jemand, der sonst 4,5 angibt,
ist bei 3 deutlich schlechter drauf. Feste Schwellen würden beide gleich behandeln.

**Warum die Untergrenze 0,35?** Wenn jemand immer exakt gleich antwortet, ist die
Standardabweichung 0. Dann droht eine Division durch 0, oder winzige Schwankungen werden zu
riesigen z-Werten. Solche **Randfälle** musst du immer mitdenken.
**Kaltstart:** Mit weniger als 7 Einträgen gibt es noch keinen Normalwert, also gelten feste
Schwellen.

### 7.6 Gewichtstrend: Exponentielle Glättung

Das Körpergewicht schwankt täglich um 1–2 kg (Wasser, Salz). Die geglättete Kurve:

```ts
const gap = last ? Math.max(1, diffDays(d, last)) : 1;
const a = 1 - (1 - alpha) ** gap;     // Lücken korrekt behandeln
trend = trend + a * (w - trend);
```

Jeder neue Wert zieht den Trend um 10 % in seine Richtung. Der Clou ist die
**Lückenbehandlung**: Hast du 5 Tage nicht gewogen, zählt der neue Wert stärker, nämlich
`1 − 0,9⁵ ≈ 0,41` statt 0,1.
Die Wochenrate kommt aus einer **linearen Regression** (kleinste Quadrate) über 3 Wochen in
`slopePerWeek`.

**Datumsrechnung** (`dates.ts`): Alle Datumswerte sind Strings wie `"2026-01-05"`. Gerechnet
wird mit UTC-Tagesnummern. So kann die Sommerzeitumstellung nie einen Tag „verschlucken“, ein
klassischer Fehler bei `new Date()`-Arithmetik.

### 7.7 Entscheidungsregeln: Wann testen?

```ts
export function shouldBenchmark(sig: BlockSignals): [boolean, string] {
  if (w < MIN_WEEKS) return [false, "Block läuft noch"];
  if (w >= MAX_WEEKS) return [true, "Maximale Blocklänge (6 Wochen) erreicht"];
  if (drop >= 0.4) return [true, "Erholung sinkt – ..."];
  ...
}
```

Das ist bewusst ein **regelbasiertes** System, kein Machine Learning. Warum?
- Mit einer Person und wenigen Datenpunkten kann man kein Modell trainieren.
- Regeln sind **erklärbar**: Die App zeigt den Grund an („Fortschritt flacht ab“).
- Jede Regel ist einzeln testbar.

Die Funktion gibt immer ein Tupel `[Entscheidung, Begründung]` zurück. **Erklärbarkeit als
Datentyp einzubauen** ist ein gutes Muster.

---

## 8. Der Planer

Datei: `core/planner.ts`. Seine Aufgabe: aus dem aktuellen Zustand eine **konkrete Einheit**
machen.

### 8.1 Eingabe als ein Objekt mit Defaults

```ts
export function planContext(workoutType: string, o: Partial<PlanContext> = {}): PlanContext {
  return {
    workout_type: workoutType, week: 1, deload: false, readiness: "green",
    slot_choices: C.defaultSlotChoices(), volume_adj: {}, e1rm: {}, ...,
    ...o,                      // Überschreibungen
  };
}
```

Statt einer Funktion mit 15 Parametern bündelt ein **Kontext-Objekt** alle Eingaben. In Tests
schreibt man dann einfach `planContext("gym_a", { e1rm: { back_squat: 120 } })`.
`Partial<PlanContext>` ist ein TypeScript-Hilfstyp: „alle Felder von PlanContext, aber
optional“.

### 8.2 Ausgabe als JSON-freundliches Objekt

```ts
{
  key: "a_squat", exercise_id: "back_squat", kind: "loaded",
  rep_min: 5, rep_max: 8, target_rir: 2, rest_s: 180, calibrate: false, test: false,
  sets: [
    { type: "warmup", load: 40, reps: 8 },
    ...
    { type: "work", load: 80, reps: 6, rir: 2 },
  ],
}
```

Die UI kennt die Blockarten (`kind`: `loaded`, `bodyweight`, `hold`, `interval`, `steady`,
`cardio_test`, `mobility`) und wählt danach die passende Eingabe-Komponente. Die Logik
entscheidet, *was* trainiert wird, die UI entscheidet, *wie es aussieht*.

### 8.3 Kleine Funktionen, die man zusammensetzt

```ts
function setsFor(base: number, role: string, group: string, ctx: PlanContext): number {
  if (ctx.deload) return Math.max(1, Math.ceil(base / 2));
  const adj = READINESS_ADJUST[ctx.readiness];
  let n = base + (ctx.volume_adj[group] ?? 0);
  n += role === "main" ? adj.set_delta_main : adj.set_delta_accessory;
  return Math.max(1, n);
}
```

Jede Regel ist eine Zeile: „Deload halbiert“, „Readiness gelb: −1 Zusatzsatz“,
„Rekalibrierung: +1“. `Math.max(1, …)` ist wieder eine Leitplanke: nie 0 oder negative Sätze.

---

## 9. Die Service-Schicht

Datei: `core/services.ts`. Hier treffen Datenbank und Engine aufeinander.

### 9.1 Abhängigkeiten von außen: `Env`

```ts
export interface Env {
  now(): Date;        // Uhrzeit
  newId(): string;    // UUID
}
export class Services {
  constructor(private db: DB, private env: Env) {}
}
```

Die Services rufen nie direkt `new Date()` oder `crypto.randomUUID()` auf, sondern fragen ihr
`env`. In der App ist das die echte Uhr. In Tests ist es eine **feste Uhr**, mit der sich 16
Wochen Training in einer Sekunde durchspielen lassen (Kapitel 14). Das ist
**Dependency Injection**: Abhängigkeiten werden übergeben statt fest eingebaut. Dasselbe gilt für
das heutige Datum: Jede Service-Funktion bekommt `today` als Parameter.

### 9.2 Mesozyklus als Zustandsmaschine

Ein Block hat drei Zustände:

```
          Woche ≥ 5 & Entscheidung "testen"          alle 4 Tests oder 7 Tage
 active ─────────────────────────────────▶ benchmark ───────────────────────▶ closed
   ▲                                                                            │
   └────────────────────────── neuer Block (index + 1) ◀────────────────────────┘
```

`ensureMesocycle()` läuft bei jedem Aufruf von „Heute“ und schiebt den Zustand bei Bedarf
weiter. **Wichtig:** Die Entscheidung pro Woche wird in `decisions_json` gespeichert, damit sie
nicht bei jedem Öffnen neu (und vielleicht anders) getroffen wird. Mehrmals aufrufen ändert
also nichts am Ergebnis.

**Lazy statt Timer:** Es gibt keinen Hintergrundjob, der um Mitternacht Blöcke abschließt.
Der Zustand wird „faul“ beim nächsten Öffnen berechnet. Das ist einfacher und robuster, gerade
in einer App, die nicht ständig läuft.

### 9.3 `finishWorkout`: Wo das Lernen passiert

```ts
for (const b of pres.blocks) {
  const logged = byBlock[b.key] ?? [];
  if (b.kind === "loaded") { ... }          // Kalman-Update für e1rm:<übung>
  else if (b.kind === "bodyweight") { ... } // Kalman-Update für bwcap:<muster>
  else if (b.kind === "interval") { ... }   // HIIT-Stufe hoch/runter nach Session-RPE
  ...
}
```

Für jeden Block werden die geloggten Sätze in Beobachtungen umgewandelt und an die Engine
gegeben. Das Ergebnis (`changes`) zeigt die App direkt nach der Einheit an („Was die App
gelernt hat“). **Mach das Lernen deines Systems sichtbar**, das schafft Vertrauen.

### 9.4 Geschäftsregeln und eigene Fehlerklassen

```ts
upsertSet(wid: string, setId: string, data: Record<string, any>) {
  const w = this.db.get("SELECT status, prescription_json FROM workouts WHERE id=? AND user_id=?", [wid, UID]);
  if (!w) throw new NotFound("Einheit nicht gefunden");
  if (w.status !== "in_progress") throw new Conflict("Einheit ist bereits abgeschlossen");
  ...
  if (!allowed.has(data.exercise_id)) throw new Invalid("Übung passt nicht zum Block");
}
```

Die Services werfen **eigene Fehlerklassen** (`NotFound`, `Conflict`, `Invalid`). Der Router
übersetzt sie in Statuscodes (404, 409, 422). Die UI reagiert darauf unterschiedlich: Ein 409
beim Workout-Start heißt zum Beispiel „Laufende Einheit fortsetzen“.

### 9.5 SQL sicher bauen

```ts
this.db.get("SELECT * FROM readiness WHERE user_id=? AND date=?", [UID, d]);
```

**Niemals** Eingaben per Template-String in SQL einsetzen
(`` `... WHERE date = '${d}'` ``), das wäre **SQL-Injection**. Die `?`-Platzhalter übergeben
Werte getrennt vom SQL-Text, die Datenbank kann sie gar nicht als Befehl interpretieren. Auch
lokal gilt das: Eine manipulierte Backup-Datei oder ein Tippfehler darf die Datenbank nicht
zerstören.

---

## 10. Eine „API“ ohne Server

Datei: `core/router.ts`.

### 10.1 Warum überhaupt Pfade wie `/api/...`?

Die Views waren für einen Server geschrieben: `api("PUT", "/api/readiness/2026-01-05", body)`.
Statt alle Views umzuschreiben, beantwortet jetzt ein **Router im Browser** genau diese Aufrufe.
Das ist das **Adapter-Muster**: Die Schnittstelle bleibt gleich, nur die Implementierung
dahinter ändert sich. Würde man irgendwann wieder einen Sync-Server bauen, wäre die Grenze
schon da.

```ts
r("PUT", "/api/readiness/{day}", true, ([day], b) => s.putReadiness(this.day(day), V.parse(V.ReadinessIn, b)));
r("POST", "/api/workouts/{id}/finish", true, ([wid], b) => { ... });
```

Aus `{day}` wird eine Regex-Gruppe `([^/]+)`. Der dritte Parameter (`true`) heißt „schreibt“:
Solche Routen laufen in einer Transaktion, und danach wird gespeichert.

### 10.2 Validierung: Traue keiner Eingabe

`core/validate.ts` ist eine Mini-Bibliothek im Stil von Zod oder Pydantic: kleine Prüffunktionen,
die man zusammensteckt.

```ts
export const ReadinessIn = object({
  sleep_quality: score, energy: score, soreness: score, stress: score,
  sleep_hours: optional(num({ ge: 0, le: 16 })),
  steps: optional(int({ ge: 0, le: 100_000 })),
});
```

- `object({...})` lehnt **unbekannte Felder** ab. Ein Tippfehler wie `sleep_quallity` fällt
  sofort auf, statt still ignoriert zu werden.
- `ge`/`le` (größer-gleich/kleiner-gleich) begrenzen Werte: 5000 kg ergibt **422**.
- Jede Prüffunktion gibt den Wert zurück oder wirft einen `ValidationError` mit Pfad
  (`sleep_hours: muss ≤ 16 sein`).

Das Muster heißt **Parser-Kombinatoren**: kleine Funktionen, die zu größeren kombiniert
werden. Es ist eine sehr lehrreiche Übung, so etwas einmal selbst zu bauen. Im Alltag nimmt man
dann eine Bibliothek.

### 10.3 Ergebnisse kopieren

```ts
return [out === undefined ? null : JSON.parse(JSON.stringify(out)), rt.write];
```

Die UI bekommt immer eine **Kopie** der Daten. Würde sie ein Objekt verändern, das die Services
noch referenzieren, gäbe es schwer zu findende Fehler. Beim Server passierte das automatisch
(JSON übers Netz), lokal muss man daran denken.

---

## 11. Speichern im Browser

Dateien: `core/storage.ts`, `lib/api.ts`.

### 11.1 Welcher Speicher?

| Speicher | Größe | Geeignet für |
|---|---|---|
| `localStorage` | ~5 MB, nur Strings, synchron | kleine Einstellungen, Cache |
| **IndexedDB** | hunderte MB, Binärdaten, asynchron, Transaktionen | **die Datenbankdatei** |
| OPFS | wie Dateisystem | sehr große SQLite-DBs (wa-sqlite) |

Die Datenbank liegt als `Uint8Array` unter dem Schlüssel `"db"` in IndexedDB. `localStorage`
hält nur das laufende Workout und einen UI-Cache.

### 11.2 Speichern nach jeder Änderung

```ts
let saving: Promise<void> = Promise.resolve();

function persist(db: DB): Promise<void> {
  saving = saving.then(() => kvSet({ db: db.export() })).then(...);
  return saving;
}
```

- Nach jeder schreibenden Route wird die **komplette** Datei gespeichert. Bei wenigen MB
  dauert das Millisekunden.
- Eine IndexedDB-Transaktion ist atomar: Entweder liegt danach die neue Datei vollständig da
  oder weiterhin die alte. **Eine halb geschriebene Datei ist unmöglich.**
- `saving = saving.then(...)` reiht Speichervorgänge **hintereinander**. Zwei gleichzeitige
  Speicherungen könnten sonst in falscher Reihenfolge ankommen, und eine ältere Version würde
  die neuere überschreiben. Dieses „Promise-Ketten“-Muster ist ein einfacher Mutex in JavaScript.

### 11.3 Dauerhafter Speicher

Browser dürfen Website-Daten bei Speichermangel löschen. `navigator.storage.persist()` bittet
den Browser, das nicht zu tun. Bei installierten PWAs stimmt er meist zu. Die App zeigt den
Status unter Profil an.

### 11.4 Nur ein Tab

```ts
locks.request("myfintesspal-db", { ifAvailable: true }, (lock) => { ... });
```

Jeder Tab hätte seine eigene Kopie der Datenbank im Speicher, und der zuletzt speichernde würde
die Änderungen des anderen überschreiben (*lost update*). Die **Web Locks API** vergibt eine
Sperre an genau einen Tab. Ein zweiter Tab zeigt dann einen Hinweis statt still Daten zu
zerstören.

### 11.5 Backup, Import, Export

- **Backup** = `db.export()`, also eine normale `.sqlite`-Datei.
- **Ausliefern:** Auf dem Handy öffnet `navigator.share({ files })` den Teilen-Dialog (Drive,
  Mail, …). Am PC gibt es einen normalen Download über einen unsichtbaren `<a download>`-Link
  mit `URL.createObjectURL`.
- **Import:**
  1. Prüfen, ob es wirklich SQLite ist (die ersten 16 Bytes lauten `SQLite format 3`).
  2. Die Datei mit `openDatabase` öffnen, das prüft, migriert und validiert.
  3. Erst dann ersetzen. Die alte Datenbank bleibt als `db.beforeImport` erhalten.
- **CSV-Export:** Alle Tabellen werden zu CSV und in eine ZIP-Datei gepackt. Der ZIP-Schreiber
  (`exporter.ts`) hat ~50 Zeilen. ZIP ohne Kompression ist ein überraschend einfaches Format:
  Datei-Header, Daten, am Ende ein Inhaltsverzeichnis. Die Prüfsumme ist CRC-32, deren
  Standard-Testwert (`"123456789"` → `0xCBF43926`) ein Unit-Test prüft.
- **Backup-Erinnerung:** Wenn das letzte Backup älter als 7 Tage ist und Trainingsdaten
  existieren, zeigt „Heute“ einen Hinweis.

> **Lektion:** Bei Local-first ist **Backup ein Feature, kein Nachgedanke.** Ohne Server gibt
> es keine zweite Kopie, außer der, die die App aktiv anbietet.

---

## 12. Sicherheit

Mehr Details stehen in `docs/SECURITY.md`. Hier geht es um die Denkweise.

### 12.1 Bedrohungsmodell zuerst

Sicherheit beginnt mit der Frage: *Wovor genau schütze ich was?* Durch den Wegfall des Servers
verschwinden ganze Angriffsklassen: Login-Brute-Force, Session-Diebstahl, CSRF, Datenlecks auf
dem Server und offene Ports. Was bleibt:

1. **Datenverlust** ist jetzt das größte Risiko → Backups, dauerhafter Speicher (Kap. 11).
2. **Eingeschleuster Code** (XSS, kompromittierte Abhängigkeit) könnte die Daten im Browser
   lesen und verschicken → CSP und wenige Abhängigkeiten.
3. **Manipulierte Backup-Dateien** → Validierung beim Import.

### 12.2 Content Security Policy

```
default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; connect-src 'self'; ...
```

Die CSP sagt dem Browser:
- Lade Skripte **nur** von der eigenen Adresse und keine Inline-Skripte.
- `connect-src 'self'`: Netzwerkverbindungen sind **nur zur eigenen Adresse** erlaubt. Selbst
  eingeschleuster Code *kann* die Daten nicht an einen fremden Server schicken.
- `'wasm-unsafe-eval'` erlaubt das Kompilieren von WebAssembly (SQLite), aber kein
  JavaScript-`eval()`.

GitHub Pages erlaubt keine eigenen HTTP-Header. Deshalb kommt die CSP als `<meta>`-Tag in die
Seite. Das erledigt ein kleines Vite-Plugin in `vite.config.ts`, und zwar **nur beim Build**:
Der Entwicklungsserver fügt Styles inline ein und würde sonst blockiert.

### 12.3 Supply Chain

Jede npm-Abhängigkeit ist fremder Code, der mit vollen Rechten in deiner App läuft. Deshalb gilt:
- Nur zwei Laufzeit-Abhängigkeiten: `preact` und `sql.js`.
- `package-lock.json` pinnt exakte Versionen, `npm ci` installiert genau diese.
- `npm audit` in der CI meldet bekannte Schwachstellen.

### 12.4 Was die Server-Version zusätzlich brauchte

Zum Vergleich und weil du es für jede App mit Server brauchst: Der Branch `server-version`
enthält Argon2id-Passwort-Hashing, Session-Cookies mit `HttpOnly`/`Secure`/`SameSite`/
`__Host-`-Präfix, CSRF-Header, Login-Sperren mit exponentiellem Backoff, Audit-Log, gehärtete
Docker-Container und einen Tunnel statt Portfreigabe. Seine `docs/SECURITY.md` und
`backend/app/security.py` sind gute Lernmaterialien.

---

## 13. Tests

Befehl: `npm test` (Vitest). Aktuell sind es 74 Tests in drei Dateien.

### 13.1 Warum Tests?

- Sie beweisen, dass der Code tut, was er soll, und zwar **jedes Mal** automatisch.
- Sie erlauben mutige Änderungen: Ein kompletter Umbau wie dieser wäre ohne Tests leichtsinnig.
- Sie dokumentieren Verhalten: `"weight loss makes bodyweight work easier"` erklärt eine
  Eigenschaft des Modells besser als jeder Kommentar.

### 13.2 Unit-Tests für reine Funktionen (`engine.test.ts`)

```ts
it("kalman weights reliable observations more", () => {
  const prior = { mean: 100, var: 16 };
  const precise = S.update(prior, 110, S.measurementRelSd(3, 0, { test: true }));
  const noisy = S.update(prior, 110, S.measurementRelSd(14, 4));
  expect(precise.mean).toBeGreaterThan(noisy.mean);
  expect(noisy.mean).toBeGreaterThan(100);
});
```

Dieser Test prüft keine exakte Zahl, sondern eine **Eigenschaft**: „Genauere Messungen bewegen
die Schätzung stärker.“ Solche Tests überleben Parameter-Tuning und fangen echte Logikfehler.

Gleitkommazahlen vergleicht man mit `toBeCloseTo`, nie mit `===`, denn `0.1 + 0.2 !== 0.3`.

**Parametrisierte Tests** decken viele Fälle kompakt ab:

```ts
it.each(Object.keys(C.WORKOUT_TYPES))("type %s builds", (t) => { ... });
```

### 13.3 Integrationstests (`api.test.ts`)

Diese Tests gehen durch den Router, also denselben Weg wie die UI, mit einer frischen
In-Memory-Datenbank pro Test (`beforeEach`):

```ts
it("set PUTs are idempotent and bound to their workout", () => {
  call("PUT", `/api/workouts/${w.id}/sets/${sid}`, set);
  call("PUT", `/api/workouts/${w.id}/sets/${sid}`, { ...set, reps: 9 });
  expect(call("GET", `/api/workouts/${w.id}`).sets).toHaveLength(1);
  ...
});
```

Getestet werden auch die **Fehlerwege**: ungültige Eingaben (422), Konflikte (409), Rollback
bei Fehlern, beschädigte Dateien, Dateien aus einer neueren Version und der Import alter
Server-Exporte. Fehlerwege sind dort, wo Bugs sich verstecken, weil man sie im normalen
Gebrauch selten sieht.

### 13.4 Golden-Master-Test (`scenario.test.ts`)

Das Herzstück der Portierung bekommt ein eigenes Kapitel (14).

### 13.5 End-to-End-Test im echten Browser (`e2e/smoke.mjs`)

Unit-Tests haben in der Geschichte dieses Projekts mehrere echte Bugs **nicht** gefunden
(Kapitel 20). Ein Test mit **Playwright** steuert einen echten Chrome in Handygröße und klickt
wie ein Mensch:

```js
await p.getByLabel("kg", { exact: true }).first().fill("80");
await p.getByRole("button", { name: "Satz erledigt" }).first().click();
const next = await kg.nth(1).inputValue();
if (next !== "85") throw new Error("autoreg expected 85, got " + next);
```

Er prüft unter anderem:
- Onboarding und Autoregulation,
- Daten nach dem Neuladen,
- **Offline-Betrieb** (`context.setOffline(true)`),
- die Tab-Sperre,
- Backup, Löschen und Wiederherstellen,
- dass **keine Konsolen- oder CSP-Fehler** auftreten.

`getByRole` und `getByLabel` suchen Elemente so, wie ein Screenreader sie sieht. Findet der
Test ein Element nicht, hat oft auch ein blinder Nutzer ein Problem. E2E-Tests verbessern so
nebenbei die Barrierefreiheit.

**Testpyramide:** viele schnelle Unit-Tests, einige Integrationstests, wenige langsame E2E-Tests.

---

## 14. Portieren mit Golden-Master

Das ist vielleicht die wertvollste Technik in diesem Projekt.

### 14.1 Das Problem

~2000 Zeilen Python (Algorithmen + Services) sollten nach TypeScript. Diese Logik entscheidet
über Gewichte, Blocklängen und Volumen. Ein kleiner Unterschied, etwa beim Runden, würde
niemandem auffallen, würde aber monatelang falsche Vorgaben erzeugen. Wie beweist man, dass die
neue Version **exakt** dasselbe tut?

### 14.2 Die Lösung: Verhalten aufzeichnen und abspielen

**Golden Master** (auch *Characterization Test* oder *Snapshot Test*) heißt: Man lässt die
alte, vertrauenswürdige Version laufen, zeichnet alle Ein- und Ausgaben auf, spielt dieselben
Eingaben gegen die neue Version ab und vergleicht die Ausgaben.

1. **Aufzeichnen** (`tools/make_reference_scenario.py`, lief gegen den Python-Code):
   - Ein **virtueller Sportler** mit „wahrer“ Maximalkraft, die langsam steigt, und
     sinkendem Körpergewicht trainiert 16 Wochen.
   - Er macht täglich einen Check-in, wiegt sich (meistens), fragt „Heute“ ab, startet die
     vorgeschlagene Einheit und loggt Sätze passend zu seiner wahren Kraft (mit Zufall).
   - Er schließt Einheiten ab, bricht manchmal ab, korrigiert Sätze und ändert das Profil.
   - Es gibt auch absichtlich **falsche** Aufrufe, deren Fehler ebenfalls übereinstimmen müssen.
   - **Feste Uhr und feste IDs:** `utcnow` und `uuid4` werden ersetzt, damit alles
     reproduzierbar ist.
   - Ergebnis: 1244 Aufrufe mit exakten Ein- und Ausgaben in `fixtures/scenario.json`.
     Darin stecken 3 komplette Trainingsblöcke mit Testwochen und Volumen-Rekalibrierung.

2. **Abspielen** (`scenario.test.ts`): Jeder Aufruf geht durch den TypeScript-Router, mit
   derselben festen Uhr. Jede Ausgabe muss bis auf winzige Gleitkomma-Toleranz gleich sein.
   Bei einem Unterschied meldet der Test den genauen Pfad:

   ```
   op #243 progress 2026-02-01: $.strength.e1rm:back_squat.points.2.value: 101.4 !== 101.3
   ```

3. **Abdeckung prüfen:** Kommen alle Einheitentypen vor? Alle Benchmarks? Blockabschlüsse?
   Fehlerfälle? Ein Golden Master ist nur so gut wie das Szenario, das ihn erzeugt.

### 14.3 Was der Test gefunden hat

Beim ersten Durchlauf stimmten 120 Aufrufe, dann kam ein Unterschied. Die Ursache war ein Fehler
im *Generator*, nicht im Port: Er hatte das Backend direkt aufgerufen, an der Validierung
vorbei, und dabei einen unmöglichen RIR-Wert von 11 erzeugt. Die TypeScript-Version lehnte ihn
korrekt ab. **Lektion:** Testdaten müssen denselben Regeln folgen wie echte Daten.

Beim zweiten Durchlauf stimmten 242 Aufrufe, dann kam `101.4 !== 101.3`, ein echter
Rundungsfehler im Port. Die ganze Geschichte steht in Kapitel 20, Bug #7. Danach stimmten alle
1244.

### 14.4 Python-Semantik nachbauen

Damit TypeScript exakt wie Python rechnet, braucht es ein paar Hilfsfunktionen (`num.ts`):

| Python | Problem in JavaScript | Lösung |
|---|---|---|
| `round(x, n)` | rundet „half to even“ (`round(2.5) == 2`), `Math.round` rundet „half up“ | `pyRound` |
| `statistics.fmean` | exakte Summe, `+` summiert Rundungsfehler auf | kompensierte Summe (`fsum`) |
| `a // b` | Ganzzahldivision rundet nach unten, auch bei negativen Zahlen | `Math.floor(a / b)` |
| `int(x)` | schneidet ab | `Math.trunc(x)` |
| `sorted([(date, w), …])` | Tupel-Vergleich | eigener Vergleich |
| `max(xs, key=…)` | erstes Maximum | Schleife mit `>` (nicht `>=`) |
| `f"{x:+.1f}"` | Vorzeichen, auch bei `-0.0` | `signed1` |

Zusätzlich vergleicht ein Test `pyRound` mit **4000 Fällen**, die echtes Python berechnet hat.

> **Lektion:** „Gleiche Formel“ heißt nicht „gleiches Ergebnis“. Runden, Ganzzahldivision,
> Sortierung, Datum und Zeitzonen unterscheiden sich zwischen Sprachen. Ohne Golden Master
> hätte niemand den Rundungsfehler je bemerkt.

**Und wenn die App später wächst?** Als das Programm „Rekomposition“ dazukam, bekam das Profil
zwei neue Felder (`program`, `program_start`). Der Referenztest erlaubt genau diese Felder
zusätzlich (`ADDED_KEYS` in `scenario.test.ts`). Alles, was die Referenz enthält, muss aber weiter
exakt stimmen. So beweist derselbe Test, dass das Standardprogramm durch die Erweiterung
unverändert geblieben ist.

### 14.5 Wann du diese Technik brauchst

- beim Umschreiben in eine andere Sprache,
- beim Refactoring von Code ohne Tests („Legacy Code“). Erst den Golden Master aufnehmen,
  dann umbauen.
- bei Optimierungen („schneller, aber gleiches Ergebnis“).

---

## 15. Frontend-Grundlagen

### 15.1 Komponenten

Eine Preact- oder React-Komponente ist eine Funktion, die beschreibt, **wie die UI für einen
bestimmten Zustand aussieht**:

```tsx
export function Seg<T extends string | number>({ value, options, onChange, label }: {...}) {
  return (
    <div class="seg" role="group" aria-label={label}>
      {options.map((o) => (
        <button type="button" aria-pressed={value === o.v} onClick={() => onChange(o.v)}>{o.l}</button>
      ))}
    </div>
  );
}
```

- **JSX** ist HTML-artige Syntax in JavaScript. Beim Build wird sie zu Funktionsaufrufen.
- **Props** sind die Eingaben der Komponente.
- **Generics** (`<T extends string | number>`): Die Komponente funktioniert für Strings *und*
  Zahlen typsicher.
- **Daten fließen nach unten (Props), Ereignisse nach oben (Callbacks wie `onChange`).**
  Das ist das wichtigste Muster in React und Preact.
- `aria-pressed`, `role` und `aria-label` sorgen für Barrierefreiheit. Gleichzeitig stylt das
  CSS `[aria-pressed="true"]`. So gibt es eine Quelle der Wahrheit für Optik und Semantik.

### 15.2 Zustand mit Hooks

```tsx
const [t, setT] = useState<Today | null>(cacheGet("today"));
useEffect(() => { void load(); }, []);
```

- `useState` hält einen Wert. Eine Änderung über `setT` löst ein Neu-Rendern aus.
- `useEffect(fn, [])` führt Code **nach** dem Rendern aus. `[]` heißt: nur einmal.
- **Stale-while-revalidate:** Der Startwert kommt aus dem Cache und wird sofort angezeigt,
  dann wird frisch geladen.

Eigene Hooks kapseln wiederverwendbare Logik, inklusive Aufräumen:

```tsx
function useTick(active: boolean, ms = 250) {
  const [, set] = useState(0);
  useEffect(() => {
    if (!active) return;
    const id = setInterval(() => set((x) => x + 1), ms);
    return () => clearInterval(id);        // Cleanup!
  }, [active, ms]);
}
```

**Timer-Detail:** Der Pausentimer speichert den **Endzeitpunkt**
(`restUntil = Date.now() + rest * 1000`), nicht „noch 90 Sekunden“. Intervalle in Browsern sind
unzuverlässig, gerade wenn das Handy die App pausiert.

### 15.3 Start der App

```tsx
useEffect(() => {
  ready()                                    // sql.js laden, DB öffnen, migrieren
    .then(() => api("GET", "/api/profile"))
    .then((p) => setOnboarded(p.onboarded))
    .catch((e) => setBootErr(e));            // z. B. zweiter Tab, privater Modus
}, []);
```

Dann folgt ein einfacher „Wasserfall“ von Bedingungen:
1. Fehler → Fehlerseite.
2. Noch nicht eingerichtet → Onboarding.
3. Sonst → die App.

`ready()` merkt sich sein Promise (`booting ??= boot()`). Egal wie oft es aufgerufen wird, die
Datenbank wird nur einmal geöffnet. Das ist ein simples Singleton-Muster.

### 15.4 Routing ohne Bibliothek

Bei fünf Seiten reicht Hash-Routing (`#/plan`), und der Zurück-Button funktioniert automatisch.
Hash-Routing hat einen weiteren Vorteil: Es funktioniert in jedem Unterordner
(`/MyFitnessPal/#/plan`), ohne Server-Konfiguration.

### 15.5 TypeScript-Typen als Vertrag

`lib/types.ts` beschreibt die Form der Daten. Ändert man ein Feld, zeigt der Compiler **jede**
Stelle, die angepasst werden muss. Der Planer (`planner.ts`) nutzt dieselben Typen (`Block`,
`Prescription`) wie die UI. Logik und Oberfläche können so nicht auseinanderlaufen.

---

## 16. Der Workout-Screen

Datei: `views/Workout.tsx`, die komplexeste Komponente.

### 16.1 Unveränderliche Updates

```tsx
const update = (fn: (x: ActiveWorkout) => void) => {
  const next: ActiveWorkout = structuredClone(a);   // tiefe Kopie
  fn(next);                                         // Kopie verändern
  saveActive(next);                                 // in localStorage sichern
  setA(next);                                       // neu rendern
};
```

Preact erkennt Änderungen am **Wechsel des Objekts**. Würde man `a` direkt verändern, wäre es
dasselbe Objekt, und es gäbe kein Neu-Rendern. `update` ist außerdem der **eine** Ort, an dem
gespeichert wird. Man kann `saveActive` also nicht vergessen.

### 16.2 Abgeleiteter Zustand

```tsx
const blockDone = (b: Block) => b.sets.every((s, i) => s.type === "warmup" || a.logged[k(b.key, i)]);
```

„Ist der Block fertig?“ wird **berechnet**, nicht gespeichert. Faustregel: Speichere so wenig
wie möglich. Alles, was sich ableiten lässt, berechnest du, sonst laufen zwei Wahrheiten
auseinander.

### 16.3 Werte-Priorität mit `??`

```tsx
load: logged?.load_kg ?? draft?.load ?? s.load ?? (b.kind === "loaded" ? prevLoad : null),
```

Der Reihe nach gewinnt: zuerst das Geloggte, dann der Entwurf (inklusive
Autoregulations-Vorschlag), dann die Vorgabe, dann das Gewicht des vorigen Satzes. Eine Zeile
drückt eine ganze Prioritätenliste aus.

### 16.4 Browser-APIs für gute UX

- `navigator.vibrate([120, 80, 120])` vibriert am Pausenende.
- `AudioContext` + Oszillator erzeugt einen Piepton ohne Audiodatei.
- `navigator.wakeLock.request("screen")` hält den Bildschirm beim Training an.

Alle Aufrufe stehen in `try/catch`, weil nicht jeder Browser sie kann. Das nennt man
**Progressive Enhancement**: Die App funktioniert ohne diese Funktionen, ist mit ihnen aber
besser.

---

## 17. Design-System & Diagramme

### 17.1 CSS Custom Properties

```css
:root {
  --bg: #0b0910;
  --surface: #15111c;
  --purple: #8b5cf6;
  --red-deep: #9f1239;
  --grad: linear-gradient(135deg, #6d28d9 0%, #9f1239 100%);
  --tap: 48px;
}
```

Alle Farben und Maße stehen als **Variablen** an einer Stelle. Das ist der Kern jedes
Design-Systems. Bewusste Entscheidungen:
- **Mindestens 48 px** für alles Antippbare (verschwitzte Finger im Gym).
- **Dunkle Flächen in Stufen** statt Schatten.
- `env(safe-area-inset-bottom)` für die iPhone-Gestenleiste.
- `font-variant-numeric: tabular-nums`, damit Timer nicht „zittern“.
- `@media (prefers-reduced-motion)` respektiert die Systemeinstellung.

### 17.2 Ein Liniendiagramm selbst bauen

`components/ui.tsx` → `LineChart`. Ein Diagramm ist im Kern **Koordinatentransformation**:

```tsx
const x = (d: string) => PL + ((+new Date(d) - t0) / (t1 - t0)) * (W - PL - PR);
const y = (v: number) => PT + (1 - (v - y0) / (y1 - y0)) * (height - PT - PB);
```

- `(v - y0) / (y1 - y0)` normiert einen Wert auf 0…1.
- `1 - …` dreht die Achse um, denn in SVG wächst y nach **unten**.
- Die Linie ist ein SVG-Pfad: `M x1,y1 L x2,y2 …`. Das Unsicherheitsband ist ein
  geschlossener Pfad: oben hin, unten zurück, `Z`.
- **„Schöne“ Achsenwerte** (`niceTicks`): Die App wählt den kleinsten Schritt aus
  1/2/2,5/5/10 × Größenordnung, sodass man 80/90/100 statt 83,7/91,2 bekommt.
- **Farben** sind auf Farbenblindheit und Kontrast geprüft. Zusätzlich unterscheiden sich die
  Serien in der Form (Punkte vs. Linie), damit Farbe nicht das einzige Merkmal ist.

---

## 18. PWA: Manifest & Service Worker

### 18.1 Was macht eine Web-App zur „App“?

1. **HTTPS** (oder `localhost`).
2. **Web-App-Manifest** (`public/manifest.webmanifest`): Name, Icons, Farben,
   `"display": "standalone"`.
3. **Service Worker** (`public/sw.js`): ein Skript zwischen App und Netzwerk.

### 18.2 Relative Pfade

Auf GitHub Pages liegt die App unter `/MyFitnessPal/`, nicht unter `/`. Deshalb ist **alles
relativ**:
- `base: "./"` in `vite.config.ts`,
- `"start_url": "./"` im Manifest,
- `register("./sw.js")`,
- im Service Worker: `const BASE = new URL("./", self.location).pathname`.

So läuft dieselbe Build-Ausgabe unter jeder Adresse.

### 18.3 Caching-Strategien

| Ressource | Strategie | Warum |
|---|---|---|
| Alle App-Dateien (`index.html`, JS, CSS, **WASM**, Icons) | **beim Installieren komplett vorab gespeichert** (*precache*) | offline sofort nach dem ersten Besuch |
| Start (Navigation) | **cache-first** | startet sofort, auch bei hängendem Netz |
| Updates | Browser prüft `sw.js` im Hintergrund | neue Version komplett gespeichert, gilt ab dem nächsten Start |
| Trainingsdaten | gar nicht im SW | liegen in IndexedDB |

Die Dateiliste und eine Versionsnummer (Hash über alle Dateiinhalte) schreibt ein kleines
Vite-Plugin beim Build in `dist/sw.js` (`precache()` in `vite.config.ts`). Jeder neue Build
ändert damit `sw.js`, der Browser installiert die neue Version und löscht danach den alten Cache.
Weil `index.html` und die Assets aus *demselben* Cache kommen, passen sie immer zusammen.

Warum nicht *network-first* für die Startseite? Das war die erste Version, und Bug #8 zeigt,
warum das im Gym schiefgeht.

### 18.4 Secure Context

`crypto.randomUUID`, Service Worker, Wake Lock und `storage.persist` gibt es nur über HTTPS
oder `localhost`. Deshalb funktioniert die App im WLAN unter `http://192.168…` nicht vollständig.

---

## 19. Veröffentlichen

### 19.1 Statisches Hosting

`npm run build` erzeugt in `frontend/dist/` alles, was nötig ist: `index.html`, gehashte
JS-, CSS- und WASM-Dateien, Icons, Manifest und Service Worker. Diese Dateien kann *jeder*
Webspace ausliefern. Es gibt keine Datenbank, keine Laufzeitumgebung und keine Konfiguration.

### 19.2 GitHub Actions

`.github/workflows/deploy.yml`: Bei jedem Push auf `main` führt die Pipeline nacheinander aus:

1. `npm ci`: exakt die gesperrten Versionen installieren.
2. `npm test`: Wenn ein Test fehlschlägt, wird **nichts** veröffentlicht.
3. `npm run build`.
4. `upload-pages-artifact` und `deploy-pages`.

Das ist **Continuous Deployment**: Jede grüne Änderung ist Minuten später auf dem Handy.

Zwei Details:
- `permissions:` gibt jedem Job nur die Rechte, die er braucht (`pages: write` nur fürs
  Deployment). Das ist **Least Privilege**, auch in der CI.
- `if: ${{ !github.event.repository.private || vars.DEPLOY_PAGES == 'true' }}` sorgt dafür,
  dass der Workflow bei einem privaten Repo ohne Pages-Plan nicht bei jedem Push rot wird.

Daneben läuft `.github/workflows/ci.yml` bei jedem Push und Pull Request (Tests, Build,
`npm audit`).

---

## 20. Debugging-Geschichten

Die wertvollsten Lektionen kommen aus Fehlern. Hier sind die echten Bugs aus der Entstehung,
jeweils mit der Methode, wie sie gefunden wurden. Bug #1, #2 und #4 stammen aus der
Server-Version, die Lektionen gelten aber allgemein.

### Bug #1: SQLite und Threads (Server-Version)

**Symptom:** Alle Tests waren grün. Im echten Browser kam nach „Einheit abschließen“ trotzdem
„Offline gespeichert“, obwohl der Server lief.
**Ursache:** FastAPI führt Funktionen in einem Threadpool aus. Die Datenbankverbindung wurde in
einem Thread geöffnet und in einem anderen benutzt, und Pythons `sqlite3` verbietet das.
**Lektion:** Die Tests liefen zufällig im selben Thread und haben den Fehler verdeckt.
**Teste auch unter realen Bedingungen.**

### Bug #2: Die Warteschlange, die sich selbst blockiert (Server-Version)

```ts
flushing = (async () => {
  try { if (!items.length) return; ... }
  finally { flushing = null; }
})();
```

Eine `async`-Funktion läuft **synchron** bis zum ersten `await`. War die Warteschlange leer,
lief alles inklusive `finally { flushing = null }` durch, **bevor** die äußere Zuweisung
passierte. Danach stand in `flushing` für immer ein erledigtes Promise.
**Fix:** `flushing = drain().finally(() => { flushing = null; })`.
`.finally()`-Callbacks laufen immer asynchron.
**Lektion:** Wenn ein Zustand „hängt“, frage: *In welcher Reihenfolge passieren die
Zuweisungen wirklich?* Dasselbe Muster (Promise-Kette) steckt heute in `persist()`.

### Bug #3: Runden ist nicht gleich Runden

Python rundet `round(2.5)` auf **2**, JavaScript `Math.round(2.5)` auf **3**. Handy und Server
hätten bei exakt halben Hantelschritten unterschiedliche Gewichte vorgeschlagen. Fix: eine
eigene `round_half_up`-Funktion in Python und ein gemeinsamer Testdatensatz
(`fixtures/autoreg_cases.json`).

### Bug #4: Fehlgeschlagene Logins zählten nicht (Server-Version)

Bei falschem Passwort wurde in der Transaktion der Fehlversuchs-Zähler erhöht und dann eine
Exception geworfen. Die Exception löste das `ROLLBACK` aus, und der Zähler wurde **nie
gespeichert**. **Lektion:** Frage bei Transaktionen immer: *Was soll bei einem Fehler
gespeichert bleiben?*

### Bug #5: Abgeschnittene Zahlen im Stepper

„80“ wurde als „8(“ angezeigt. Ein `<input>` hat eine Mindestbreite, und eine `1fr`-Spalte im
CSS-Grid darf nicht kleiner als ihr Inhalt werden.
**Fix:** `minmax(0, 1fr)` und `min-width: 0`.
**Lektion:** Schau dir die UI auf echter Handygröße an.

### Bug #6: `res.clone()` im Service Worker

Eine Antwort wurde erst zurückgegeben und *danach* asynchron für den Cache geklont. Ein
Response-Body kann aber nur einmal gelesen werden. **Fix:** synchron klonen, vor dem `return`.

### Bug #7: Die Zahl, die nicht ist, was sie scheint

**Symptom (vom Golden-Master-Test):** `101.4 !== 101.3` bei einem geschätzten e1RM.

**Erste Version von `pyRound`:**

```ts
const y = x * 10 ** nd;
if (Math.abs(y - Math.trunc(y)) === 0.5) { /* Gleichstand → zur geraden Zahl */ }
```

**Ursache:** Der gespeicherte Wert war `101.35`. Computer speichern Zahlen binär, und 101,35 ist
binär nicht exakt darstellbar. Tatsächlich gespeichert ist `101.349999999999994315658…`.
Python rundet diesen *exakten* Wert korrekt auf **101.3**. Die Multiplikation `101.35 * 10`
rundet ihr Ergebnis aber selbst noch einmal und ergibt **exakt `1013.5`**. Der Code sah einen
Gleichstand, wo keiner war, und rundete auf 101.4.

**Fix:** Den Gleichstand an der **exakten Dezimaldarstellung** erkennen.
`(101.35).toFixed(62)` liefert die echten Ziffern `101.3499999…`, und da steht keine 5 mit
lauter Nullen dahinter. Abgesichert ist das jetzt mit 4000 Testfällen aus echtem Python.

**Lektion:** Gleitkommazahlen sind keine Dezimalzahlen. Jede Rechenoperation rundet. Wer zwei
Systeme exakt gleich rechnen lassen will, braucht Tests mit echten Referenzwerten. Nachdenken
allein reicht nicht.

### Bug #8: Offline, aber nur beim zweiten Mal – und 30 Sekunden im Funkloch

**Symptom:** Der Offline-Test war grün. Trotzdem gab es im Gym zwei Probleme:
1. Direkt nach dem ersten Öffnen startete die App ohne Netz nicht.
2. Bei schlechtem Empfang („lie-fi“: Netz da, aber nichts kommt an) dauerte der Start 30 s.

**Ursachen:**
1. Der Service Worker speicherte JS, CSS und WASM erst, wenn er sie *beim Laden sah*. Beim allerersten
   Besuch kontrolliert er die Seite aber noch nicht, also landete nichts im Speicher. Der Test hatte
   vor dem Offline-Schalten zufällig einmal neu geladen und den Fehler so verdeckt.
2. *Network-first* wartet auf das Netz. Ein Netz, das gar nicht antwortet, ist schlimmer als keins:
   Der Browser wartet bis zum Timeout, bevor er auf den Speicher zurückgreift.

Beim Beheben kam ein dritter Fehler dazu: Der Testserver kennzeichnet Antworten mit `Vary: Origin`.
Skripte (`type="module"`) werden mit einem `Origin`-Header geladen, die Vorab-Speicherung ohne.
Der Cache fand die gespeicherten Dateien deshalb nicht. `ignoreVary: true` behebt das.

**Fix:** alles beim Installieren speichern, Start aus dem Speicher (Kapitel 18.3), und ein Test
`e2e/offline.mjs`, der genau diese Gym-Fälle prüft: offline nach dem ersten Besuch, hängendes
Netz (jede Anfrage 30 s verzögert, Start jetzt 0,06 s) und ein ganzer Trainingstag ohne Netz.

**Lektion:** Teste den Fall, den der Nutzer wirklich erlebt, nicht den bequemen. „Offline“ heißt
im echten Leben oft „schlechtes Netz“.

### Allgemeine Debugging-Methode

1. **Reproduzieren:** den Fehler zuverlässig auslösen können.
2. **Beobachten statt raten:** Logs, Netzwerk-Tab, Zustand ausgeben, Screenshot.
3. **Hypothese bilden und gezielt prüfen:** eine Sache auf einmal ändern.
4. **Fix + Test**, der den Fehler beim nächsten Mal fängt.
5. **Ursache verstehen**, nicht nur das Symptom beseitigen.

---

## 21. Übungen

Steigende Schwierigkeit. Führe nach jeder Übung `npm test` aus.

### Übung 1: Neue Gym-Übung hinzufügen (leicht)
Füge „Front Squat“ als Option für den Slot `a_squat` hinzu.
*Hinweis:* `catalog.ts` → `GYM` erweitern und in `GYM_SESSIONS.gym_a` bei `a_squat` in
`options` eintragen. Mehr ist nicht nötig. Warum? (Die UI liest den Katalog über
`/api/catalog`.)

### Übung 2: Neues Readiness-Feld (mittel)
Erfasse „Motivation“ (1–5) im Check-in.
1. Neue Migration `003_readiness_motivation.sql`:
   `ALTER TABLE readiness ADD COLUMN motivation INTEGER;` und in `db.ts` bei `MIGRATIONS`
   eintragen.
2. `validate.ts` → `ReadinessIn` erweitern (`optional(int({ ge: 1, le: 5 }))`).
3. `services.ts` → `putReadiness`: Spalte im INSERT/UPDATE ergänzen.
4. `Today.tsx` → `ReadinessForm` um eine Zeile erweitern.
5. Einen Test in `api.test.ts` schreiben, außerdem einen Test, dass ein altes Backup
   (Version 3) migriert wird.

### Übung 3: Wochenziel für Schritte (mittel)
Zeige im Heute-Screen den 7-Tage-Durchschnitt der Schritte und ein Ziel (z. B. 8000).

### Übung 4: Neues Diagramm (mittel)
Zeige im Fortschritt die Taille über die Zeit: `progress()` erweitern, `types.ts` anpassen,
`<LineChart>` wiederverwenden.

### Übung 5: Automatisches Backup in einen Ordner (mittel)
Mit der **File System Access API** (`showDirectoryPicker`, in Chrome am PC) kann eine Web-App
nach Erlaubnis in einen Ordner schreiben. Baue „Backup automatisch in Ordner X speichern“.
Prüfe, welche Browser das können, und nutze Progressive Enhancement.

### Übung 6: Persönlichen RIR-Bias lernen (schwer, sehr lehrreich)
Menschen unterschätzen ihre Reserve im Mittel um ~1 Wiederholung. Lerne diesen Bias pro Person:
1. Bei Testsätzen kennt man die echte Wiederholungszahl bis zum Versagen. Vergleiche sie mit
   der Vorhersage `rtfFor(e1rmVorher, last)`.
2. Speichere den gleitenden Mittelwert der Abweichung in `model_state` (Key `rir_bias`).
3. Addiere ihn bei normalen Sätzen zum RIR.
4. Schreibe Tests mit simulierten Daten, in denen der Bias bekannt ist: Findet dein Code ihn?

### Übung 7: Simulation des ganzen Systems (schwer)
`tools/make_reference_scenario.py` enthält schon einen virtuellen Sportler. Baue ihn in
TypeScript nach und lass ihn 6 Monate trainieren. Vergleiche dann die geschätzte mit der
wahren Kraft: Wie schnell konvergiert der Kalman-Filter? Was passiert nach 2 Wochen Pause?
*Das ist die Königsdisziplin, um Algorithmen zu validieren, bevor echte Daten da sind.*

### Übung 8: Sync zwischen Geräten (sehr schwer)
Wie würdest du Handy und PC synchronisieren, ohne die Local-first-Idee aufzugeben? Stichworte
zum Recherchieren: CRDTs, „last writer wins“, Event-Log, Automerge. Die UUIDs und die
Idempotenz der Sätze sind dafür schon eine gute Grundlage.

---

## 22. Glossar

| Begriff | Bedeutung |
|---|---|
| **1RM / e1RM** | Maximalgewicht für eine Wiederholung / geschätztes 1RM |
| **RIR** | Reps in Reserve: Wiederholungen, die man noch geschafft hätte |
| **RTF** | Reps to Failure: Wiederholungen + RIR |
| **sRPE** | Session-RPE: Anstrengung der ganzen Einheit, 1–10 |
| **Mesozyklus / Block** | Trainingsabschnitt von 4–6 Wochen |
| **Deload** | Entlastungswoche mit reduziertem Volumen |
| **Local-first** | Daten leben primär auf dem Gerät, die App funktioniert ohne Server |
| **WebAssembly (WASM)** | Binärformat, mit dem z. B. C-Code (SQLite) im Browser läuft |
| **IndexedDB** | Datenbank-Speicher des Browsers für größere und binäre Daten |
| **Web Locks API** | Sperren, die über Tabs hinweg gelten |
| **Idempotent** | Mehrfaches Ausführen hat denselben Effekt wie einmaliges |
| **Migration** | Versionierte Änderung des Datenbankschemas |
| **Transaktion** | Mehrere Änderungen als „alles oder nichts“ |
| **Golden Master** | Test, der das Verhalten einer Referenzversion aufzeichnet und vergleicht |
| **Dependency Injection** | Abhängigkeiten (Uhr, IDs, DB) werden übergeben statt fest eingebaut |
| **Adapter-Muster** | Gleiche Schnittstelle, andere Implementierung dahinter |
| **CSP** | Content Security Policy: Browser-Regeln, woher Inhalte kommen dürfen |
| **XSS** | Eingeschleustes Skript |
| **Supply Chain** | Risiko durch fremden Code in Abhängigkeiten |
| **PWA** | Progressive Web App: Website, die sich wie eine App installieren lässt |
| **Service Worker** | Skript zwischen App und Netzwerk (Caching, offline) |
| **Hook** | Funktion in React/Preact für Zustand und Effekte (`useState`, `useEffect`) |
| **Kalman-Filter** | Kombiniert verrauschte Messungen mit Unsicherheit optimal |
| **EWMA** | Exponentiell gewichteter gleitender Mittelwert |
| **z-Wert** | Abstand vom Mittelwert in Standardabweichungen |
| **Hysterese** | Unterschiedliche Schwellen für Hin- und Rückweg, verhindert Flattern |
| **Banker's Rounding** | Bei .5 zur geraden Zahl runden (Python `round`) |
| **CI/CD** | Automatisches Testen / Veröffentlichen bei jedem Push |
| **Least Privilege** | Jede Komponente bekommt nur die minimal nötigen Rechte |

---

## 23. Weiterlernen

**Frontend & Web-Plattform**
- react.dev/learn: die offizielle React-Doku (gilt auch für Preact), besonders „Thinking in React“.
- TypeScript Handbook (typescriptlang.org/docs).
- web.dev/learn/pwa: PWAs von Google, sehr praxisnah.
- MDN zu IndexedDB, Service Worker, Web Locks und Storage API (developer.mozilla.org).
- „Every Layout“ (every-layout.dev): modernes CSS-Layout verstehen.

**Local-first**
- „Local-first software“ (Kleppmann et al., inkandswitch.com/local-first), der Grundlagenartikel.
- Dokumentation von sql.js und wa-sqlite; SQLite-Doku (sqlite.org), z. B. zu `user_version`.

**Testen & Refactoring**
- „Working Effectively with Legacy Code“ (Michael Feathers): Characterization Tests (= Golden Master).
- Vitest-Doku (vitest.dev), Playwright-Doku (playwright.dev).

**Sicherheit**
- OWASP Top 10 und OWASP Cheat Sheet Series (cheatsheetseries.owasp.org), u. a. „Content
  Security Policy“.
- portswigger.net/web-security: kostenlose Übungslabs.

**Algorithmen & Data Science**
- „Kalman and Bayesian Filters in Python“ (Roger Labbe, kostenlos auf GitHub).
- „Python for Data Analysis“ (Wes McKinney).
- „What Every Computer Scientist Should Know About Floating-Point Arithmetic“ (Goldberg), zu Bug #7.

**Arbeitsweise**
- „The Pragmatic Programmer“ (Hunt & Thomas).
- Kleine Projekte fertigmachen ist besser als große Projekte anzufangen. Baue dieses Projekt
  weiter (Kapitel 21), das ist der schnellste Weg, wirklich zu lernen.

---

*Viel Erfolg beim Lernen – und beim Training. 💪*
