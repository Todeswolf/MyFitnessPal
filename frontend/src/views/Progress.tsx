import { useEffect, useState } from "preact/hooks";
import { LineChart, fmtDate, fmtNum } from "../components/ui";
import { api, cacheGet, cacheSet } from "../lib/api";
import type { Progress } from "../lib/types";

const C1 = "var(--series-1)";
const C2 = "var(--series-2)";
const GROUP: Record<string, string> = { lower: "Beine/Hüfte", push: "Drücken", pull: "Ziehen", core: "Rumpf" };

export function ProgressView() {
  const [p, setP] = useState<Progress | null>(cacheGet("progress"));
  const [key, setKey] = useState<string | null>(null);
  useEffect(() => { api<Progress>("GET", "/api/progress").then((x) => { setP(x); cacheSet("progress", x); }).catch(() => {}); }, []);
  if (!p) return <p class="muted">Lade…</p>;

  const keys = Object.keys(p.strength);
  const sel = key && p.strength[key] ? key : keys[0];
  const s = sel ? p.strength[sel] : null;
  const first = s?.points[0]?.value, last = s?.points[s.points.length - 1]?.value;
  const vo2 = p.benchmarks.filter((b) => b.test_id === "vo2max");
  const closed = p.mesocycles.filter((m) => m.summary);

  return (
    <div class="stack lg">
      <h1>Fortschritt</h1>

      <div class="card stack">
        <div class="card-title"><h2>Kraft</h2>
          {first != null && last != null && first > 0 && (
            <span class={`badge ${last >= first ? "purple" : "red"}`}>{last >= first ? "+" : ""}{fmtNum((last / first - 1) * 100)} % seit Start</span>
          )}
        </div>
        {keys.length === 0 ? <p class="muted small">Nach deinen ersten Einheiten erscheinen hier deine Kraftkurven.</p> : (
          <>
            <select class="input" value={sel} aria-label="Übung wählen" onChange={(e) => setKey((e.target as HTMLSelectElement).value)}>
              {keys.map((k) => <option value={k}>{p.strength[k].label}</option>)}
            </select>
            <LineChart label={s!.label} unit={s!.unit.startsWith("kg") ? "kg" : "Wdh."} series={[{ name: s!.label, color: C1, points: s!.points }]} />
            <p class="tiny faint">{s!.unit.startsWith("kg")
              ? "Geschätztes 1RM. Der Schatten zeigt die Unsicherheit des Modells – sie schrumpft mit jeder Einheit."
              : "Geschätzte Maximal-Wiederholungen der Referenzübung bei deinem damaligen Körpergewicht."}</p>
          </>
        )}
      </div>

      <div class="card stack">
        <div class="card-title"><h2>Gewicht</h2>
          {p.body.rate_kg_per_week != null && <span class="badge">{p.body.rate_kg_per_week > 0 ? "+" : ""}{fmtNum(p.body.rate_kg_per_week, 2)} kg/Woche</span>}</div>
        <LineChart label="Körpergewicht" unit="kg" series={[
          { name: "Messung", color: C2, points: p.weight.raw, style: "dots" },
          { name: "Trend", color: C1, points: p.weight.trend },
        ]} />
        <p class="tiny faint">Für Fettabbau gilt ~0,5–1 % des Körpergewichts pro Woche als gut verträglich und muskelschonend.</p>
      </div>

      <div class="card stack">
        <h2>Ausdauer (VO₂max)</h2>
        {vo2.length ? (
          <LineChart label="VO2max" unit="ml/kg/min" series={[{ name: "VO₂max", color: C1, points: vo2.map((b) => ({ date: b.date, value: b.value })) }]} />
        ) : <p class="muted small">Wird in jeder Testwoche gemessen (Cooper- oder 2-km-Gehtest).</p>}
      </div>

      <div class="card stack">
        <h2>Trainingswochen</h2>
        {p.weekly.length === 0 ? <p class="muted small">Noch keine Daten.</p> : (
          <table class="data">
            <thead><tr><th>Woche ab</th><th>Einh.</th><th>Minuten</th><th>Last</th></tr></thead>
            <tbody>{[...p.weekly].reverse().map((w) => (
              <tr><td>{fmtDate(w.from_date)}</td><td>{w.sessions}</td><td>{fmtNum(w.minutes, 0)}</td><td>{fmtNum(w.load, 0)}</td></tr>
            ))}</tbody>
          </table>
        )}
        <p class="tiny faint">Last = Session-RPE × Minuten (Foster). Plötzliche Sprünge &gt; ~30 % vermeiden.</p>
      </div>

      <div class="card stack">
        <h2>Bereitschaft (90 Tage)</h2>
        {p.readiness.length ? (
          <LineChart label="Bereitschaft" unit="/5" height={140} series={[{ name: "Bereitschaft", color: C1, points: p.readiness.map((r) => ({ date: r.date, value: r.composite })) }]} />
        ) : <p class="muted small">Mach morgens den 30-Sekunden-Check-in.</p>}
      </div>

      {closed.length > 0 && (
        <div class="card stack">
          <h2>Abgeschlossene Blöcke</h2>
          {closed.reverse().map((m) => (
            <details class="disclosure">
              <summary>Block {m.index} · {fmtDate(m.start)}–{m.end ? fmtDate(m.end) : ""}</summary>
              <div class="stack" style={{ marginTop: "8px" }}>
                {Object.entries(m.summary.groups as Record<string, any>).map(([g, r]) => (
                  <div class="list-item">
                    <div class="grow"><p>{GROUP[g] ?? g}</p><p class="tiny faint">{r.reason}</p></div>
                    <span class="num">{r.progress == null ? "–" : `${r.progress >= 0 ? "+" : ""}${fmtNum(r.progress * 100)} %`}</span>
                  </div>
                ))}
                {m.summary.adherence != null && <p class="small muted">Trainingstreue: {fmtNum(m.summary.adherence * 100, 0)} %</p>}
              </div>
            </details>
          ))}
        </div>
      )}

      {p.benchmarks.length > 0 && (
        <div class="card stack">
          <h2>Alle Testergebnisse</h2>
          <table class="data">
            <thead><tr><th>Datum</th><th>Test</th><th>Wert</th></tr></thead>
            <tbody>{[...p.benchmarks].reverse().slice(0, 40).map((b) => (
              <tr><td>{fmtDate(b.date)}</td><td>{b.test_id.replace(/^[a-z_]+:/, "").replace(/_/g, " ")}</td><td>{fmtNum(b.value)} {b.unit}</td></tr>
            ))}</tbody>
          </table>
        </div>
      )}
    </div>
  );
}
