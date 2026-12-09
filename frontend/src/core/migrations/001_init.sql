-- MyFintessPal schema v1. Long/tidy format on purpose: every set is a row,
-- every prescription is stored next to what was actually done.

CREATE TABLE users (
    id              INTEGER PRIMARY KEY,
    username        TEXT NOT NULL UNIQUE COLLATE NOCASE,
    pw_hash         TEXT NOT NULL,
    created_at      TEXT NOT NULL,
    failed_logins   INTEGER NOT NULL DEFAULT 0,
    locked_until    TEXT
);

CREATE TABLE auth_sessions (
    id              INTEGER PRIMARY KEY,
    user_id         INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash      TEXT NOT NULL UNIQUE,
    created_at      TEXT NOT NULL,
    expires_at      TEXT NOT NULL,
    last_seen_at    TEXT NOT NULL,
    user_agent      TEXT
);
CREATE INDEX idx_auth_sessions_user ON auth_sessions(user_id);

CREATE TABLE audit_log (
    id      INTEGER PRIMARY KEY,
    ts      TEXT NOT NULL,
    user_id INTEGER,
    event   TEXT NOT NULL,
    ip      TEXT,
    detail  TEXT
);

CREATE TABLE profile (
    user_id             INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    birth_year          INTEGER,
    sex                 TEXT CHECK (sex IN ('m','f')),
    height_cm           REAL,
    experience          TEXT NOT NULL DEFAULT 'beginner',
    low_impact          INTEGER NOT NULL DEFAULT 1,
    cardio_test         TEXT NOT NULL DEFAULT 'cooper',
    schedule_json       TEXT NOT NULL,
    slot_choices_json   TEXT NOT NULL,
    equipment_json      TEXT NOT NULL,
    parq_json           TEXT,
    onboarded           INTEGER NOT NULL DEFAULT 0,
    updated_at          TEXT NOT NULL
);

CREATE TABLE readiness (
    id              INTEGER PRIMARY KEY,
    user_id         INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    date            TEXT NOT NULL,
    sleep_quality   INTEGER NOT NULL,
    sleep_hours     REAL,
    energy          INTEGER NOT NULL,
    soreness        INTEGER NOT NULL,
    stress          INTEGER NOT NULL,
    resting_hr      INTEGER,
    steps           INTEGER,
    composite       REAL NOT NULL,
    class           TEXT NOT NULL,
    zscore          REAL,
    created_at      TEXT NOT NULL,
    UNIQUE (user_id, date)
);

CREATE TABLE body_metrics (
    id          INTEGER PRIMARY KEY,
    user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    date        TEXT NOT NULL,
    weight_kg   REAL,
    waist_cm    REAL,
    created_at  TEXT NOT NULL,
    UNIQUE (user_id, date)
);

CREATE TABLE mesocycles (
    id                  INTEGER PRIMARY KEY,
    user_id             INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    index_no            INTEGER NOT NULL,
    start_date          TEXT NOT NULL,
    status              TEXT NOT NULL CHECK (status IN ('active','benchmark','closed')),
    benchmark_start     TEXT,
    end_date            TEXT,
    volume_adj_json     TEXT NOT NULL DEFAULT '{}',
    decisions_json      TEXT NOT NULL DEFAULT '{}',
    summary_json        TEXT
);
CREATE INDEX idx_meso_user ON mesocycles(user_id, status);

CREATE TABLE workouts (
    id                  TEXT PRIMARY KEY,
    user_id             INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    mesocycle_id        INTEGER REFERENCES mesocycles(id),
    meso_week           INTEGER,
    date                TEXT NOT NULL,
    type                TEXT NOT NULL,
    status              TEXT NOT NULL CHECK (status IN ('in_progress','done','abandoned')),
    started_at          TEXT NOT NULL,
    finished_at         TEXT,
    readiness_class     TEXT,
    prescription_json   TEXT NOT NULL,
    session_rpe         REAL,
    duration_min        REAL,
    notes               TEXT,
    result_json         TEXT
);
CREATE INDEX idx_workouts_user_date ON workouts(user_id, date);

CREATE TABLE sets (
    id              TEXT PRIMARY KEY,
    workout_id      TEXT NOT NULL REFERENCES workouts(id) ON DELETE CASCADE,
    user_id         INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    block_key       TEXT NOT NULL,
    exercise_id     TEXT NOT NULL,
    set_index       INTEGER NOT NULL,
    set_type        TEXT NOT NULL,
    target_load_kg  REAL,
    target_reps     INTEGER,
    target_rir      REAL,
    target_seconds  INTEGER,
    load_kg         REAL,
    reps            INTEGER,
    rir             REAL,
    seconds         INTEGER,
    distance_m      REAL,
    avg_hr          INTEGER,
    rounds          INTEGER,
    bodyweight_kg   REAL,
    logged_at       TEXT NOT NULL
);
CREATE INDEX idx_sets_workout ON sets(workout_id);
CREATE INDEX idx_sets_user_ex ON sets(user_id, exercise_id);

-- Current model state, one row per key:
--   e1rm:<exercise_id> | bwcap:<family> | hold:core | hiit | zone2
CREATE TABLE model_state (
    user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    key         TEXT NOT NULL,
    value       REAL,
    variance    REAL,
    level       INTEGER,
    ref         TEXT,
    updated_at  TEXT NOT NULL,
    PRIMARY KEY (user_id, key)
);

CREATE TABLE state_history (
    id          INTEGER PRIMARY KEY,
    user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    key         TEXT NOT NULL,
    date        TEXT NOT NULL,
    value       REAL,
    variance    REAL,
    level       INTEGER,
    ref         TEXT,
    observation REAL,
    bodyweight_kg REAL,
    source      TEXT NOT NULL,
    workout_id  TEXT
);
CREATE INDEX idx_state_hist ON state_history(user_id, key, date);

CREATE TABLE benchmarks (
    id              INTEGER PRIMARY KEY,
    user_id         INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    mesocycle_id    INTEGER REFERENCES mesocycles(id),
    date            TEXT NOT NULL,
    test_id         TEXT NOT NULL,
    value           REAL NOT NULL,
    unit            TEXT NOT NULL,
    raw_json        TEXT,
    workout_id      TEXT
);
CREATE INDEX idx_bench_user ON benchmarks(user_id, test_id, date);
