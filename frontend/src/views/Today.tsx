import { useEffect, useState } from "preact/hooks";
import { navigate } from "../App";
import { Icon, Seg, Stepper, fmtDate, fmtNum, toast } from "../components/ui";
import { ApiError, api, cacheGet, cacheSet, finishedWorkouts, lastBackup } from "../lib/api";
import { fromServer, loadActive, saveActive } from "../lib/store";
import type { Today, Workout } from "../lib/types";

export const TYPE_INFO: Record<string, { short: string; desc: string; cls: string; min: string }> = {
  gym_a: { short: "A", desc: "Kniebeuge, Bankdrücken, Rudern, Hüftstreckung, Rumpf", cls: "gym", min: "55–65 min" },
  gym_b: { short: "B", desc: "Kreuzheben, Schulterdrücken, Latzug, einbeinig, Rumpf", cls: "gym", min: "55–65 min" },
  home_strength: { short: "K", desc: "Körpergewicht in Supersätzen: Drücken/Ziehen, Beine/Hüfte, Rumpf", cls: "home", min: "25–35 min" },
  hiit: { short: "I", desc: "Kurze, harte Intervalle ohne Geräte", cls: "cardio", min: "15–25 min" },
  zone2: { short: "Z", desc: "Locker draußen: zügig gehen, joggen oder Rad", cls: "cardio", min: "25–60 min" },
  recovery: { short: "E", desc: "Lockerer Spaziergang + 10 min Mobility", cls: "home", min: "30–35 min" },
  bench_gym_a: { short: "T", desc: "Testsätze Kniebeuge & Bankdrücken + leichtes Restprogramm", cls: "bench", min: "50 min" },
  bench_gym_b: { short: "T", desc: "Testsätze Kreuzheben, Schulterdrücken, Latzug", cls: "bench", min: "50 min" },
  bench_home: { short: "T", desc: "Max-Wiederholungen je Muster + Plank-Test", cls: "bench", min: "20 min" },
  bench_cardio: { short: "T", desc: "Cooper-Test (12 min) oder 2-km-Gehtest", cls: "bench", min: "25 min" },
};

const WD = ["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"];

export async function startWorkout(type: string) {
  try {
    const w = await api<Workout>("POST", "/api/workouts", { type });
    saveActive(fromServer(w));
    navigate("workout");
  } catch (e) {
    if (e instanceof ApiError && e.status === 409 && e.data?.workout_id) {
      const w = await api<Workout>("GET", `/api/workouts/${e.data.workout_id}`);
      const local = loadActive();
      saveActive(local && local.workout.id === w.id ? local : fromServer(w));
      toast("Laufende Einheit fortgesetzt");
      navigate("workout");
    } else {
      toast((e as Error).message);
    }
  }
}

export function TodayView() {
  const [t, setT] = useState<Today | null>(cacheGet("today"));
  const [editReady, setEditReady] = useState(false);
  const [backupDue, setBackupDue] = useState(false);
  const load = () => api<Today>("GET", "/api/today").then((x) => { setT(x); cacheSet("today", x); }).catch(() => {});
  useEffect(() => {
    void load();
    // Remind about a backup when there is training data and the last backup is older than 7 days.
    void Promise.all([lastBackup(), finishedWorkouts()]).then(([last, n]) =>
      setBackupDue(n > 0 && (!last || Date.now() - Date.parse(last) > 7 * 86_400_000)));
  }, []);
  if (!t) return <p class="muted">Lade…</p>;

  const m = t.mesocycle;
  const active = loadActive();
  const sug = t.suggestion;
  const types = t.workout_types;
  const readinessMissing = !t.readiness || editReady;

  return (
    <div class="stack lg">
      <div class="topbar" style={{ marginBottom: 0 }}>
        <div>
          <p class="muted small">{fmtDate(t.date, { weekday: "long", day: "numeric", month: "long" })}</p>
          <h1>Heute</h1>
        </div>
        <span class={`badge ${m.status === "benchmark" ? "red" : "purple"}`}>
          {m.status === "benchmark" ? `Block ${m.index} · Testwoche` : `Block ${m.index} · Woche ${m.week}`}
        </span>
      </div>

      {active && active.workout.status === "in_progress" && (
        <button class="card row" style={{ textAlign: "left", cursor: "pointer", borderColor: "var(--purple)" }} onClick={() => navigate("workout")}>
          <span class="dot" style={{ background: "var(--series-1)" }} />
          <div class="grow"><h3>{active.workout.prescription.title}</h3><p class="muted small">Läuft – tippen zum Fortsetzen</p></div>
          <Icon name="play" />
        </button>
      )}

      {backupDue && (
        <button class="card row" style={{ textAlign: "left", cursor: "pointer", borderColor: "var(--red)" }} onClick={() => navigate("settings")}>
          <Icon name="cloud" />
          <div class="grow"><h3>Backup fällig</h3><p class="muted small">Deine Daten liegen nur auf diesem Handy. Tippen, um sie zu sichern.</p></div>
        </button>
      )}

      {readinessMissing
        ? <ReadinessForm date={t.date} initial={t.readiness} onSaved={() => { setEditReady(false); void load(); }} />
        : (
          <div class="card row">
            <span class={`dot ${t.readiness!.class}`} />
            <div class="grow">
              <h3>Bereitschaft: {{ green: "gut", yellow: "mittel", red: "niedrig" }[t.readiness!.class]}</h3>
              <p class="muted small">{{ green: "Training wie geplant.", yellow: "Plan wird leicht reduziert.", red: "Erholung empfohlen." }[t.readiness!.class]}</p>
            </div>
            <button class="btn sm ghost" onClick={() => setEditReady(true)}>Ändern</button>
          </div>
        )}

      {m.status === "benchmark" && (
        <div class="card stack" style={{ borderColor: "var(--red-deep)" }}>
          <div class="row between"><h2>Testwoche</h2><span class="badge red">{m.bench_done.length}/4</span></div>
          <p class="muted small">{m.last_decision?.reason}. Diese Woche misst die App deinen Stand und kalibriert den nächsten Block. Restliche Einheiten sind Entlastung.</p>
          <div class="chips">
            {["bench_gym_a", "bench_gym_b", "bench_home", "bench_cardio"].map((b) => (
              <span class={`badge ${m.bench_done.includes(b) ? "" : "purple"}`}>{m.bench_done.includes(b) ? "✓ " : ""}{types[b].replace("Benchmark ", "")}</span>
            ))}
          </div>
        </div>
      )}

      {sug ? (
        <div class="card hero stack">
          <div class="row between">
            <span class="badge glass">{t.readiness?.class === "red" && sug === "recovery" ? "Angepasst" : "Vorschlag"}</span>
            <span class="small muted">{TYPE_INFO[sug]?.min}</span>
          </div>
          <h2 style={{ fontSize: "1.5rem" }}>{types[sug]}</h2>
          <p class="muted">{TYPE_INFO[sug]?.desc}</p>
          <button class="btn white lg block" onClick={() => startWorkout(sug)}><Icon name="play" size={20} /> Training starten</button>
        </div>
      ) : (
        <div class="card stack">
          <h2>Ruhetag</h2>
          <p class="muted">Erholung ist Teil des Plans. Ein Spaziergang mit der Familie zählt trotzdem für deine Schritte.</p>
        </div>
      )}

      <div class="stack">
        <span class="section-label">Stattdessen</span>
        <div class="chips">
          {t.alternatives.filter((a) => a !== sug).map((a) => (
            <button class="chip" onClick={() => startWorkout(a)}>{types[a]}</button>
          ))}
        </div>
      </div>

      <div class="stack">
        <span class="section-label">Diese Woche</span>
        <div class="week">
          {t.week.map((d, i) => {
            const done = d.done.length > 0;
            const typ = done ? d.done[0].type : d.planned;
            const info = typ ? TYPE_INFO[typ] : null;
            return (
              <div class={`day ${d.date === t.date ? "today" : ""}`} title={typ ? types[typ] : "Ruhe"}>
                <span>{WD[i]}</span>
                <span class={`pip ${done ? "done" : info?.cls ?? ""}`}>{done ? "✓" : info?.short ?? "·"}</span>
              </div>
            );
          })}
        </div>
      </div>

      <BodyCard date={t.date} body={t.body} onSaved={load} />
    </div>
  );
}

function ReadinessForm({ date, initial, onSaved }: { date: string; initial: Today["readiness"]; onSaved: () => void }) {
  const [v, setV] = useState({
    sleep_quality: initial?.sleep_quality ?? 0, energy: initial?.energy ?? 0,
    soreness: initial?.soreness ?? 0, stress: initial?.stress ?? 0,
  });
  const [sleepH, setSleepH] = useState<number | null>(null);
  const [steps, setSteps] = useState<number | null>(initial?.steps ?? null);
  const scale = (lo: string, hi: string) => [1, 2, 3, 4, 5].map((n) => ({ v: n, l: n === 1 ? `1 ${lo}` : n === 5 ? `5 ${hi}` : String(n) }));
  const rows: [keyof typeof v, string, string, string][] = [
    ["sleep_quality", "Schlafqualität", "😴", "🌟"],
    ["energy", "Energie", "🪫", "⚡"],
    ["soreness", "Muskelkater", "–", "‼"],
    ["stress", "Stress", "😌", "🤯"],
  ];
  const complete = Object.values(v).every((x) => x > 0);
  const save = async () => {
    try {
      const r = await api("PUT", `/api/readiness/${date}`, { ...v, sleep_hours: sleepH, steps });
      toast(r.advice);
      onSaved();
    } catch (e) { toast((e as Error).message); }
  };
  return (
    <div class="card stack">
      <div class="card-title"><h2>Wie geht's dir heute?</h2><span class="tiny faint">30 Sek.</span></div>
      {rows.map(([k, label, lo, hi]) => (
        <div class="stack" style={{ gap: "6px" }}>
          <span class="small muted">{label}</span>
          <Seg label={label} value={v[k]} options={scale(lo, hi)} onChange={(n) => setV({ ...v, [k]: n })} />
        </div>
      ))}
      <details class="disclosure">
        <summary class="small muted">Optional: Schlafdauer & Schritte gestern</summary>
        <div class="row" style={{ marginTop: "10px" }}>
          <div class="grow"><Stepper label="Schlaf (h)" value={sleepH} step={0.5} max={16} decimals={1} onChange={setSleepH} /></div>
          <div class="grow"><Stepper label="Schritte" value={steps} step={500} max={100000} onChange={setSteps} /></div>
        </div>
      </details>
      <button class="btn primary block" disabled={!complete} onClick={save}>Speichern</button>
    </div>
  );
}

function BodyCard({ date, body, onSaved }: { date: string; body: Today["body"]; onSaved: () => void }) {
  const [w, setW] = useState<number | null>(body.latest?.weight_kg ?? null);
  const [waist, setWaist] = useState<number | null>(null);
  const loggedToday = body.latest?.date === date;
  const save = async () => {
    try {
      await api("PUT", `/api/body/${date}`, { weight_kg: w, waist_cm: waist });
      toast("Gespeichert");
      onSaved();
    } catch (e) { toast((e as Error).message); }
  };
  const rate = body.rate_kg_per_week;
  return (
    <div class="card stack">
      <div class="card-title"><h2>Körper</h2>{loggedToday && <span class="badge">heute erfasst</span>}</div>
      <div class="stat-grid">
        <div class="stat"><div class="v">{fmtNum(body.trend_kg)} <span class="small muted">kg</span></div><div class="l">Trendgewicht</div></div>
        <div class="stat">
          <div class={`v ${rate == null ? "" : rate <= 0 ? "delta-up" : "delta-down"}`}>{rate == null ? "–" : `${rate > 0 ? "+" : ""}${fmtNum(rate, 2)}`} <span class="small muted">kg/Wo</span></div>
          <div class="l">Tendenz (3 Wochen)</div>
        </div>
      </div>
      <p class="tiny faint">Tägliches Wiegen morgens nach dem Aufstehen; die App glättet Wasserschwankungen heraus.</p>
      <div class="row" style={{ alignItems: "flex-end" }}>
        <div class="grow"><Stepper label="Gewicht (kg)" value={w} step={0.1} min={30} max={300} decimals={1} onChange={setW} /></div>
        <div class="grow"><Stepper label="Taille (cm)" value={waist} step={0.5} min={40} max={250} decimals={1} onChange={setWaist} /></div>
      </div>
      <button class="btn block" disabled={w == null && waist == null} onClick={save}>Eintragen</button>
    </div>
  );
}
