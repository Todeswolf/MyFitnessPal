import { useEffect, useState } from "preact/hooks";
import { fmtDate, fmtNum } from "../components/ui";
import { api, cacheGet, cacheSet } from "../lib/api";
import type { Today, Workout } from "../lib/types";
import { TYPE_INFO, startWorkout } from "./Today";

const WD = ["Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag", "Sonntag"];
const GROUP = { lower: "Beine/Hüfte", push: "Drücken", pull: "Ziehen", core: "Rumpf" } as Record<string, string>;

export function PlanView() {
  const [t, setT] = useState<Today | null>(cacheGet("today"));
  const [hist, setHist] = useState<any[]>(cacheGet("history") ?? []);
  const [detail, setDetail] = useState<Workout | null>(null);
  useEffect(() => {
    api<Today>("GET", "/api/today").then((x) => { setT(x); cacheSet("today", x); }).catch(() => {});
    api<any[]>("GET", "/api/workouts?limit=40").then((x) => { setHist(x); cacheSet("history", x); }).catch(() => {});
  }, []);
  if (!t) return <p class="muted">Lade…</p>;
  const m = t.mesocycle;
  const types = t.workout_types;
  const weekPct = Math.min(100, ((m.week - 1) / 5) * 100);

  return (
    <div class="stack lg">
      <h1>Plan</h1>
      <div class="card stack">
        <div class="row between">
          <h2>Block {m.index}</h2>
          <span class={`badge ${m.status === "benchmark" ? "red" : "purple"}`}>{m.status === "benchmark" ? "Testwoche" : `Woche ${m.week}`}</span>
        </div>
        <p class="muted small">Seit {fmtDate(m.start_date, { day: "numeric", month: "long" })}. Ein Block dauert 4–6 Wochen – die App entscheidet ab Woche 4 anhand deiner Erholung und deines Fortschritts, wann getestet wird.</p>
        <div class="progress-track"><div class="progress-fill" style={{ width: `${m.status === "benchmark" ? 100 : weekPct}%` }} /></div>
        <div class="row between tiny faint"><span>Woche 1</span><span>4</span><span>5</span><span>6 · Test</span></div>
        {m.last_decision && <p class="small">🧭 {m.last_decision.reason}</p>}
        {Object.values(m.volume_adj).some((v) => v !== 0) && (
          <p class="small muted">Volumen-Anpassung: {Object.entries(m.volume_adj).filter(([, v]) => v).map(([g, v]) => `${GROUP[g] ?? g} ${v > 0 ? "+" : ""}${v} Satz`).join(", ")}</p>
        )}
        <details class="disclosure">
          <summary class="small">Wie funktioniert die Steuerung?</summary>
          <ul class="cues" style={{ marginTop: "8px" }}>
            <li>Die Reserve (RIR) sinkt über den Block von 3 auf 1 – die Intensität steigt.</li>
            <li>Gewichte kommen aus deinem geschätzten 1RM; jede Einheit aktualisiert es (Kalman-Filter).</li>
            <li>Tägliche Bereitschaft passt Sätze und Reserve an.</li>
            <li>Testwoche: halbes Volumen + Tests → nächster Block wird neu kalibriert.</li>
          </ul>
        </details>
      </div>

      <div class="card stack">
        <h2>Diese Woche</h2>
        {t.week.map((d, i) => {
          const done = d.done[0];
          const typ = done?.type ?? d.planned;
          const isToday = d.date === t.date;
          return (
            <div class="list-item">
              <div style={{ width: "92px" }}>
                <p class={isToday ? "" : "muted"} style={{ fontWeight: isToday ? 700 : 400 }}>{WD[i]}</p>
                <p class="tiny faint">{fmtDate(d.date)}</p>
              </div>
              <div class="grow">
                <p>{typ ? types[typ] : d.kind === "rest" ? "Ruhetag" : "—"}</p>
                {typ && <p class="tiny faint">{TYPE_INFO[typ]?.min}</p>}
              </div>
              {done ? <span class="badge" style={{ color: "var(--ok)" }}>✓</span>
                : isToday && typ ? <button class="btn sm primary" onClick={() => startWorkout(typ)}>Start</button> : null}
            </div>
          );
        })}
      </div>

      <div class="card stack">
        <h2>Verlauf</h2>
        {hist.length === 0 && <p class="muted small">Noch keine Einheiten.</p>}
        {hist.map((h) => (
          <button class="list-item" style={{ background: "none", border: 0, borderBottom: "1px solid var(--border)", textAlign: "left", cursor: "pointer", width: "100%" }}
            onClick={() => api<Workout>("GET", `/api/workouts/${h.id}`).then(setDetail)}>
            <div class="grow">
              <p>{types[h.type] ?? h.type}</p>
              <p class="tiny faint">{fmtDate(h.date, { weekday: "short", day: "2-digit", month: "2-digit" })} · {h.status === "done" ? `RPE ${fmtNum(h.session_rpe)} · ${fmtNum(h.duration_min, 0)} min` : h.status === "abandoned" ? "abgebrochen" : "läuft"}</p>
            </div>
            {h.readiness_class && <span class={`dot ${h.readiness_class}`} />}
          </button>
        ))}
      </div>

      {detail && (
        <div class="sheet-backdrop" onClick={(e) => e.target === e.currentTarget && setDetail(null)}>
          <div class="sheet stack" role="dialog" aria-modal="true" aria-label="Einheit">
            <div class="row between"><h2>{detail.prescription.title}</h2><button class="btn sm" onClick={() => setDetail(null)}>Schließen</button></div>
            <p class="muted small">{fmtDate(detail.date, { weekday: "long", day: "numeric", month: "long" })}</p>
            <table class="data">
              <thead><tr><th>Übung</th><th>Satz</th><th>Ist</th><th>Soll</th></tr></thead>
              <tbody>
                {detail.sets.map((s) => (
                  <tr>
                    <td>{s.exercise_id.replace(/_/g, " ")}</td>
                    <td>{s.set_type === "warmup" ? "W" : s.set_index + 1}</td>
                    <td>{s.load_kg ? `${fmtNum(s.load_kg, 2)}kg × ` : ""}{s.reps ?? ""}{s.rir != null ? ` @${s.rir}` : ""}{s.seconds ? `${Math.round(s.seconds)}s` : ""}{s.rounds ? `${s.rounds} R.` : ""}{s.distance_m ? ` ${fmtNum(s.distance_m, 0)} m` : ""}</td>
                    <td class="faint">{s.target_load_kg ? `${fmtNum(s.target_load_kg, 2)}kg × ` : ""}{s.target_reps ?? ""}{s.target_rir != null ? ` @${s.target_rir}` : ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {detail.result?.changes?.length ? (
              <div class="stack">{detail.result.changes.map((c) => <p class="small">{c.label}: <strong>{fmtNum(c.after)} {c.unit}</strong></p>)}</div>
            ) : null}
          </div>
        </div>
      )}
    </div>
  );
}
