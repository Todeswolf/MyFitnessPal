# Technik-Tutorial: Wie MyFintessPal gebaut ist – und wie du so etwas selbst baust

Dieses Tutorial geht den **echten Code** dieses Repos Schritt für Schritt durch. Ziel ist nicht
nur zu zeigen *was* da steht, sondern *warum* – welche Entscheidungen getroffen wurden, welche
Alternativen es gab, welche Fehler passiert sind und wie man sie findet. Wenn du es
durcharbeitest, solltest du am Ende eine vergleichbare App selbst planen und bauen können.

> **Wie lesen?** Kapitel 1–3 geben den Überblick. Danach kannst du linear lesen (empfohlen)
> oder direkt in einen Bereich springen. Öffne beim Lesen immer die genannte Datei daneben.
> Jedes größere Kapitel endet mit **„Selbst ausprobieren"**.

---

## Inhalt

1. [Das große Bild](#1-das-große-bild)
2. [Technologie-Entscheidungen und Alternativen](#2-technologie-entscheidungen-und-alternativen)
3. [Arbeitsumgebung einrichten](#3-arbeitsumgebung-einrichten)
4. [Repo-Struktur](#4-repo-struktur)
5. [Backend-Grundlagen: Konfiguration & Datenbank](#5-backend-grundlagen-konfiguration--datenbank)
6. [Datenmodell: Daten so speichern, dass man sie analysieren kann](#6-datenmodell)
7. [Die Trainings-Engine: Algorithmen als reine Funktionen](#7-die-trainings-engine)
8. [Der Planer: Vom Modellzustand zur konkreten Einheit](#8-der-planer)
9. [Die Service-Schicht: Orchestrierung & Zustandsmaschine](#9-die-service-schicht)
10. [Die HTTP-API mit FastAPI](#10-die-http-api-mit-fastapi)
11. [Sicherheit im Detail](#11-sicherheit-im-detail)
12. [Tests: Wie man weiß, dass es funktioniert](#12-tests)
13. [Frontend-Grundlagen: Vite, TypeScript, Preact](#13-frontend-grundlagen)
14. [Offline-First: Outbox & lokaler Zustand](#14-offline-first)
15. [Der Workout-Screen: State-Management in der Praxis](#15-der-workout-screen)
16. [Design-System mit CSS & Diagramme ohne Bibliothek](#16-design-system--diagramme)
17. [PWA: Manifest & Service Worker](#17-pwa-manifest--service-worker)
18. [Docker & Deployment](#18-docker--deployment)
19. [Debugging-Geschichten: Die echten Bugs](#19-debugging-geschichten)
20. [Übungen zum Weiterbauen](#20-übungen)
21. [Glossar](#21-glossar)
22. [Weiterlernen](#22-weiterlernen)

---

## 1. Das große Bild

### 1.1 Was die App tun muss

Bevor man eine Zeile Code schreibt, formuliert man **Anforderungen** – und zwar getrennt nach
*funktional* (was sie tut) und *nicht-funktional* (wie gut sie es tut):

| Funktional | Nicht-funktional |
|---|---|
| Trainings planen (Gym + Home) | Läuft auf einem Raspberry Pi 4 (wenig RAM/CPU) |
| Sätze erfassen, Pausentimer | Erreichbar übers Handy trotz Mobilfunk-Router (kein offener Port) |
| Plan passt sich an Leistung & Erholung an | Sicher (Gesundheitsdaten!) |
| Benchmark alle 4–6 Wochen | Funktioniert offline (Gym-Keller) |
| Daten exportierbar für Data Science | Gute UX auf dem Handy |
| | Wartbar & testbar ("solide Basis") |

Die nicht-funktionalen Anforderungen bestimmen die **Architektur** oft stärker als die
funktionalen. „Läuft auf dem Pi" schließt z. B. eine schwere Datenbank wie PostgreSQL nicht
aus, macht aber SQLite attraktiv. „Offline im Gym" erzwingt, dass das Handy Logik und Daten
lokal halten kann.

### 1.2 Architektur

```
┌──────────────────────────── Handy ────────────────────────────┐
│  PWA (Preact + TypeScript)                                    │
│   ├─ UI (Views, Komponenten)                                  │
│   ├─ lokaler Zustand (localStorage): laufendes Workout        │
│   ├─ Outbox: Schreibvorgänge, die noch zum Server müssen      │
│   ├─ autoreg.ts: Gewichtsberechnung auch offline              │
│   └─ Service Worker: App-Dateien offline verfügbar            │
└──────────────────────────────┬────────────────────────────────┘
                               │ HTTPS (JSON)
                    Cloudflare Tunnel / Tailscale
                               │
┌──────────────────────── Raspberry Pi ─────────────────────────┐
│  FastAPI (Python)                                             │
│   ├─ api/routes.py      HTTP: Auth, Validierung, Transaktionen│
│   ├─ services.py        Orchestrierung, Mesozyklus-Logik      │
│   ├─ engine/*           reine Algorithmen (ohne DB, ohne HTTP)│
│   └─ security.py        Passwörter, Sessions, Header          │
│  SQLite (eine Datei, WAL-Modus)                               │
└───────────────────────────────────────────────────────────────┘
```

Das wichtigste Prinzip dahinter heißt **Schichtentrennung** (*separation of concerns*):

- **engine/** weiß nichts von HTTP oder Datenbank. Sie bekommt Zahlen und gibt Zahlen zurück.
  → Leicht zu testen, leicht zu verstehen, leicht auszutauschen.
- **services.py** weiß, wie Daten gespeichert sind, und ruft die Engine auf.
- **routes.py** weiß, wie HTTP funktioniert (Cookies, Statuscodes), und ruft Services auf.

Wenn du später eine Formel änderst, fasst du nur `engine/` an. Wenn du von SQLite auf
PostgreSQL wechseln willst, betrifft es vor allem `services.py` und `db.py`.

### 1.3 Lebenszyklus eines Requests

Was passiert, wenn du im Gym auf ✓ für einen Satz tippst?

1. `Workout.tsx` → `logSet()` speichert den Satz **sofort lokal** und berechnet die nächsten
   Gewichte (`autoreg.ts`).
2. `enqueue("PUT", "/api/workouts/<id>/sets/<uuid>", …)` legt den Request in die **Outbox**.
3. `flush()` versucht, die Outbox abzuarbeiten (wenn online).
4. Der Request kommt (über Tunnel) bei **uvicorn** an, dem ASGI-Server.
5. `SecurityMiddleware` prüft den CSRF-Header und setzt Sicherheits-Header.
6. FastAPI ruft `put_set()` in `routes.py` auf. Vorher laufen die **Dependencies**:
   `get_conn` (DB-Verbindung), `current_user` (Cookie → Benutzer).
7. **Pydantic** validiert den JSON-Body gegen `SetIn` (Typen, Wertebereiche).
8. In einer **Transaktion** ruft die Route `services.upsert_set()` auf.
9. Antwort `200 {"ok": true}` → die Outbox entfernt den Eintrag.

Wenn Schritt 3 scheitert (kein Netz), bleibt der Eintrag in der Outbox und wird später
gesendet. Der Nutzer merkt davon nichts außer einem kleinen „wird synchronisiert"-Hinweis.

---

## 2. Technologie-Entscheidungen und Alternativen

Gute Entwickler können **begründen**, warum sie ein Werkzeug wählen. Hier die Entscheidungen:

### Backend: Python + FastAPI

- **Warum Python?** Du willst Data Science machen – Python ist dort Standard (pandas, numpy,
  scikit-learn). Algorithmen und Analyse sprechen dieselbe Sprache.
- **Warum FastAPI?** Moderne, schlanke Web-Bibliothek. Stärken: Validierung über Pydantic
  (Typ-Annotationen werden zu Prüfregeln), Dependency Injection, sehr gute Doku.
- **Alternativen:** *Flask* (noch schlanker, aber Validierung selbst bauen), *Django* (viel
  eingebaut: Admin, ORM, Auth – für eine Ein-Personen-App eher zu groß), *Node/Express*
  (eine Sprache für Front- und Backend, aber schwächer für Data Science).

### Datenbank: SQLite

- **Warum?** Eine Datei, kein Server-Prozess, ~0 RAM-Overhead, Backup = Datei kopieren
  (richtig gemacht, siehe Kap. 18). Für einen Nutzer mit ein paar Requests pro Minute mehr als
  ausreichend – SQLite schafft tausende Schreibvorgänge pro Sekunde.
- **Wann nicht?** Viele gleichzeitige Schreiber auf mehreren Servern → PostgreSQL.
- **Kein ORM:** Wir schreiben SQL direkt (`sqlite3` aus der Standardbibliothek). Bei ~15
  Tabellen ist SQL lesbarer als eine Abstraktion, und du lernst SQL – das brauchst du für Data
  Science sowieso. Alternative: SQLAlchemy/SQLModel.

### Frontend: Preact + TypeScript + Vite

- **Preact** ist eine 4-KB-Variante von React mit (fast) derselben API. Was du hier lernst,
  funktioniert 1:1 in React. Kleines Bundle = schneller Start auf dem Handy.
- **TypeScript** findet Fehler, bevor der Code läuft (z. B. `workout.prescriptoin` – Tippfehler).
- **Vite** ist das Build-Werkzeug: Dev-Server mit sofortigem Neuladen, Produktions-Build mit
  minimierten, gehashten Dateien.
- **Keine UI-Bibliothek, keine Chart-Bibliothek:** Weniger Abhängigkeiten = weniger
  Angriffsfläche, kleineres Bundle, und die strenge Content-Security-Policy (Kap. 11) bleibt
  einfach. Kostet etwas mehr eigenen Code (Kap. 16).

### Auth: Server-Sessions statt JWT

Häufig sieht man JWTs (signierte Tokens). Wir nutzen ein **zufälliges Token im Cookie, dessen
Hash in der DB steht**. Vorteil: Man kann Sessions sofort **widerrufen** („überall
abmelden"), was bei JWT nur mit Zusatzaufwand geht. Für eine App mit einem Server ist das die
einfachere *und* sicherere Wahl.

### Merksatz

> Wähle die **langweiligste** Technologie, die die Anforderungen erfüllt. Spannende Technik
> kostet Lernzeit und Fehlersuche, die du lieber in deine eigentliche Idee steckst.

---

## 3. Arbeitsumgebung einrichten

### 3.1 Werkzeuge

| Werkzeug | Wozu | Installation |
|---|---|---|
| Git | Versionsverwaltung | git-scm.com |
| Python ≥ 3.12 | Backend | python.org (Windows: „Add to PATH" anhaken) |
| Node.js 22 | Frontend-Build | nodejs.org (LTS) |
| VS Code | Editor | code.visualstudio.com, Erweiterungen: Python, Pylance, ESLint, SQLite Viewer |
| Docker Desktop | Container | docker.com |

### 3.2 Backend lokal starten (ohne Docker)

```bash
cd backend
python -m venv .venv
```

Eine **virtuelle Umgebung** (`venv`) ist ein eigener Ordner mit Python-Paketen nur für dieses
Projekt. So kollidieren keine Versionen verschiedener Projekte. Aktivieren:

```bash
# Windows (PowerShell)
.venv\Scripts\Activate.ps1
# macOS/Linux
source .venv/bin/activate
```

```bash
pip install -r requirements-dev.txt
pytest
```

Server starten (Windows PowerShell setzt Umgebungsvariablen mit `$env:`):

```powershell
$env:MFP_COOKIE_SECURE="0"; $env:MFP_SETUP_TOKEN="dev-token-123"
python -m uvicorn app.main:app_factory --factory --reload
```

`--reload` startet den Server bei jeder Code-Änderung neu.

### 3.3 Frontend lokal starten

```bash
cd frontend
npm install
npm run dev
```

Öffne http://localhost:5173. Der Vite-Dev-Server leitet `/api/*` an `localhost:8000` weiter
(siehe `vite.config.ts` → `server.proxy`). So laufen Front- und Backend getrennt, aber der
Browser sieht nur einen „Origin" – wichtig für Cookies und CSRF-Schutz.

---

## 4. Repo-Struktur

```
myfintesspal/
├── backend/
│   ├── app/
│   │   ├── main.py            ASGI-App bauen, statische Dateien ausliefern
│   │   ├── config.py          Einstellungen aus Umgebungsvariablen
│   │   ├── db.py              SQLite-Verbindung, Migrationen, Transaktionen
│   │   ├── security.py        Passwort-Hashing, Sessions, Middleware
│   │   ├── services.py        Anwendungslogik (DB + Engine)
│   │   ├── api/
│   │   │   ├── routes.py      HTTP-Endpunkte
│   │   │   └── schemas.py     Pydantic-Modelle (Validierung)
│   │   ├── engine/
│   │   │   ├── catalog.py     Übungen, Slots, Leitern
│   │   │   ├── strength.py    e1RM, Kalman, Autoregulation, Leitern
│   │   │   ├── adaptation.py  Readiness, Gewichtstrend, Mesozyklus-Regeln
│   │   │   └── planner.py     Modellzustand → konkrete Einheit
│   │   └── migrations/001_init.sql
│   ├── tests/                 pytest
│   └── requirements*.txt      gepinnte Abhängigkeiten
├── frontend/
│   ├── src/
│   │   ├── main.tsx           Einstieg, Service Worker registrieren
│   │   ├── App.tsx            Routing, Auth-Gate, Tab-Leiste
│   │   ├── styles.css         Design-System
│   │   ├── lib/               api.ts, store.ts, autoreg.ts, types.ts
│   │   ├── components/ui.tsx  Buttons, Stepper, Sheet, LineChart …
│   │   └── views/             Today, Workout, Plan, Progress, Settings …
│   └── public/                sw.js, manifest, Icons
├── deploy/                    Backup/Restore, systemd-Timer
├── docs/                      Doku (dieses Tutorial u. a.)
├── analysis/                  Beispiel-Datenanalyse
├── Dockerfile, docker-compose*.yml
└── .github/workflows/ci.yml   automatische Tests bei jedem Push
```

---

## 5. Backend-Grundlagen: Konfiguration & Datenbank

### 5.1 Konfiguration: `config.py`

```python
@dataclass(frozen=True)
class Settings:
    data_dir: Path
    cookie_secure: bool
    setup_token: str | None
    ...

def load_settings() -> Settings:
    return Settings(
        data_dir=Path(os.environ.get("MFP_DATA_DIR", base / "data")),
        cookie_secure=_bool("MFP_COOKIE_SECURE", True),
        ...
    )
```

**Konzept: 12-Factor-App.** Konfiguration gehört in **Umgebungsvariablen**, nicht in den Code.
Derselbe Code läuft so lokal (ohne HTTPS) und auf dem Pi (mit HTTPS) – nur die Variablen
unterscheiden sich. Geheimnisse (Tunnel-Token) landen nie im Git, sondern in `.env`
(steht in `.gitignore`).

**`frozen=True`** macht das Objekt unveränderlich – niemand kann versehentlich mitten im
Betrieb `settings.cookie_secure = False` setzen.

**Sichere Defaults:** `cookie_secure` ist standardmäßig `True`. Wer es vergisst, bekommt die
sichere Variante. Man muss Unsicherheit *aktiv* einschalten.

### 5.2 Datenbankverbindung: `db.py`

```python
def connect(path: Path) -> sqlite3.Connection:
    conn = sqlite3.connect(path, timeout=10, isolation_level=None, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    conn.execute("PRAGMA journal_mode = WAL")
    conn.execute("PRAGMA synchronous = NORMAL")
    conn.execute("PRAGMA busy_timeout = 5000")
    return conn
```

Zeile für Zeile:

- `row_factory = sqlite3.Row` → Zeilen lassen sich wie Dicts lesen: `row["username"]` statt `row[1]`.
- `foreign_keys = ON` → SQLite prüft Fremdschlüssel **nur**, wenn man es einschaltet (historische Eigenheit!).
- `journal_mode = WAL` (*Write-Ahead Logging*) → Lesen und Schreiben blockieren sich nicht
  gegenseitig; robuster bei Stromausfall.
- `synchronous = NORMAL` → mit WAL sicher und schont die SD-Karte (weniger `fsync`).
- `busy_timeout` → wenn die DB kurz gesperrt ist, 5 s warten statt sofort Fehler.
- `isolation_level=None` → Python startet *keine* automatischen Transaktionen; wir steuern sie
  selbst (siehe unten). Das ist expliziter und vermeidet Überraschungen.
- `check_same_thread=False` → siehe [Bug #1 in Kapitel 19](#bug-1-sqlite-und-threads).

### 5.3 Transaktionen

```python
@contextmanager
def transaction(conn):
    conn.execute("BEGIN IMMEDIATE")
    try:
        yield conn
        conn.execute("COMMIT")
    except Exception:
        conn.execute("ROLLBACK")
        raise
```

Eine **Transaktion** bündelt mehrere Schreibvorgänge zu einem „Alles oder nichts". Beispiel
`finish_workout`: Es aktualisiert Modellzustände, schreibt Historie, Benchmarks und den Workout-
Status. Stürzt etwas in der Mitte ab, darf nicht die Hälfte gespeichert sein.

`@contextmanager` macht aus der Funktion etwas, das man mit `with` benutzt:

```python
with db.transaction(conn):
    ...   # alles hier ist atomar
```

`BEGIN IMMEDIATE` holt sich sofort die Schreibsperre – verhindert, dass zwei Transaktionen
erst lesen und dann beide schreiben wollen (*Deadlock-artige* Situation in SQLite).

### 5.4 Migrationen

Die Datenbankstruktur ändert sich im Laufe eines Projekts. **Migrationen** sind nummerierte
SQL-Dateien (`001_init.sql`, später `002_add_xyz.sql`), die genau einmal ausgeführt werden.
Welche Version die DB hat, speichert SQLite praktischerweise in `PRAGMA user_version`:

```python
current = conn.execute("PRAGMA user_version").fetchone()[0]
for f in sorted(MIGRATIONS_DIR.glob("[0-9][0-9][0-9]_*.sql")):
    version = int(f.name[:3])
    if version <= current:
        continue
    conn.execute("BEGIN")
    for stmt in _split_sql(f.read_text()):
        conn.execute(stmt)
    conn.execute(f"PRAGMA user_version = {version}")
    conn.execute("COMMIT")
```

**Warum nicht `executescript()`?** Das wäre einfacher, aber `executescript` führt vorher
implizit ein `COMMIT` aus – die Migration wäre nicht mehr atomar. Eine halb angewendete
Migration ist einer der unangenehmsten Fehler überhaupt.

**Regel:** Eine einmal ausgelieferte Migration ändert man nie wieder. Neue Änderung → neue Datei.

### Selbst ausprobieren

1. Starte das Backend, öffne `backend/data/myfintesspal.sqlite3` mit „SQLite Viewer" in VS Code.
2. Führe `PRAGMA user_version;` aus. Was kommt heraus?

---

## 6. Datenmodell

Datei: `backend/app/migrations/001_init.sql`.

### 6.1 Prinzip: „tidy data"

Für Analysen ist das **Long-Format** ideal: eine Zeile = eine Beobachtung. Statt einer Tabelle
`workouts` mit Spalten `satz1_gewicht, satz2_gewicht, …` gibt es eine Tabelle `sets`, in der
jeder Satz eine Zeile ist. Das lässt sich direkt mit pandas gruppieren, filtern, plotten.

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

Damit kann man später nicht nur sich selbst, sondern **den Algorithmus** bewerten: Wie oft
lag die Vorgabe daneben? Systematisch zu leicht? Das ist der Unterschied zwischen „Daten
sammeln" und „Daten sammeln, mit denen man etwas lernen kann".

Aus demselben Grund speichert `workouts.prescription_json` die **komplette** Vorgabe der
Einheit, auch wenn man sie aus dem Modellzustand neu berechnen könnte – denn der Modellzustand
ändert sich, die damalige Vorgabe nicht mehr.

### 6.3 Aktueller Zustand vs. Historie

```sql
CREATE TABLE model_state (      -- genau eine Zeile pro Schlüssel: "wie ist es JETZT?"
    user_id, key, value, variance, level, ref, updated_at,
    PRIMARY KEY (user_id, key)
);
CREATE TABLE state_history (    -- jede Änderung als neue Zeile: "wie war es WANN?"
    id, user_id, key, date, value, variance, observation, bodyweight_kg, source, workout_id
);
```

Dieses Muster (Snapshot + Event-Log) siehst du in vielen Systemen. `model_state` ist schnell
abzufragen, `state_history` liefert die Kurven im Fortschritts-Screen und die Daten für Analysen.

### 6.4 Weitere Designentscheidungen

- **`workouts.id` und `sets.id` sind UUIDs, vom Client erzeugt.** Das Handy kann offline einen
  Satz anlegen und ihm schon eine eindeutige ID geben. Schickt es denselben Request zweimal
  (Netz wackelt), überschreibt der zweite den ersten statt einen Duplikat-Satz zu erzeugen.
  Das nennt man **Idempotenz** – zentral für Offline-Apps.
- **`UNIQUE (user_id, date)` bei `readiness` und `body_metrics`**: höchstens ein Eintrag pro
  Tag; Upsert via `INSERT … ON CONFLICT DO UPDATE`.
- **`CHECK (status IN (...))`**: Die DB selbst verhindert ungültige Werte – zweite
  Verteidigungslinie nach der Validierung im Code.
- **Indizes** (`CREATE INDEX idx_sets_workout ON sets(workout_id)`) für häufige Abfragen.
- **`ON DELETE CASCADE`**: Löscht man einen Nutzer, verschwinden seine Daten mit.

### Selbst ausprobieren

Schreibe eine SQL-Abfrage: „Durchschnittliche Abweichung Ist-Wdh. minus Soll-Wdh. pro Übung".
(Lösung steht in `analysis/example_analysis.py`, Abschnitt 2.)

---

## 7. Die Trainings-Engine

Ordner `backend/app/engine/`. Alle Funktionen sind **rein** (*pure*): gleiche Eingabe →
gleiche Ausgabe, keine Seiteneffekte (keine DB, keine Uhrzeit, kein Zufall). Das macht sie
trivial testbar und leicht zu durchdenken.

### 7.1 Kraft schätzen: Epley-Formel

Niemand soll jede Woche sein 1-Wiederholungs-Maximum (1RM) testen – das ist riskant und
anstrengend. Stattdessen **schätzen** wir es aus normalen Sätzen. Die Epley-Formel:

```
e1RM = Gewicht × (1 + Wiederholungen / 30)
```

Wir erweitern sie um die Reserve (RIR = *reps in reserve*): Wer 8 Wdh. schafft und noch 2 im
Tank hätte, hätte 10 bis zum Versagen geschafft:

```python
def epley_1rm(load, reps, rir=0.0):
    rtf = max(1.0, reps + max(0.0, rir))     # reps to failure
    if rtf <= 1.0:
        return load
    return load * (1.0 + min(rtf, MAX_RTF) / 30.0)
```

Und umgekehrt: Welches Gewicht für 6 Wdh. mit 2 in Reserve?

```python
def load_for(e1rm, reps, rir):
    return e1rm / (1.0 + (reps + rir) / 30.0)
```

**Beispiel:** 80 kg × 8 Wdh. @ RIR 2 → e1RM = 80 × (1 + 10/30) = **106,7 kg**.
Für 6 Wdh. @ RIR 2: 106,7 / (1 + 8/30) = **84,2 kg**.

### 7.2 Messungen sind verrauscht → Kalman-Filter

Problem: Jede Einheit liefert einen etwas anderen e1RM (Tagesform, Schätzfehler beim RIR).
Würde man einfach den letzten Wert nehmen, springt das Gewicht wild. Würde man den
Durchschnitt aller Werte nehmen, reagiert es zu träge auf echten Fortschritt.

Der **Kalman-Filter** löst das elegant. Er hält zwei Zahlen pro Übung:
- `mean` – die beste Schätzung,
- `var` – wie *unsicher* wir sind (Varianz = Standardabweichung²).

Zwei Schritte:

**(1) Vorhersage** – Zeit vergeht, man wird unsicherer (Fortschritt oder Abbau möglich):

```python
def predict(est, days):
    q = (PROCESS_REL_SD * est.mean) ** 2 * days      # PROCESS_REL_SD = 0.01
    return Estimate(est.mean, est.var + q)
```

**(2) Update** – eine neue Messung `z` mit eigenem Rauschen `r` kommt herein:

```python
def update(est, z, rel_sd):
    r = (rel_sd * z) ** 2
    k = est.var / (est.var + r)          # Kalman-Gain: 0 … 1
    return Estimate(est.mean + k * (z - est.mean), (1.0 - k) * est.var)
```

Der **Gain `k`** ist das Herz: Er entscheidet, wie sehr wir der neuen Messung glauben.
- Sind wir sehr unsicher (`var` groß) und die Messung genau (`r` klein) → `k` nahe 1, die
  Messung zählt viel.
- Sind wir sehr sicher und die Messung ungenau → `k` nahe 0, die Messung zählt wenig.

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

```python
def measurement_rel_sd(reps, rir, *, bodyweight=False, test=False):
    base = 0.04 if bodyweight else 0.025
    rel = base + 0.015 * max(0.0, rir) + (0.004 if bodyweight else 0.006) * max(0, reps - 6)
    if reps + rir > RELIABLE_RTF:   # > 12: Epley wird ungenau
        rel *= 1.5 if bodyweight else 2.0
    if test:                         # Testsatz bis technisches Versagen: RIR ist ~bekannt
        rel *= 0.6
    return rel
```

Studien zeigen: RIR-Schätzungen sind ungenauer, je weiter man vom Versagen weg ist; Epley wird
bei vielen Wiederholungen ungenau. Genau das steht in der Formel. **Hier steckt die eigentliche
„Intelligenz": Fachwissen in Zahlen übersetzen.**

**Welcher Satz zählt?** Pro Einheit wird nur der Satz mit dem *höchsten* e1RM verwendet
(`session_observation`), weil spätere Sätze durch Ermüdung systematisch niedriger ausfallen.
Würde man alle Sätze einzeln einspeisen, würde der Filter fälschlich „schwächer" lernen.

> **Lernpunkt:** Ein Kalman-Filter in einer Dimension sind ~10 Zeilen Code. Das Konzept
> (Schätzung + Unsicherheit, gewichtet kombinieren) taucht überall auf: GPS, Robotik,
> Finanzdaten. Lies dazu „Kalman Filter Explained Simply" (Kap. 22).

### 7.3 Autoregulation während der Einheit

Nach jedem Satz wird das Gewicht der übrigen Sätze angepasst:

```python
def next_load(prev_load, reps, rir, target_reps, target_rir, increment):
    if prev_load <= 0 or reps <= 0:
        return prev_load
    e = epley_1rm(prev_load, reps, rir)
    raw = load_for(e, target_reps, target_rir)
    raw = min(max(raw, prev_load * 0.9), prev_load * 1.1)   # max ±10 % pro Satz
    return round_to(raw, increment)                          # auf Hantelscheiben runden
```

Beispiel: Vorgabe 6 Wdh. @ RIR 2. Du machst 80 kg × 8 @ RIR 3 (leichter als gedacht):
e = 80 × (1 + 11/30) = 109,3 → 109,3 / (1 + 8/30) = 86,3 → gerundet auf 2,5er-Schritte: **87,5 kg**.

Die **Begrenzung auf ±10 %** ist eine Sicherheitsleitplanke: Ein Tippfehler (80 Wdh. statt 8)
darf nicht zu einem absurden Gewicht führen. **Gute Algorithmen haben Leitplanken.**

Diese Funktion gibt es **zweimal**: in Python und in TypeScript (`frontend/src/lib/autoreg.ts`),
weil das Handy offline rechnen muss. Wie man sicherstellt, dass beide identisch rechnen →
Kapitel 12.4 und [Bug #3](#bug-3-runden-ist-nicht-gleich-runden).

### 7.4 Körpergewichts-Übungen als „Last"

Wie misst man Fortschritt bei Liegestützen, wenn es kein Gewicht gibt? Trick: Jede Variante
bewegt einen **Anteil des Körpergewichts**. Ein normaler Liegestütz ~64 % (aus Studien
gemessen), Knieliegestütz ~49 %, Füße erhöht ~74 %. Damit wird jede Variante zu einer Last:

```
Last = Faktor × Körpergewicht
```

…und wir können **dasselbe** e1RM-Modell und **denselben** Kalman-Filter verwenden! Statt e1RM
heißt der Zustand hier „Kapazität" `C` (in kg) pro Bewegungsmuster (`bwcap:push` usw.).

Vorhersage, wie viele Wiederholungen bei einer Variante möglich sind:

```python
def rtf_for(capacity, load):
    return max(0.0, min(MAX_RTF, 30.0 * (capacity / load - 1.0)))
```

**Beispiel:** 90 kg Person, 15 Liegestütze @ RIR 2 → RTF 17 → C = 0,64·90·(1 + 17/30) = 90,2 kg.
- Liegestütz Füße erhöht (0,74·90 = 66,6 kg): RTF = 30·(90,2/66,6 − 1) ≈ **10,6**.
- Nimmt die Person auf 85 kg ab, normaler Liegestütz (0,64·85 = 54,4 kg): RTF ≈ **19,8**
  statt vorher 17 → **Abnehmen macht Übungen automatisch leichter**, und die App schlägt früher
  die nächste Stufe vor. Das fällt ganz natürlich aus dem Modell heraus – ein Zeichen für ein
  gutes Modell.

**Variante wählen** (`choose_variation`): die *schwerste* Variante, bei der noch mindestens
`Wdh_min + Ziel-RIR` möglich sind. Mit **Hysterese**: Um *aufzusteigen*, braucht man 2 Wdh.
Puffer. Ohne das würde die App bei Messrauschen zwischen zwei Varianten hin- und herspringen.
(Hysterese kennst du vom Thermostat: Heizung an bei 20 °C, aus bei 21 °C – nicht beides bei 20,5.)

### 7.5 Readiness: Persönlicher Normalwert statt fester Schwelle

```python
def readiness_class(today, history, sleep_hours=None):
    hist = history[-28:]
    if len(hist) >= 7:
        mu = statistics.fmean(hist)
        sd = max(statistics.pstdev(hist), 0.35)
        z = (today - mu) / sd
        cls = "green" if z >= -0.75 else ("yellow" if z >= -1.75 else "red")
    else:
        cls = "green" if today >= 3.0 else ("yellow" if today >= 2.25 else "red")
```

**Konzept z-Wert:** „Wie viele Standardabweichungen liegt heute unter meinem Durchschnitt?"
Jemand, der sich *immer* mit 3 bewertet, ist bei 3 normal. Jemand, der sonst 4,5 angibt, ist bei
3 deutlich schlechter drauf. Feste Schwellen würden beide gleich behandeln.

**Warum die Untergrenze 0,35?** Wenn jemand immer exakt gleich antwortet, ist die Standard-
abweichung 0 → Division durch 0, oder winzige Schwankungen werden riesige z-Werte. Solche
**Randfälle** musst du immer mitdenken.

**Kaltstart:** Mit weniger als 7 Einträgen gibt es noch keinen Normalwert → feste Schwellen.

### 7.6 Gewichtstrend: Exponentielle Glättung

Das Körpergewicht schwankt täglich um 1–2 kg (Wasser, Salz). Die geglättete Kurve:

```python
def weight_trend(points, alpha=0.1):
    for d, w in pts:
        if trend is None:
            trend = w
        else:
            gap = max(1, (d - last).days)
            a = 1 - (1 - alpha) ** gap      # Lücken korrekt behandeln
            trend = trend + a * (w - trend)
```

Jeder neue Wert zieht den Trend um 10 % in seine Richtung. Der Clou ist die **Lückenbehandlung**:
Hast du 5 Tage nicht gewogen, soll der neue Wert stärker zählen (so, als hättest du an den
Zwischentagen ähnlich gewogen). `1 − 0,9⁵ ≈ 0,41` statt 0,1.

Die Wochenrate kommt aus einer **linearen Regression** (kleinste Quadrate) über 3 Wochen in
`slope_per_week`. Das ist dieselbe Mathematik wie `numpy.polyfit(x, y, 1)`, nur von Hand –
damit keine numpy-Abhängigkeit auf dem Pi nötig ist.

### 7.7 Entscheidungsregeln: Wann testen?

```python
def should_benchmark(sig):
    if sig.weeks_done < 4:  return False, "Block läuft noch"
    if sig.weeks_done >= 6: return True, "Maximale Blocklänge (6 Wochen) erreicht"
    if drop >= 0.4:         return True, "Erholung sinkt – ..."
    ...
```

Das ist bewusst ein **regelbasiertes** System, kein Machine Learning. Warum?
- Mit einer Person und wenigen Datenpunkten kann man kein Modell trainieren.
- Regeln sind **erklärbar**: Die App zeigt den Grund („Fortschritt flacht ab") an.
- Jede Regel ist einzeln testbar (`test_should_benchmark_bounds`).

Die Funktion gibt immer ein Tupel `(Entscheidung, Begründung)` zurück. **Erklärbarkeit als
Datentyp einbauen** ist ein gutes Muster.

---

## 8. Der Planer

Datei: `engine/planner.py`. Aufgabe: aus dem aktuellen Zustand eine **konkrete Einheit** machen.

### 8.1 Eingabe als Datenklasse

```python
@dataclass
class PlanContext:
    workout_type: str
    week: int = 1
    deload: bool = False
    readiness: str = "green"
    slot_choices: dict[str, str] = field(default_factory=C.default_slot_choices)
    e1rm: dict[str, float] = field(default_factory=dict)
    ...
```

Statt einer Funktion mit 15 Parametern bündelt eine **Datenklasse** alle Eingaben. Vorteile:
benannte Felder, Defaults, und in Tests baut man einfach `PlanContext("gym_a", e1rm={"back_squat": 120})`.

**Achtung, klassische Python-Falle:** `field(default_factory=dict)` statt `= {}`. Ein
`= {}` würde *ein einziges* Dict zwischen allen Instanzen teilen – Änderungen an einem Objekt
würden in allen auftauchen.

### 8.2 Ausgabe als JSON-freundliches Dict

Der Planer gibt Blöcke zurück:

```python
{
  "key": "a_squat", "exercise_id": "back_squat", "kind": "loaded",
  "rep_min": 5, "rep_max": 8, "target_rir": 2, "rest_s": 180,
  "calibrate": False, "test": False,
  "sets": [
     {"type": "warmup", "load": 40.0, "reps": 8},
     ...
     {"type": "work", "load": 80.0, "reps": 6, "rir": 2},
  ]
}
```

Das Frontend kennt `kind` (`loaded`, `bodyweight`, `hold`, `interval`, `steady`,
`cardio_test`, `mobility`) und wählt danach die passende Eingabe-Komponente. Der Server
entscheidet *was*, das Frontend *wie es aussieht*. Neue Einheitstypen lassen sich so mit
wenig Frontend-Änderung hinzufügen.

### 8.3 Kleine Funktionen, die man zusammensetzt

```python
def _sets_for(base, role, group, ctx):
    if ctx.deload:
        return max(1, math.ceil(base / 2))
    adj = READINESS_ADJUST[ctx.readiness]
    n = base + ctx.volume_adj.get(group, 0)
    n += adj.set_delta_main if role == "main" else adj.set_delta_accessory
    return max(1, n)
```

Jede Regel („Deload halbiert", „Readiness gelb −1 Zusatzsatz", „Rekalibrierung +1") ist eine
Zeile. `max(1, …)` ist wieder eine Leitplanke: nie 0 oder negative Sätze.

---

## 9. Die Service-Schicht

Datei: `backend/app/services.py`. Hier treffen DB und Engine aufeinander.

### 9.1 Mesozyklus als Zustandsmaschine

Ein Block hat drei Zustände:

```
          Woche ≥ 5 & Entscheidung "testen"          alle 4 Tests oder 7 Tage
 active ─────────────────────────────────▶ benchmark ───────────────────────▶ closed
   ▲                                                                            │
   └────────────────────────── neuer Block (index + 1) ◀────────────────────────┘
```

`ensure_mesocycle()` wird bei jedem Aufruf von „Heute" ausgeführt und schiebt den Zustand
weiter, falls nötig. **Wichtig:** Die Entscheidung pro Woche wird in `decisions_json`
gespeichert, damit sie nicht bei jedem Seitenaufruf neu (und vielleicht anders) getroffen wird.
Das nennt man **Idempotenz auf Geschäftsebene**: Mehrmals aufrufen ändert nichts am Ergebnis.

**Lazy statt Cron:** Es gibt keinen Hintergrundjob, der nachts Blöcke abschließt. Der Zustand
wird „faul" beim nächsten Zugriff berechnet. Einfacher (kein Scheduler), robuster (Pi war aus?
Egal) – ein gutes Muster für kleine Systeme.

### 9.2 `finish_workout`: Wo das Lernen passiert

```python
for b in pres["blocks"]:
    logged = by_block.get(b["key"], [])
    if b["kind"] == "loaded":
        ...  # Kalman-Update für e1rm:<übung>
    elif b["kind"] == "bodyweight":
        ...  # Kalman-Update für bwcap:<muster>
    elif b["kind"] == "interval":
        ...  # HIIT-Stufe hoch/runter nach Session-RPE
```

Für jeden Block werden die geloggten Sätze in Beobachtungen umgewandelt und an die Engine
gegeben. Das Ergebnis (`changes`) zeigt die App direkt nach der Einheit an („Was die App
gelernt hat"). **Mache das Lernen deines Systems sichtbar** – das schafft Vertrauen.

### 9.3 Validierung von Geschäftsregeln

```python
def upsert_set(conn, uid, wid, set_id, data):
    w = conn.execute("SELECT status, prescription_json FROM workouts WHERE id=? AND user_id=?", (wid, uid)).fetchone()
    if not w:
        raise NotFound("Einheit nicht gefunden")
    if w["status"] != "in_progress":
        raise Conflict("Einheit ist bereits abgeschlossen")
    ...
    if data["exercise_id"] not in allowed:
        raise ValueError("Übung passt nicht zum Block")
```

Beachte **`AND user_id=?`** in jeder Abfrage: Selbst wenn jemand die ID einer fremden Einheit
errät, findet die Abfrage nichts. Das verhindert eine der häufigsten Sicherheitslücken
überhaupt (*IDOR – Insecure Direct Object Reference*).

Services werfen **eigene Exceptions** (`NotFound`, `Conflict`, `ValueError`). Die Route
übersetzt sie in HTTP-Statuscodes (Kap. 10.4). So bleibt HTTP aus der Geschäftslogik heraus.

### 9.4 SQL sicher bauen

```python
conn.execute("SELECT * FROM users WHERE username = ?", (body.username,))
```

**Niemals** Nutzereingaben per f-String in SQL einsetzen (`f"... WHERE username = '{name}'"`)
– das ist **SQL-Injection**. Die `?`-Platzhalter übergeben Werte getrennt vom SQL-Text; die
Datenbank kann sie gar nicht als Befehl interpretieren.

Wo der Code doch f-Strings in SQL nutzt (z. B. Spaltenlisten in `upsert_set`), stammen die
Teile ausschließlich aus **konstanten** Listen im Code, nie aus Eingaben.

---

## 10. Die HTTP-API mit FastAPI

Datei: `backend/app/api/routes.py`.

### 10.1 Ein Endpunkt

```python
@router.put("/readiness/{day}")
def put_readiness(day: str, body: sch.ReadinessIn,
                  user: User = Depends(current_user),
                  conn=Depends(get_conn),
                  t: date = Depends(today)):
    d = _parse_date(day, t)
    with db.transaction(conn):
        return svc.put_readiness(conn, user.id, d, body.model_dump())
```

- `{day}` im Pfad → Parameter `day`.
- `body: sch.ReadinessIn` → FastAPI liest den JSON-Body und validiert ihn mit Pydantic.
- `Depends(...)` → **Dependency Injection**: FastAPI ruft `current_user` *vorher* auf und
  übergibt das Ergebnis. Gibt `current_user` einen 401 zurück, läuft der Endpunkt gar nicht.
- Der Rückgabewert (Dict) wird automatisch zu JSON.

### 10.2 Dependencies mit Aufräumen

```python
def get_conn(settings: Settings = Depends(get_settings)) -> Iterator[sqlite3.Connection]:
    conn = db.connect(settings.db_path)
    try:
        yield conn
    finally:
        conn.close()
```

Eine Dependency mit `yield`: Code vor `yield` läuft vor dem Request, Code danach (im
`finally`) danach – auch bei Fehlern. So wird jede Verbindung garantiert geschlossen.

### 10.3 Validierung mit Pydantic

```python
class SetIn(Strict):
    block_key: str = Field(max_length=40)
    set_type: Literal["warmup", "work", "test", "interval", "steady", "done"]
    load_kg: float | None = Field(default=None, ge=0, le=600)
    reps: int | None = Field(default=None, ge=0, le=200)

class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")
```

- Typen werden geprüft und konvertiert.
- `ge`/`le` (größer-gleich/kleiner-gleich) begrenzen Werte: 5000 kg → automatisch **422**.
- `Literal[...]` erlaubt nur bestimmte Strings.
- `extra="forbid"`: Unbekannte Felder werden abgelehnt (schützt vor *Mass Assignment*, bei dem
  ein Angreifer z. B. `"user_id": 2` mitschickt).
- `max_length` verhindert, dass jemand Megabyte-Strings schickt.

**Regel: Traue nie dem Client.** Auch wenn dein eigenes Frontend nur sinnvolle Werte schickt –
jeder kann mit `curl` direkt an die API.

### 10.4 Fehler übersetzen

```python
def _wrap(fn):
    try:
        return fn()
    except svc.NotFound as e:
        raise HTTPException(404, str(e)) from e
    except svc.Conflict as e:
        raise HTTPException(409, {"message": str(e), **e.data}) from e
    except ValueError as e:
        raise HTTPException(422, str(e)) from e
```

Statuscodes sind eine Sprache: 401 = nicht angemeldet, 403 = verboten, 404 = gibt's nicht,
409 = Konflikt mit aktuellem Zustand, 422 = Eingabe ungültig, 429 = zu viele Anfragen.
Das Frontend reagiert darauf unterschiedlich (z. B. 409 beim Workout-Start → „Laufende Einheit
fortsetzen").

### 10.5 Statische Dateien & Single-Page-App

`main.py` liefert auch das gebaute Frontend aus. Eine SPA hat nur eine `index.html`; alle
anderen Pfade (`/irgendwas`) müssen ebenfalls `index.html` liefern, damit das Routing im
Browser übernimmt:

```python
@app.api_route("/{path:path}", methods=["GET", "HEAD"])
async def spa(path: str, request: Request):
    if path:
        f = (static / path).resolve()
        if f.is_file() and static.resolve() in f.parents:   # Path-Traversal-Schutz!
            return FileResponse(f, headers=...)
    return FileResponse(static / "index.html", ...)
```

**`static.resolve() in f.parents`** verhindert, dass `/../../etc/passwd` eine Datei außerhalb
des Ordners ausliefert (*Path Traversal*). Es gibt einen Test dafür (`test_path_traversal_static`).

**Caching:** Dateien unter `/assets/` haben einen Hash im Namen (`index-DTRz0i06.js`) und
ändern sich nie → `Cache-Control: immutable`, ein Jahr. `index.html` und `sw.js` dagegen
`no-cache`, damit Updates ankommen.

---

## 11. Sicherheit im Detail

Datei: `backend/app/security.py`. Sicherheit ist kein Feature, das man am Ende anhängt,
sondern eine Haltung in jeder Schicht. Hier die wichtigsten Bausteine.

### 11.1 Passwörter: Argon2id

```python
_ph = PasswordHasher()
def hash_password(pw): return _ph.hash(pw)
```

Passwörter werden **nie** gespeichert, nur ein Hash. Aber nicht irgendein Hash: SHA-256 ist
viel zu *schnell* – ein Angreifer mit Grafikkarte probiert Milliarden pro Sekunde. **Argon2id**
ist absichtlich langsam und speicherhungrig (Gewinner der Password Hashing Competition). Der
Hash-String enthält Salt und Parameter: `$argon2id$v=19$m=65536,t=3,p=4$<salt>$<hash>`.

`needs_rehash` + Rehash beim Login: Werden die Parameter in einer neuen Bibliotheksversion
erhöht, werden alte Hashes beim nächsten Login automatisch aufgewertet.

**Timing-Angriff vermeiden:**

```python
_DUMMY_HASH = _ph.hash("timing-equaliser-" + secrets.token_hex(8))
def verify_password(stored, pw):
    try:
        return _ph.verify(stored or _DUMMY_HASH, pw) and stored is not None
    ...
```

Gibt es den Benutzer nicht, wird trotzdem ein Hash geprüft. Sonst wäre die Antwort bei
unbekannten Namen messbar schneller → Angreifer könnten gültige Benutzernamen herausfinden.

### 11.2 Sessions

```python
token = secrets.token_urlsafe(32)                    # 256 Bit Zufall
conn.execute("INSERT INTO auth_sessions (..., token_hash, ...)", (..., token_hash(token), ...))
```

- `secrets` statt `random`: `random` ist vorhersagbar, `secrets` ist kryptografisch sicher.
- In der DB steht nur der **SHA-256 des Tokens**. Hier reicht SHA-256 (anders als bei
  Passwörtern!), weil das Token 256 Bit Zufall hat – das kann niemand durchprobieren.
  Gewinn: Wer die DB stiehlt, kann trotzdem keine Sitzung übernehmen.

Das Cookie:

```python
resp.set_cookie("__Host-mfp_session", token, secure=True, httponly=True, samesite="strict", path="/")
```

| Flag | Schützt gegen |
|---|---|
| `HttpOnly` | JavaScript kann das Cookie nicht lesen → XSS kann es nicht stehlen |
| `Secure` | Nur über HTTPS gesendet |
| `SameSite=Strict` | Wird bei Anfragen von fremden Seiten nicht mitgeschickt → CSRF |
| `__Host-`-Präfix | Browser erzwingt Secure, Path=/ und keine Domain → Subdomains können es nicht überschreiben |

### 11.3 CSRF (Cross-Site Request Forgery)

Angriff: Du bist eingeloggt, besuchst `evil.com`, die Seite schickt per verstecktem Formular
einen POST an deine App – dein Browser hängt brav das Cookie an. Drei Verteidigungen:

1. `SameSite=Strict` (s. o.).
2. Pflicht-Header `X-MFP-CSRF: 1` bei schreibenden Requests. Ein HTML-Formular *kann* keine
   eigenen Header setzen; `fetch` von fremder Seite mit eigenem Header löst einen
   **CORS-Preflight** (OPTIONS) aus, den unser Server mit 405 ablehnt.
3. `Origin`-Header-Prüfung.

```python
if path.startswith("/api/") and request.method not in ("GET", "HEAD", "OPTIONS"):
    if request.headers.get(CSRF_HEADER) != "1" or not self._origin_ok(request):
        return JSONResponse({"detail": "CSRF-Prüfung fehlgeschlagen"}, status_code=403)
```

Das nennt man **Defense in Depth**: Mehrere unabhängige Schutzschichten. Fällt eine aus
(z. B. ein alter Browser ohne SameSite), halten die anderen.

### 11.4 Content Security Policy (CSP)

```
default-src 'self'; script-src 'self'; style-src 'self'; frame-ancestors 'none'; ...
```

Die CSP sagt dem Browser: „Lade Skripte **nur** von meiner eigenen Domain, keine Inline-
Skripte." Selbst wenn ein Angreifer HTML einschleusen könnte (XSS), würde der Browser sein
Skript nicht ausführen. Deshalb gibt es im Frontend kein CDN, keine Google Fonts, keine
Inline-Styles im HTML.

(Preact setzt `style={{...}}` per JavaScript über `element.style` – das ist mit
`style-src 'self'` erlaubt, nur `style="..."` im HTML-Text wäre blockiert.)

### 11.5 Brute-Force-Schutz

Zwei Ebenen:

```python
login_limiter = SlidingWindowLimiter(limit=10, window_s=15 * 60)   # pro IP
def lockout_seconds(failed):                                       # pro Konto
    if failed < 5: return 0
    return min(3600, 60 * 2 ** (failed - 5))                         # 1, 2, 4, … 60 min
```

Ein **Sliding Window** merkt sich Zeitstempel der letzten Versuche in einer `deque` und wirft
alte raus. **Exponentielles Backoff** beim Konto macht Durchprobieren praktisch unmöglich,
ohne dich nach einem Tippfehler lange auszusperren.

**Hinter einem Proxy** (Cloudflare) kommen alle Requests scheinbar von derselben IP. Die echte
steht im Header `CF-Connecting-IP`. Diesem Header darf man aber **nur** vertrauen, wenn man
weiß, dass ein Proxy davor sitzt – sonst könnte jeder ihn fälschen. Deshalb ist das per
`MFP_TRUST_PROXY_HEADER` konfigurierbar und standardmäßig aus.

### 11.6 Setup-Token

Problem: Die App ist frisch gestartet, noch kein Konto – und sie hängt am Internet. Wer zuerst
kommt, legt das Konto an? Lösung: Das erste Konto braucht ein Token, das nur in `.env` oder in
den lokalen Server-Logs steht. Verglichen wird mit `hmac.compare_digest` (zeitkonstant, s. 11.1).

### Selbst ausprobieren

```bash
curl -i -X PUT http://localhost:8000/api/body/2026-12-09 -H "Content-Type: application/json" -d '{"weight_kg": 90}'
```

Welchen Statuscode bekommst du, und warum? (Tipp: zwei Gründe.)

---

## 12. Tests

Ordner `backend/tests/`, Befehl `pytest`. Aktuell 72 Backend- und 14 Frontend-Tests.

### 12.1 Warum Tests?

- Sie beweisen, dass der Code tut, was er soll – **jedes Mal**, automatisch.
- Sie erlauben mutige Änderungen: Refactoring ohne Angst.
- Sie dokumentieren Verhalten: `test_weight_loss_makes_bodyweight_easier` erklärt eine
  Eigenschaft des Modells besser als jeder Kommentar.

### 12.2 Unit-Tests für reine Funktionen

```python
def test_epley_roundtrip():
    e = S.epley_1rm(100, 5, 2)
    assert e == pytest.approx(100 * (1 + 7 / 30))
    assert S.load_for(e, 5, 2) == pytest.approx(100)
```

`pytest.approx` – Gleitkommazahlen niemals mit `==` vergleichen (`0.1 + 0.2 != 0.3`).

**Eigenschaften testen statt nur Beispiele:**

```python
def test_kalman_weights_reliable_observation_more():
    prior = S.Estimate(100, 4.0 ** 2)
    precise = S.update(prior, 110, S.measurement_rel_sd(3, 0, test=True))
    noisy = S.update(prior, 110, S.measurement_rel_sd(14, 4))
    assert precise.mean > noisy.mean > 100
```

Dieser Test prüft keine exakte Zahl, sondern eine **Eigenschaft**: „Genauere Messungen bewegen
die Schätzung stärker." Solche Tests überleben Parameter-Tuning und fangen echte Logikfehler.

**Parametrisierte Tests** testen viele Fälle kompakt:

```python
@pytest.mark.parametrize("t", list(C.WORKOUT_TYPES))
def test_every_type_builds(t):
    p = build_prescription(PlanContext(t))
    assert p["blocks"] and p["title"]
```

### 12.3 Integrationstests mit TestClient

```python
@pytest.fixture
def client(settings):
    security.login_limiter.reset()
    return TestClient(create_app(settings))

@pytest.fixture
def authed(client):
    client.post("/api/auth/setup", json={...}, headers=H)
    return client
```

**Fixtures** bauen Testvoraussetzungen auf. `tmp_path` (in `settings`) gibt jedem Test eine
eigene, leere Datenbank → Tests beeinflussen sich nicht gegenseitig. Fixtures bauen
aufeinander auf: `authed` nutzt `client` nutzt `settings`.

`create_app(settings)` ist eine **Factory-Funktion**: Statt einer globalen `app` erzeugt sie
die App mit übergebenen Einstellungen. Nur so kann man Tests mit Test-Einstellungen fahren.

**Sicherheit testen:**

```python
def test_csrf_header_required(authed):
    r = authed.put("/api/body/...", json={"weight_kg": 90})           # ohne Header
    assert r.status_code == 403

def test_token_stored_hashed(authed, settings):
    raw = authed.cookies.get("mfp_session")
    stored = [r[0] for r in sqlite3.connect(settings.db_path).execute("SELECT token_hash FROM auth_sessions")]
    assert raw not in stored and len(stored[0]) == 64
```

Sicherheitseigenschaften, die nicht getestet sind, gehen bei der nächsten Änderung
unbemerkt kaputt.

### 12.4 Gleiche Ergebnisse in zwei Sprachen: Fixture-Tests

`next_load` existiert in Python und TypeScript. Wie stellt man sicher, dass beide gleich
rechnen? Mit einer **gemeinsamen Testdatei** `backend/tests/fixtures/autoreg_cases.json`:

```json
{"fn": "next_load", "args": [80, 8, 3, 6, 2, 2.5], "expected": 87.5}
```

Python (`test_autoreg_fixture`) und TypeScript (`autoreg.test.ts`, mit **Vitest**) lesen beide
dieselbe Datei. Rechnet eine Seite anders, schlägt ihr Test fehl. Dieses Muster heißt
*Golden Files* oder *Contract Tests*.

### 12.5 End-to-End-Tests im echten Browser

Unit-Tests haben zwei echte Bugs **nicht** gefunden (Kap. 19). Erst ein Test mit
**Playwright** – ein ferngesteuerter Chrome, der wie ein Mensch klickt – hat sie gezeigt:

```js
await p.getByLabel('Setup-Token').fill('e2e-token-123456');
await p.getByRole('button', { name: 'Konto anlegen' }).click();
await p.getByText('Sicherheit zuerst').waitFor();
```

Beachte: `getByRole`/`getByLabel` suchen Elemente **so, wie ein Screenreader sie sieht**.
Wenn der Test ein Element nicht findet, hat oft auch ein blinder Nutzer ein Problem →
E2E-Tests verbessern nebenbei die Barrierefreiheit.

**Testpyramide:** viele schnelle Unit-Tests, einige Integrationstests, wenige langsame E2E-Tests.

### 12.6 Continuous Integration

`.github/workflows/ci.yml` lässt bei jedem Push auf GitHub alle Tests, den Linter (`ruff`) und
den Frontend-Build laufen. Grüner Haken = alles ok. So merkst du sofort, wenn eine Änderung
etwas kaputt macht – auch wenn du vergessen hast, lokal zu testen.

---

## 13. Frontend-Grundlagen

### 13.1 Komponenten

Eine Preact/React-Komponente ist eine Funktion, die beschreibt, **wie die UI für einen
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

- **JSX**: HTML-artige Syntax in JavaScript. Wird beim Build zu Funktionsaufrufen.
- **Props**: Eingaben der Komponente (`value`, `options`, …).
- **Generics** `<T extends string | number>`: Die Komponente funktioniert für Strings *und*
  Zahlen, und TypeScript prüft, dass `onChange` den richtigen Typ bekommt.
- **Daten fließen nach unten (Props), Ereignisse nach oben (Callbacks wie `onChange`).**
  Das ist das wichtigste Muster in React/Preact.
- `aria-pressed`, `role`, `aria-label`: Barrierefreiheit. Screenreader sagen „Taste 3,
  gedrückt". Gleichzeitig nutzt das CSS `[aria-pressed="true"]` fürs Styling – eine Quelle
  der Wahrheit für Optik und Semantik.

### 13.2 Zustand mit Hooks

```tsx
const [t, setT] = useState<Today | null>(cacheGet("today"));
useEffect(() => { void load(); }, []);
```

- `useState`: Ein Wert, der beim Ändern (`setT`) ein Neu-Rendern auslöst.
- `useEffect(fn, [])`: Code, der **nach** dem Rendern läuft. Das leere Array `[]` heißt: nur
  einmal beim ersten Anzeigen. Ideal zum Laden von Daten.
- **Stale-while-revalidate:** Der Startwert kommt aus dem Cache (sofortige Anzeige, auch
  offline), dann wird frisch geladen und ersetzt. Die App fühlt sich so blitzschnell an.

Eigene Hooks kapseln wiederverwendbare Logik:

```tsx
function useTick(active: boolean, ms = 250) {
  const [, set] = useState(0);
  useEffect(() => {
    if (!active) return;
    const id = setInterval(() => set((x) => x + 1), ms);
    return () => clearInterval(id);        // Aufräumen!
  }, [active, ms]);
}
```

Die Funktion, die `useEffect` zurückgibt, ist das **Cleanup**. Ohne `clearInterval` würden
Timer weiterlaufen, nachdem die Komponente verschwunden ist (*Memory Leak*).

**Wichtiges Detail für Timer:** Der Pausentimer speichert nicht „noch 90 Sekunden", sondern
den **Endzeitpunkt** (`restUntil = Date.now() + 90000`). Die Anzeige berechnet die Restzeit
bei jedem Tick neu. So stimmt der Timer auch, wenn das Handy die App kurz pausiert oder du
neu lädst – Intervalle in Browsern sind nicht zuverlässig.

### 13.3 Routing ohne Bibliothek

```tsx
function readRoute(): Route {
  const h = location.hash.replace("#/", "") as Route;
  return ["today", "plan", ...].includes(h) ? h : "today";
}
window.addEventListener("hashchange", onHash);
```

Bei fünf Seiten reicht Hash-Routing (`/#/plan`). Der Zurück-Button des Browsers funktioniert
automatisch. Bibliotheken wie `preact-router` lohnen sich erst bei verschachtelten Routen
und Parametern.

### 13.4 Auth-Gate

```tsx
if (!auth) return <Lade… />;
if (!auth.authenticated) return <AuthView ... />;
if (!onboarded) return <Onboarding ... />;
return <main>…App…</main>;
```

Ein simpler „Wasserfall" von Bedingungen: Nur wer angemeldet *und* eingerichtet ist, sieht die
App. Jede API-Antwort mit 401 löst das Event `mfp:unauthorized` aus → zurück zum Login.

### 13.5 TypeScript-Typen als Vertrag

`frontend/src/lib/types.ts` beschreibt die Form der API-Antworten. Wenn das Backend z. B. ein
Feld umbenennt, kann man es hier ändern, und der TypeScript-Compiler zeigt **jede** Stelle, die
angepasst werden muss. Das ist der größte praktische Nutzen von TypeScript.

(Ausbaustufe: Typen automatisch aus dem Backend generieren, z. B. aus dem OpenAPI-Schema.)

---

## 14. Offline-First

Datei: `frontend/src/lib/api.ts` und `lib/store.ts`.

### 14.1 Das Problem

Im Gym-Keller ist oft kein Netz. Würde jeder Satz direkt per `fetch` gespeichert, wären Daten
weg oder die App würde hängen.

### 14.2 Die Lösung: Outbox-Muster

```ts
export function enqueue(method, url, body) {
  const items = load();                       // aus localStorage
  const idx = items.findIndex((i) => i.method === method && i.url === url && method === "PUT");
  const item = { id: crypto.randomUUID(), method, url, body, tries: 0 };
  if (idx >= 0) items[idx] = item; else items.push(item);
  save(items);
  return flush();
}
```

1. Jeder Schreibvorgang landet **zuerst** in einer Warteschlange in `localStorage`
   (überlebt Neuladen und App-Neustart).
2. `flush()` arbeitet sie **in Reihenfolge** ab. Die Reihenfolge ist wichtig: „Satz speichern"
   muss vor „Einheit abschließen" beim Server ankommen.
3. **Zusammenfassen:** Wird derselbe Satz zweimal bearbeitet, wird der alte PUT ersetzt.
   Das geht nur, weil PUT idempotent ist (gleiche URL, gleicher Satz).
4. Fehlerbehandlung unterscheidet:
   - **Netzwerk-/Serverfehler (5xx)** → später nochmal versuchen.
   - **Dauerhafte Fehler (4xx, z. B. Validierung)** → verwerfen und Nutzer informieren
     (sonst blockiert ein kaputter Eintrag die Schlange für immer).
5. Neue Versuche bei: `online`-Event, App wieder sichtbar, alle 20 s.

### 14.3 Lokaler Zustand des Workouts

`store.ts` speichert das komplette laufende Workout (`ActiveWorkout`) in `localStorage`:
Vorgabe, geloggte Sätze, Entwürfe, gewählte Varianten, Pausenende. Wenn das Handy die App
beendet (passiert auf Android häufig), geht beim Wiederöffnen nichts verloren.

### 14.4 Warum muss `autoreg.ts` im Frontend existieren?

Weil das nächste Gewicht **sofort** nach dem Satz angezeigt werden soll – auch offline. Der
Server rechnet beim Abschluss alles noch einmal „offiziell" (Kalman-Update). Logik doppelt zu
haben ist ein Risiko (Kap. 12.4 zeigt, wie man es beherrscht).

### 14.5 Erkenntnis

> Offline-Fähigkeit muss man **von Anfang an** einplanen: Client-IDs (UUID), idempotente
> Endpunkte, geordnete Warteschlange, lokaler Zustand. Nachträglich einbauen ist sehr schwer.

---

## 15. Der Workout-Screen

Datei: `frontend/src/views/Workout.tsx` – die komplexeste Komponente. Hier ein paar Muster.

### 15.1 Unveränderliche Updates

```tsx
const update = (fn: (x: ActiveWorkout) => void) => {
  const next: ActiveWorkout = structuredClone(a);   // tiefe Kopie
  fn(next);                                         // Kopie verändern
  saveActive(next);                                 // persistieren
  setA(next);                                       // neu rendern
};

update((x) => { x.logged[key] = row; });
```

Preact erkennt Änderungen am **Objekt-Wechsel**. Würde man `a` direkt verändern und
`setA(a)` aufrufen, wäre es dasselbe Objekt → kein Neu-Rendern. `structuredClone` + Mutation
der Kopie ist ein einfacher, gut lesbarer Weg. (Bibliotheken wie Immer machen dasselbe eleganter.)

Gleichzeitig ist `update` der **eine** Ort, an dem gespeichert wird. Man kann nicht vergessen,
`saveActive` aufzurufen.

### 15.2 Abgeleiteter Zustand

```tsx
const blockDone = (b: Block) => b.sets.every((s, i) => s.type === "warmup" || a.logged[k(b.key, i)]);
const doneCount = p.blocks.filter(blockDone).length;
```

„Ist der Block fertig?" wird **berechnet**, nicht gespeichert. Faustregel: Speichere so wenig
wie möglich; alles, was sich aus anderem Zustand ableiten lässt, berechne. Sonst können zwei
Wahrheiten auseinanderlaufen.

### 15.3 Werte-Priorität beim Anzeigen

```tsx
const v: Draft = {
  load: logged?.load_kg ?? draft?.load ?? s.load ?? (b.kind === "loaded" ? prevLoad : null),
  ...
};
```

Der `??`-Operator (*nullish coalescing*) nimmt den ersten Wert, der nicht `null`/`undefined`
ist: erst das Geloggte, dann ein Entwurf (inkl. Autoregulations-Vorschlag), dann die Vorgabe,
dann das Gewicht des vorigen Satzes. Eine Zeile, die eine ganze Prioritätenliste ausdrückt.

### 15.4 Supersätze steuern

Nach einem Satz in Block A1 springt die App zu A2 (Partner mit gleichem `superset`-Buchstaben)
mit nur 20 s Pause, danach zurück zu A1 mit voller Pause. Das ist eine kleine
Zustandsmaschine in `logSet()`. **UX-Logik gehört oft genau dorthin, wo das Ereignis passiert.**

### 15.5 Browser-APIs für gute UX

- `navigator.vibrate([120, 80, 120])` – Vibration am Pausenende.
- `AudioContext` + Oszillator – Piepton ohne Audiodatei.
- `navigator.wakeLock.request("screen")` – Bildschirm bleibt beim Training an.

Alle in `try/catch`, weil nicht jeder Browser sie kann (iOS z. B. kein Vibrate).
**Progressive Enhancement:** Die App funktioniert ohne, ist aber mit besser.

---

## 16. Design-System & Diagramme

### 16.1 CSS Custom Properties

```css
:root {
  --bg: #0b0910;
  --surface: #15111c;
  --purple: #8b5cf6;
  --red-deep: #9f1239;
  --grad: linear-gradient(135deg, #6d28d9 0%, #9f1239 100%);
  --tap: 48px;
}
.btn { min-height: var(--tap); background: var(--surface-2); }
```

Alle Farben und Maße als **Variablen** an einer Stelle. Theme ändern = 10 Zeilen ändern. Das
ist der Kern jedes Design-Systems.

Bewusste Entscheidungen:
- **Mindestgröße 48 px** für alles Antippbare (Android/Apple-Richtlinien; verschwitzte Finger im Gym).
- **Dunkle Flächen in Stufen** (`--bg` → `--surface` → `--surface-2` → `--surface-3`) statt
  Schatten – in dunklen Themes funktioniert Tiefe über Helligkeit.
- `env(safe-area-inset-bottom)` – Platz für die Gestenleiste am iPhone.
- `font-variant-numeric: tabular-nums` – Ziffern gleich breit, Timer „zittern" nicht.
- `@media (prefers-reduced-motion)` – Animationen aus, wenn der Nutzer das im System will.

### 16.2 Utility-Klassen

`.row`, `.stack`, `.grow`, `.muted` – kleine, wiederverwendbare Klassen für Layout. Das ist
eine Mini-Version dessen, was Tailwind CSS im großen Stil macht.

### 16.3 Ein Liniendiagramm selbst bauen

`components/ui.tsx` → `LineChart`. Ein Diagramm ist im Kern **Koordinatentransformation**:
Datenwerte → Pixel.

```tsx
const x = (d: string) => PL + ((+new Date(d) - t0) / (t1 - t0)) * (W - PL - PR);
const y = (v: number) => PT + (1 - (v - y0) / (y1 - y0)) * (height - PT - PB);
```

- `(v - y0) / (y1 - y0)` normiert einen Wert auf 0…1.
- `1 - …` dreht die Achse um (in SVG wächst y nach **unten**).
- `PL, PR, PT, PB` sind Ränder für Achsenbeschriftung.

Die Linie ist ein SVG-Pfad: `M x1,y1 L x2,y2 L x3,y3 …` (M = move to, L = line to).
Das Unsicherheitsband ist ein geschlossener Pfad: obere Kante hin, untere Kante rückwärts, `Z`.

**„Schöne" Achsenwerte** (`niceTicks`): Statt 83,7 / 91,2 / 98,7 will man 80 / 90 / 100. Man
nimmt die Größenordnung (`10 ** floor(log10(span/n))`) und wählt den kleinsten Schritt aus
1, 2, 2,5, 5, 10 × Größenordnung, der zu höchstens n+1 Ticks führt.

**Interaktion:** Bei Fingerbewegung wird der nächstgelegene Datumspunkt gesucht und oben als
Text angezeigt (statt eines Tooltips, der unter dem Finger verschwinden würde).

**Farben** wurden mit einem Validator auf Farbenblindheit (CVD) und Kontrast gegen den
dunklen Hintergrund geprüft. Lila `#9b7cf0` und Rot `#f43f5e` sind auch für Menschen mit
Rot-Grün-Schwäche unterscheidbar. Bei zwei Reihen gibt es eine Legende und unterschiedliche
Formen (Punkte vs. Linie), damit Farbe nicht das einzige Unterscheidungsmerkmal ist.

---

## 17. PWA: Manifest & Service Worker

### 17.1 Was macht eine Web-App zur „App"?

Drei Dinge:
1. **HTTPS** (oder `localhost`).
2. **Web-App-Manifest** (`public/manifest.webmanifest`): Name, Icons, Farben,
   `"display": "standalone"` (ohne Browser-Leiste).
3. **Service Worker** (`public/sw.js`): ein Skript, das zwischen App und Netzwerk sitzt.

Dann bietet der Browser „Zum Startbildschirm hinzufügen" an.

**Maskable Icon:** Android schneidet Icons in Kreise/Formen zu. Das „maskable" Icon hat
deshalb 12 % Rand, damit nichts Wichtiges abgeschnitten wird.

### 17.2 Caching-Strategien im Service Worker

```js
self.addEventListener("fetch", (e) => {
  if (url.pathname.startsWith("/api/")) return;          // 1. API: nie cachen
  if (req.mode === "navigate") { /* network-first */ }   // 2. index.html
  if (url.pathname.startsWith("/assets/")) { /* cache-first */ }  // 3. JS/CSS
});
```

| Ressource | Strategie | Warum |
|---|---|---|
| `/api/*` | gar nicht | private Daten; die App hat ihre eigene Offline-Logik |
| `index.html` | **network-first**, Fallback Cache | immer die neueste Version, offline die letzte |
| `/assets/*` | **cache-first** | Dateinamen enthalten einen Hash → ändern sich nie |

Diese Kombination löst das berüchtigte „Nutzer sieht ewig die alte Version"-Problem vieler PWAs:
Neue `index.html` → verweist auf neue Asset-Hashes → werden geladen.

**Lebenszyklus:** `install` (Dateien vorab cachen) → `activate` (alte Caches löschen) → `fetch`.
`skipWaiting()` + `clients.claim()` lassen den neuen Service Worker sofort übernehmen.

### 17.3 Secure Context

Manche APIs (`crypto.randomUUID`, Service Worker, Wake Lock) gibt es nur auf HTTPS oder
`localhost`. Deshalb läuft die App im LAN per `http://192.168.x.y` **nicht** vollständig –
man braucht HTTPS (Tunnel/Tailscale) oder `localhost`.

---

## 18. Docker & Deployment

### 18.1 Multi-Stage-Dockerfile

```dockerfile
FROM node:22-alpine AS web          # Stufe 1: Frontend bauen
RUN npm ci && npm run build && npx vitest run

FROM python:3.12-slim AS app        # Stufe 2: schlankes Laufzeit-Image
COPY backend/app ./app
COPY --from=web /web/dist ./static  # nur das Ergebnis übernehmen
USER mfp
```

Node.js wird nur zum **Bauen** gebraucht. Im fertigen Image ist es nicht enthalten → kleiner,
weniger Angriffsfläche. Die Tests laufen beim Bauen mit; schlagen sie fehl, entsteht kein Image.

`npm ci` statt `npm install`: installiert **exakt** die Versionen aus `package-lock.json`.
Reproduzierbare Builds sind die Grundlage von Supply-Chain-Sicherheit.

**Reihenfolge für Caching:** Erst `package.json` kopieren und installieren, *dann* den Code.
Docker cacht jede Schicht; ändert sich nur Code, muss `npm ci` nicht neu laufen.

### 18.2 Container härten (docker-compose.yml)

```yaml
user: 10001 (im Dockerfile)   # nicht root
read_only: true               # Dateisystem schreibgeschützt (außer /data, /tmp)
cap_drop: [ALL]               # keine Linux-Sonderrechte
security_opt: ["no-new-privileges:true"]
mem_limit: 512m
networks: [internal]          # internal: true → kein Internetzugang
```

Jede Zeile verkleinert, was ein Angreifer nach einer erfolgreichen Lücke tun könnte. Das
Prinzip heißt **Least Privilege**: Jede Komponente bekommt genau die Rechte, die sie braucht.

### 18.3 Tunnel: Warum überhaupt?

Ein Mobilfunkrouter hat meist keine öffentliche IPv4-Adresse (**CGNAT**: viele Kunden teilen
sich eine). Von außen kann niemand eine Verbindung *zu* dir aufbauen. Ein Tunnel dreht die
Richtung um: Der Pi baut eine **ausgehende** Verbindung zu Cloudflare/Tailscale auf, und
Anfragen kommen über diese bestehende Verbindung zurück. Nebeneffekt: Am Router ist kein Port
offen – sicherer als klassische Portfreigabe.

### 18.4 Backups richtig machen

Eine SQLite-Datei im laufenden Betrieb einfach zu kopieren kann eine **kaputte** Kopie ergeben
(mitten in einem Schreibvorgang; WAL-Datei nicht dabei). Richtig ist die **Backup-API**:

```python
src = sqlite3.connect("/data/myfintesspal.sqlite3")
dst = sqlite3.connect(p)
src.backup(dst)
```

`deploy/backup.sh` macht das, prüft die Kopie mit `PRAGMA integrity_check`, komprimiert,
verschlüsselt optional mit `age`, löscht Backups älter als 30 Tage. Ein `systemd`-Timer
führt es täglich aus.

> **Ein Backup, dessen Wiederherstellung du nie getestet hast, ist kein Backup.**
> Probiere `deploy/restore.sh` einmal aus.

---

## 19. Debugging-Geschichten

Die wertvollsten Lektionen kommen aus Fehlern. Hier die echten Bugs aus der Entstehung – mit
der Methode, wie sie gefunden wurden.

### Bug #1: SQLite und Threads

**Symptom:** Alle Unit- und API-Tests grün. Im echten Browser: Nach „Einheit abschließen" kam
„Offline gespeichert", obwohl der Server lief.

**Vorgehen:**
1. Hypothese „Netzwerk" → Outbox-Inhalt ausgeben: Einträge hatten `tries: 0` – wurden also
   gar nicht erst versucht (→ das war Bug #2).
2. Server-Log lesen: `sqlite3.ProgrammingError: SQLite objects created in a thread can only be used in that same thread.`

**Ursache:** FastAPI führt normale (nicht-`async`) Funktionen in einem **Threadpool** aus. Die
Dependency `get_conn` (öffnet Verbindung) und der Endpunkt (nutzt sie) können in
**verschiedenen** Threads laufen. Python's `sqlite3` verbietet das standardmäßig.

**Fix:** `check_same_thread=False`. Sicher, weil jede Verbindung nur zu genau einem Request
gehört und nie *gleichzeitig* benutzt wird – nur nacheinander von verschiedenen Threads.

**Lektion:** Tests mit `TestClient` liefen zufällig im selben Thread und haben den Fehler
verdeckt. **Teste auch unter realen Bedingungen** (echter Server, echter Browser).

### Bug #2: Die Outbox, die sich selbst blockiert

**Symptom:** Outbox-Einträge wurden nie gesendet.

**Ursprünglicher Code:**

```ts
flushing = (async () => {
  try {
    if (!items.length) return;    // ← leer? sofort fertig
    ...
  } finally {
    flushing = null;
  }
})();
```

**Ursache:** Eine `async`-Funktion läuft **synchron** bis zum ersten `await`. War die Outbox
leer, lief die Funktion komplett durch – inklusive `finally { flushing = null }` – **bevor**
die äußere Zuweisung `flushing = …` passierte. Danach stand in `flushing` ein bereits
erledigtes Promise, und jeder spätere `flush()`-Aufruf gab einfach dieses alte Promise zurück.
Die Outbox war für immer blockiert.

**Fix:**

```ts
flushing = drain().finally(() => { flushing = null; });
```

`.finally()`-Callbacks laufen **immer asynchron** (als Microtask), also garantiert nach der
Zuweisung.

**Lektion:** Die Reihenfolge von synchronem und asynchronem Code in JavaScript ist subtil.
Wenn ein Zustand „hängt", frage: *In welcher Reihenfolge passieren die Zuweisungen wirklich?*

### Bug #3: Runden ist nicht gleich Runden

**Problem (rechtzeitig bemerkt):** Python's `round(2.5)` ergibt **2**, JavaScripts
`Math.round(2.5)` ergibt **3**. Python nutzt „Banker's Rounding" (auf die gerade Zahl), JS
rundet „half up". Bei 82,5 kg / 2,5 = 33 kein Problem, aber bei exakt halben Schritten hätten
Handy und Server unterschiedliche Gewichte vorgeschlagen.

**Fix:** Eigene Funktion in Python mit derselben Semantik wie JS:

```python
def round_half_up(x: float) -> int:
    return math.floor(x + 0.5)
```

…und der gemeinsame Fixture-Test (Kap. 12.4) sichert das dauerhaft ab.

**Lektion:** Wenn dieselbe Logik in zwei Sprachen existiert: Grundoperationen (Runden,
Division, Datumsrechnung, Zeitzonen) **nie** als gleich annehmen.

### Bug #4: Fehlgeschlagene Logins zählten nicht

**Problem:** Beim Login wurde bei falschem Passwort innerhalb der Transaktion der
Fehlversuchs-Zähler erhöht und dann eine `HTTPException` geworfen. Die Exception löste aber
den `ROLLBACK` der Transaktion aus → der Zähler wurde **nie gespeichert**. Die Kontosperre
hätte nie gegriffen.

**Fix:** Fehler in einer Variable merken, Transaktion normal abschließen (COMMIT), **danach**
die Exception werfen:

```python
error = None
with db.transaction(conn):
    ...
    error = (401, "Benutzername oder Passwort falsch")
if error:
    raise HTTPException(*error)
```

Der Test `test_login_lockout_and_logout` sichert das ab.

**Lektion:** Bei Transaktionen immer fragen: *Was soll bei einem Fehler gespeichert bleiben?*
Manchmal ist gerade der Fehler das, was man protokollieren muss.

### Bug #5: Abgeschnittene Zahlen im Stepper

**Symptom (nur im Screenshot sichtbar):** „80" wurde als „8(" angezeigt.

**Ursache:** Ein `<input>` hat eine **intrinsische Mindestbreite**. In einem CSS-Grid mit `1fr`
darf eine Spalte aber nicht kleiner als ihr Inhalt werden → der Inhalt quoll über.

**Fix:** `grid-template-columns: 38px minmax(0, 1fr) 38px;` und `min-width: 0` am Input.

**Lektion:** `minmax(0, 1fr)` statt `1fr` ist einer der häufigsten CSS-Grid-Fixes.
**Schau dir deine UI auf echter Handygröße an** – Tests prüfen Funktion, nicht Optik.

### Bug #6: Service Worker und `res.clone()`

Im Service Worker wurde eine Antwort zuerst zurückgegeben und **danach** (asynchron) für den
Cache geklont. Ein Response-Body kann nur einmal gelesen werden – war er schon verbraucht,
schlägt `clone()` fehl. Fix: **synchron** klonen, bevor man die Antwort zurückgibt.

### Allgemeine Debugging-Methode

1. **Reproduzieren** – zuverlässig auslösen können.
2. **Beobachten statt raten** – Logs, Netzwerk-Tab, Zustand ausgeben.
3. **Hypothese bilden und gezielt prüfen** – eine Sache auf einmal ändern.
4. **Fix + Test**, der den Fehler beim nächsten Mal fängt.
5. **Ursache verstehen**, nicht nur Symptom beseitigen.

---

## 20. Übungen

Steigende Schwierigkeit. Mach nach jeder Übung `pytest` und `npm test`.

### Übung 1: Neue Gym-Übung hinzufügen (leicht)
Füge „Front Squat" als Option für den Slot `a_squat` hinzu.
*Hinweise:* `catalog.py` → `_GYM` erweitern und in `GYM_SESSIONS["gym_a"]` bei `a_squat` in
`options` eintragen. Sonst ist nichts nötig – warum? (Antwort: Frontend liest den Katalog von
der API.)

### Übung 2: Neues Readiness-Feld (mittel)
Erfasse „Motivation" (1–5) im Check-in.
*Schritte:*
1. Neue Migration `002_readiness_motivation.sql`: `ALTER TABLE readiness ADD COLUMN motivation INTEGER;`
2. `schemas.py` → `ReadinessIn` erweitern (optional, `ge=1, le=5`).
3. `services.put_readiness` → Spalte im INSERT/UPDATE ergänzen.
4. `Today.tsx` → `ReadinessForm` um eine Zeile erweitern.
5. Test schreiben.
*Frage zum Nachdenken:* Soll Motivation in das Komposit einfließen? Was sagt die Literatur?

### Übung 3: Wochenziel für Schritte (mittel)
Zeige im Heute-Screen den 7-Tage-Durchschnitt der Schritte und ein Ziel (z. B. 8000).
*Hinweis:* Neue Abfrage in `services.body_summary` oder eigener Service; Anzeige als `.stat`.

### Übung 4: Neues Diagramm (mittel)
Zeige im Fortschritt die Taille über die Zeit.
*Hinweise:* `services.progress` um eine Serie aus `body_metrics.waist_cm` erweitern,
`types.ts` anpassen, `<LineChart>` wiederverwenden.

### Übung 5: Persönlichen RIR-Bias lernen (schwer, sehr lehrreich)
Menschen unterschätzen ihre Reserve im Mittel um ~1 Wdh. Lerne diesen Bias pro Person:
1. Bei Testsätzen (`set_type='test'`) kennt man die echte Wdh.-Zahl bis zum Versagen.
   Vergleiche sie mit der Vorhersage aus dem e1RM *vor* dem Test: `rtf_for(e1rm_vorher, last)`.
2. Speichere den gleitenden Mittelwert der Abweichung als `model_state` mit Key `rir_bias`.
3. Addiere ihn in `epley_1rm`-Aufrufen für normale Sätze zum RIR.
4. Schreibe Tests mit simulierten Daten, in denen der Bias bekannt ist – findet dein Code ihn?
*Das ist echtes Modell-Engineering:* Hypothese → Implementierung → Validierung mit Simulation.

### Übung 6: Passkeys (schwer)
Ersetze oder ergänze das Passwort durch WebAuthn/Passkeys.
*Bibliotheken:* `webauthn` (Python), `@simplewebauthn/browser`. Lies vorher die
Spezifikation auf webauthn.guide.

### Übung 7: Simulation des ganzen Systems (schwer)
Schreibe ein Skript, das einen „virtuellen Sportler" mit wahrer Kraftkurve (z. B. +0,5 %/Woche
plus Rauschen) 6 Monate durch die API trainieren lässt. Vergleiche die geschätzten mit den
wahren Werten. Wie schnell konvergiert der Kalman-Filter? Was passiert bei 2 Wochen Pause?
*Das ist die Königsdisziplin, um Algorithmen zu validieren, bevor echte Daten da sind.*

---

## 21. Glossar

| Begriff | Bedeutung |
|---|---|
| **1RM / e1RM** | Maximalgewicht für eine Wiederholung / geschätztes 1RM |
| **RIR** | Reps in Reserve – Wiederholungen, die man noch geschafft hätte |
| **RTF** | Reps to Failure – Wdh. + RIR |
| **sRPE** | Session-RPE – Anstrengung der ganzen Einheit, 1–10 |
| **Mesozyklus / Block** | Trainingsabschnitt von 4–6 Wochen |
| **Deload** | Entlastungswoche mit reduziertem Volumen |
| **API** | Schnittstelle, über die Frontend und Backend Daten austauschen |
| **ASGI** | Python-Standard für asynchrone Webserver (uvicorn implementiert ihn) |
| **Dependency Injection** | Abhängigkeiten werden von außen übergeben statt selbst erzeugt |
| **Idempotent** | Mehrfaches Ausführen hat denselben Effekt wie einmaliges |
| **Migration** | Versionierte Änderung des Datenbankschemas |
| **WAL** | Write-Ahead Log – SQLite-Modus für parallele Lese-/Schreibzugriffe |
| **Hash / Salt** | Einweg-Fingerabdruck / Zufallswert, der gleiche Passwörter unterschiedlich hasht |
| **CSRF / XSS** | Fremde Seite löst Aktion aus / eingeschleustes Skript |
| **CSP** | Content Security Policy – Browser-Regeln, woher Inhalte geladen werden dürfen |
| **CORS** | Regeln, ob fremde Seiten per JavaScript auf eine API zugreifen dürfen |
| **IDOR** | Zugriff auf fremde Objekte durch Erraten/Ändern von IDs |
| **PWA** | Progressive Web App – Website, die sich wie eine App installieren lässt |
| **Service Worker** | Skript zwischen App und Netzwerk (Caching, offline) |
| **SPA** | Single-Page-App – eine HTML-Seite, Navigation per JavaScript |
| **Hook** | Funktion in React/Preact für Zustand/Effekte (`useState`, `useEffect`) |
| **Kalman-Filter** | Verfahren, um verrauschte Messungen mit Unsicherheit optimal zu kombinieren |
| **EWMA** | Exponentiell gewichteter gleitender Mittelwert |
| **z-Wert** | Abstand vom Mittelwert in Standardabweichungen |
| **Hysterese** | Unterschiedliche Schwellen für Hin- und Rückweg, verhindert Flattern |
| **CGNAT** | Viele Kunden teilen sich eine öffentliche IP – keine eingehenden Verbindungen |
| **CI** | Continuous Integration – automatische Tests bei jedem Push |
| **Least Privilege** | Jede Komponente bekommt nur die minimal nötigen Rechte |

---

## 22. Weiterlernen

**Python & Backend**
- FastAPI-Tutorial (fastapi.tiangolo.com/tutorial) – offiziell, exzellent, Schritt für Schritt.
- „Python Testing with pytest" (Brian Okken).
- SQLite-Doku zu WAL & Backup (sqlite.org/wal.html, sqlite.org/backup.html).
- SQL üben: sqlbolt.com, „SQL for Data Analysis" (Cathy Tanimura).

**Frontend**
- react.dev/learn – die offizielle React-Doku (gilt auch für Preact). Besonders: „Thinking in React".
- TypeScript Handbook (typescriptlang.org/docs).
- web.dev/learn/pwa – PWAs von Google, sehr praxisnah.
- „Every Layout" (every-layout.dev) – modernes CSS-Layout verstehen.

**Sicherheit**
- OWASP Top 10 und OWASP Cheat Sheet Series (cheatsheetseries.owasp.org) – u. a.
  „Password Storage", „Session Management", „CSRF Prevention".
- portswigger.net/web-security – kostenlose Web-Security-Academy mit Übungslabs.

**Algorithmen & Data Science**
- „Kalman and Bayesian Filters in Python" (Roger Labbe, kostenlos auf GitHub) – mit Jupyter-Notebooks.
- „Python for Data Analysis" (Wes McKinney, Autor von pandas).
- „Statistical Rethinking" (Richard McElreath) – Bayes'sches Denken, passt perfekt zum Kalman-Gedanken.

**Deployment**
- Docker-Doku „Get started" und „Best practices for writing Dockerfiles".
- Tailscale- und Cloudflare-Tunnel-Dokumentation.

**Arbeitsweise**
- „The Pragmatic Programmer" (Hunt & Thomas) – zeitlose Grundhaltung.
- Kleine Projekte fertig machen > große Projekte anfangen. Baue dieses Projekt weiter
  (Kap. 20) – das ist der schnellste Weg, wirklich zu lernen.

---

*Viel Erfolg beim Lernen – und beim Training. 💪*
