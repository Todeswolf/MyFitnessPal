import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { navigate } from "../App";
import { Icon, Seg, Sheet, Stepper, beep, fmtNum, fmtTime, toast, vibrate } from "../components/ui";
import { api, cacheGet, cacheSet, enqueue } from "../lib/api";
import { calibrationLoad, nextLoad, nextRepsBodyweight } from "../core/strength";
import { blockInstructions } from "../lib/instructions";
import { type ActiveWorkout, type Draft, loadActive, saveActive } from "../lib/store";
import type { Block, Catalog, LoggedSet, PresSet, Workout, WorkoutResult } from "../lib/types";

const k = (b: string, i: number) => `${b}:${i}`;
const RIR_OPTS = [0, 1, 2, 3, 4].map((v) => ({ v, l: v === 4 ? "4+" : String(v) }));

function useTick(active: boolean, ms = 250) {
  const [, set] = useState(0);
  useEffect(() => {
    if (!active) return;
    const id = setInterval(() => set((x) => x + 1), ms);
    return () => clearInterval(id);
  }, [active, ms]);
}

function useWakeLock() {
  useEffect(() => {
    let lock: any = null;
    const req = async () => { try { lock = await (navigator as any).wakeLock?.request("screen"); } catch { /* unsupported */ } };
    void req();
    const vis = () => { if (!document.hidden) void req(); };
    document.addEventListener("visibilitychange", vis);
    return () => { document.removeEventListener("visibilitychange", vis); lock?.release?.(); };
  }, []);
}

export function WorkoutView() {
  const [a, setA] = useState<ActiveWorkout | null>(loadActive());
  const [catalog, setCatalog] = useState<Catalog | null>(cacheGet("catalog"));
  const [finishOpen, setFinishOpen] = useState(false);
  const [result, setResult] = useState<{ w: Workout | null; r: WorkoutResult | null } | null>(null);
  useWakeLock();
  useTick(true, 1000);

  useEffect(() => {
    api<Catalog>("GET", "/api/catalog").then((c) => { setCatalog(c); cacheSet("catalog", c); }).catch(() => {});
  }, []);

  if (result) return <ResultView {...result} />;
  if (!a) {
    return (
      <div class="stack lg">
        <h1>Keine laufende Einheit</h1>
        <button class="btn grad lg" onClick={() => navigate("today")}>Zu „Heute"</button>
      </div>
    );
  }

  const update = (fn: (x: ActiveWorkout) => void) => {
    const next: ActiveWorkout = structuredClone(a);
    fn(next);
    saveActive(next);
    setA(next);
  };
  const w = a.workout;
  const p = w.prescription;
  const blockDone = (b: Block) => b.sets.every((s, i) => s.type === "warmup" || a.logged[k(b.key, i)]);
  const doneCount = p.blocks.filter(blockDone).length;

  const finish = async (rpe: number, minutes: number, notes: string) => {
    try {
      await api("POST", `/api/workouts/${w.id}/finish`, { session_rpe: rpe, duration_min: minutes, notes: notes || null });
      saveActive(null);
      const done = await api<Workout>("GET", `/api/workouts/${w.id}`);
      setResult({ w: done, r: done.result ?? null });
    } catch (e) {
      toast((e as Error).message);
    }
  };

  const abandon = async () => {
    if (!confirm("Einheit wirklich abbrechen? Geloggte Sätze bleiben gespeichert, fließen aber nicht in die Anpassung ein.")) return;
    await enqueue("POST", `/api/workouts/${w.id}/abandon`);
    saveActive(null);
    navigate("today");
  };

  const elapsed = (Date.now() - a.startedAt) / 1000;

  return (
    <div class="stack">
      <div class="topbar" style={{ marginBottom: "4px" }}>
        <button class="btn icon-btn ghost" aria-label="Zurück" onClick={() => navigate("today")}><Icon name="back" /></button>
        <div class="grow">
          <h2>{p.title}</h2>
          <p class="muted small num">{fmtTime(elapsed)} · {doneCount}/{p.blocks.length} Übungen</p>
        </div>
        <span class={`dot ${p.readiness}`} title={`Bereitschaft ${p.readiness}`} />
      </div>
      <div class="progress-track"><div class="progress-fill" style={{ width: `${(doneCount / p.blocks.length) * 100}%` }} /></div>

      {p.notes.length > 0 && (
        <div class="card flat stack" style={{ gap: "6px" }}>
          {p.notes.map((n) => <p class="small muted"><Icon name="info" size={14} /> {n}</p>)}
        </div>
      )}

      {p.blocks.map((b, bi) => (
        <BlockCard key={b.key} b={b} idx={bi} a={a} update={update} catalog={catalog} done={blockDone(b)} workoutId={w.id} />
      ))}

      <div class="stack" style={{ marginTop: "8px" }}>
        <button class="btn grad lg block" onClick={() => setFinishOpen(true)}><Icon name="check" /> Einheit abschließen</button>
        <button class="btn ghost block small" onClick={abandon}>Abbrechen</button>
      </div>

      <RestBar a={a} update={update} />
      <FinishSheet open={finishOpen} onClose={() => setFinishOpen(false)} minutes={Math.max(1, Math.round(elapsed / 60))}
        target={p.blocks[0]?.target_session_rpe} onFinish={finish} />
    </div>
  );
}

// ------------------------------------------------------------------ blocks
function BlockCard({ b, idx, a, update, catalog, done, workoutId }: {
  b: Block; idx: number; a: ActiveWorkout; update: (fn: (x: ActiveWorkout) => void) => void;
  catalog: Catalog | null; done: boolean; workoutId: string;
}) {
  const open = a.openBlock === b.key;
  const exId = a.variation[b.key] ?? b.exercise_id ?? b.key;
  const exName = catalog?.exercises[exId]?.name ?? b.name;
  const group = b.superset ? a.workout.prescription.blocks.filter((o) => o.superset === b.superset) : [];
  const tag = b.superset ? `${b.superset}${group.findIndex((o) => o.key === b.key) + 1}` : String(idx + 1);
  const how = blockInstructions(b, group);

  const logSet = (i: number, vals: Draft, s: PresSet) => {
    const key = k(b.key, i);
    const prev = a.logged[key];
    const id = prev?.id ?? crypto.randomUUID();
    const row: LoggedSet = {
      id, block_key: b.key, exercise_id: exId, set_index: i, set_type: s.type,
      target_load_kg: s.load ?? null, target_reps: s.reps ?? null, target_rir: s.rir ?? null, target_seconds: s.seconds ?? null,
      load_kg: vals.load ?? null, reps: vals.reps ?? null, rir: vals.rir ?? null, seconds: vals.seconds ?? null,
      distance_m: vals.distance_m ?? null, avg_hr: vals.avg_hr ?? null, rounds: vals.rounds ?? null,
    };
    const { id: _omit, ...body } = row;
    void enqueue("PUT", `/api/workouts/${workoutId}/sets/${id}`, body);
    vibrate(25);
    update((x) => {
      x.logged[key] = row;
      // --- autoregulation for the remaining sets of this block
      for (let j = i + 1; j < b.sets.length; j++) {
        const sj = b.sets[j];
        if (sj.type === "warmup" || x.logged[k(b.key, j)]) continue;
        const dj = (x.drafts[k(b.key, j)] ??= {});
        if (b.kind === "loaded" && s.type !== "warmup" && vals.load && vals.reps) {
          const tr = sj.reps ?? b.rep_min ?? 8;
          dj.load = (b.calibrate ? calibrationLoad : nextLoad)(vals.load, vals.reps, vals.rir ?? 2, tr, b.target_rir ?? 2, b.increment_kg ?? 2.5);
        }
        if (b.kind === "bodyweight" && vals.reps) {
          dj.reps = nextRepsBodyweight(vals.reps, vals.rir ?? 2, b.target_rir ?? 2, b.rep_min ?? 6, b.rep_max ?? 20);
        }
      }
      // --- rest timer and superset flow
      const blocks = x.workout.prescription.blocks;
      // Superset (A1/A2) or circuit (Z1…Z6): after a set, go on to the next exercise of
      // the group that still has this round open; after the last one, rest, then round 2.
      const members = b.superset ? blocks.filter((o) => o.superset === b.superset) : [];
      const partner = members.length > 1 ? members : undefined;
      const after = members.slice(members.findIndex((o) => o.key === b.key) + 1);
      const nextInRound = after.find((o) => o.sets[i] && !x.logged[k(o.key, i)]);
      const lastOfBlock = b.sets.every((_, j) => b.sets[j].type === "warmup" || x.logged[k(b.key, j)]);
      let rest = s.type === "warmup" ? 60 : b.rest_s ?? 90;
      if (nextInRound) {
        x.openBlock = nextInRound.key;
        rest = 20;
      } else if (lastOfBlock && members.every((o) => o.sets.every((_, j) => o.sets[j].type === "warmup" || x.logged[k(o.key, j)]))) {
        const next = blocks.find((o) => o.sets.some((ss, j) => ss.type !== "warmup" && !x.logged[k(o.key, j)]));
        x.openBlock = next?.key ?? null;
      } else if (lastOfBlock && !partner) {
        const next = blocks.find((o) => o.sets.some((ss, j) => ss.type !== "warmup" && !x.logged[k(o.key, j)]));
        x.openBlock = next?.key ?? null;
      } else if (partner) {
        const first = members.find((o) => o.sets.some((ss, j) => ss.type !== "warmup" && !x.logged[k(o.key, j)]));
        x.openBlock = first?.key ?? null;
      }
      if (["loaded", "bodyweight", "hold"].includes(b.kind) && !(lastOfBlock && !partner && s.type === "test")) {
        x.restUntil = Date.now() + rest * 1000;
        x.restTotal = rest;
      }
    });
  };

  const unlog = (i: number) => {
    const key = k(b.key, i);
    const prev = a.logged[key];
    if (!prev) return;
    void enqueue("DELETE", `/api/workouts/${workoutId}/sets/${prev.id}`);
    update((x) => { delete x.logged[key]; });
  };

  const summary = (() => {
    const work = b.sets.filter((s) => s.type === "work");
    if (b.kind === "loaded") {
      const s0 = work[0] ?? b.sets[b.sets.length - 1];
      const load = s0?.load ? `${fmtNum(s0.load, 2)} kg${b.per_hand ? " je Hand" : ""}` : "Gewicht wählen";
      if (b.test) return `Test: max. Wdh. mit ${load}`;
      return `${work.length} × ${work[0]?.reps ?? b.rep_min} Wdh. · ${load} · ${b.target_rir} in Reserve`;
    }
    if (b.kind === "bodyweight") return b.test ? "Test: max. saubere Wdh." : `${work.length} × ${work[0]?.reps} Wdh. · ${b.target_rir} in Reserve`;
    if (b.kind === "hold") return b.test ? "Test: so lange wie möglich" : `${work.length} × ${work[0]?.seconds} s`;
    if (b.kind === "interval") return `${b.interval!.rounds} × ${b.interval!.work_s}s / ${b.interval!.rest_s}s · Stufe ${(b.level ?? 0) + 1}`;
    if (b.kind === "steady") return `${b.steady!.minutes} min locker · RPE ${b.target_session_rpe}`;
    if (b.kind === "cardio_test") return b.protocol === "cooper" ? "12 min Distanz" : "2 km Gehzeit + Puls";
    return "";
  })();

  return (
    <section class={`block ${open ? "active" : ""} ${done ? "done" : ""}`}>
      <button class="block-head" aria-expanded={open} onClick={() => update((x) => { x.openBlock = open ? null : b.key; })}>
        <span class="block-tag">{done ? "✓" : tag}</span>
        <div class="grow">
          <h3>{exName}</h3>
          <div class="target">{summary}</div>
          {b.calibrate && !done && <span class="badge purple" style={{ marginTop: "6px" }}>Kalibrierung</span>}
          {b.test && <span class="badge red" style={{ marginTop: "6px" }}>Benchmark</span>}
        </div>
      </button>
      {open && (
        <div class="block-body">
          {b.cues && b.cues.length > 0 && <ul class="cues">{b.cues.map((c) => <li>{c}</li>)}</ul>}
          {b.ladder && b.kind !== "hold" && catalog && (
            <label class="field">Variante
              <select class="input" value={exId} onChange={(e) => update((x) => { x.variation[b.key] = (e.target as HTMLSelectElement).value; })}>
                {b.ladder.map((id) => <option value={id}>{catalog.exercises[id].name}{id === b.exercise_id ? " (empfohlen)" : ""}</option>)}
              </select>
            </label>
          )}
          {how.length > 0 && (
            <div class="howto"><span class="section-label">So geht's</span>
              <ol>{how.map((h) => <li>{h}</li>)}</ol>
            </div>
          )}
          {(b.kind === "loaded" || b.kind === "bodyweight" || b.kind === "hold") &&
            b.sets.map((s, i) => (
              <SetRow b={b} s={s} i={i} logged={a.logged[k(b.key, i)]} draft={a.drafts[k(b.key, i)]}
                prevLoad={i > 0 ? (a.logged[k(b.key, i - 1)]?.load_kg ?? a.drafts[k(b.key, i - 1)]?.load ?? null) : null}
                onLog={(v) => logSet(i, v, s)} onUnlog={() => unlog(i)}
                onDraft={(d) => update((x) => { x.drafts[k(b.key, i)] = { ...x.drafts[k(b.key, i)], ...d }; })} />
            ))}
          {b.kind === "interval" && <IntervalTimer b={b} logged={a.logged[k(b.key, 0)]} onLog={(v) => logSet(0, v, b.sets[0])} />}
          {b.kind === "steady" && <SteadyLog b={b} logged={a.logged[k(b.key, 0)]} onLog={(v) => logSet(0, v, b.sets[0])} />}
          {b.kind === "cardio_test" && <CardioTest b={b} logged={a.logged[k(b.key, 0)]} onLog={(v) => logSet(0, v, b.sets[0])} />}
          {b.kind === "mobility" && <Mobility b={b} logged={!!a.logged[k(b.key, 0)]} onLog={() => logSet(0, {}, b.sets[0])} />}
        </div>
      )}
    </section>
  );
}

function SetRow({ b, s, i, logged, draft, prevLoad, onLog, onUnlog, onDraft }: {
  b: Block; s: PresSet; i: number; logged?: LoggedSet; draft?: Draft; prevLoad: number | null;
  onLog: (v: Draft) => void; onUnlog: () => void; onDraft: (d: Draft) => void;
}) {
  const isTest = s.type === "test";
  const v: Draft = {
    load: logged?.load_kg ?? draft?.load ?? s.load ?? (b.kind === "loaded" ? prevLoad : null),
    reps: logged?.reps ?? draft?.reps ?? (isTest ? null : s.reps ?? null),
    rir: logged?.rir ?? draft?.rir ?? (s.type === "warmup" ? null : isTest ? 0 : (b.target_rir ?? 2)),
    seconds: logged?.seconds ?? draft?.seconds ?? s.seconds ?? null,
  };
  const label = s.type === "warmup" ? "W" : isTest ? "T" : String(b.sets.slice(0, i + 1).filter((x) => x.type !== "warmup").length);
  const valid = b.kind === "hold" ? !!v.seconds : b.kind === "loaded" ? !!v.load && !!v.reps : !!v.reps;

  if (b.kind === "hold") {
    return (
      <div class={`set-row ${logged ? "logged" : ""}`}>
        <span class="idx">{label}</span>
        <div style={{ gridColumn: "2 / 4" }}>
          <HoldTimer target={s.seconds ?? null} value={v.seconds ?? null} onChange={(sec) => onDraft({ seconds: sec })} />
        </div>
        <button class="check" aria-pressed={!!logged} aria-label="Satz erledigt" disabled={!valid && !logged}
          onClick={() => (logged ? onUnlog() : onLog(v))}><Icon name="check" /></button>
      </div>
    );
  }
  return (
    <div class={`set-row ${s.type === "warmup" ? "warmup" : ""} ${logged ? "logged" : ""}`}>
      <span class="idx" title={s.type === "warmup" ? "Aufwärmsatz" : isTest ? "Testsatz" : "Arbeitssatz"}>{label}</span>
      {b.kind === "loaded"
        ? <Stepper label={b.per_hand ? "kg/Hand" : "kg"} value={v.load} step={b.increment_kg ?? 2.5} max={600} decimals={2} onChange={(x) => onDraft({ load: x })} />
        : <div class="center small muted" style={{ alignSelf: "center" }}>{isTest ? "max." : `Ziel ${s.reps}`}</div>}
      <Stepper label={isTest ? "Wdh. (max)" : "Wdh."} value={v.reps} step={1} max={200} onChange={(x) => onDraft({ reps: x })} />
      <button class="check" aria-pressed={!!logged} aria-label="Satz erledigt" disabled={!valid && !logged}
        onClick={() => (logged ? onUnlog() : onLog(v))}><Icon name="check" /></button>
      {s.type !== "warmup" && !isTest && (
        <div class="rir">
          <div class="stepper-label">Reserve (Wdh. im Tank)</div>
          <Seg class="rir-seg" label="Wiederholungen in Reserve" value={v.rir} options={RIR_OPTS} onChange={(x) => onDraft({ rir: x })} />
        </div>
      )}
    </div>
  );
}

function HoldTimer({ target, value, onChange }: { target: number | null; value: number | null; onChange: (s: number) => void }) {
  const [start, setStart] = useState<number | null>(null);
  useTick(start != null, 200);
  const cur = start ? (Date.now() - start) / 1000 : null;
  const hit = useRef(false);
  if (cur != null && target && cur >= target && !hit.current) { hit.current = true; beep(1046); vibrate([80, 60, 80]); }
  return (
    <div class="row">
      <button class="btn sm" onClick={() => {
        if (start) { onChange(Math.round((Date.now() - start) / 1000)); setStart(null); }
        else { hit.current = false; setStart(Date.now()); }
      }}>{start ? "Stopp" : "Start"}</button>
      <div class="grow center num" style={{ fontSize: "1.3rem", fontWeight: 800 }}>
        {cur != null ? fmtTime(cur) : value != null ? `${value} s` : target ? `Ziel ${target} s` : "max."}
      </div>
    </div>
  );
}

// -------------------------------------------------------------- rest bar
function RestBar({ a, update }: { a: ActiveWorkout; update: (fn: (x: ActiveWorkout) => void) => void }) {
  const left = a.restUntil ? (a.restUntil - Date.now()) / 1000 : null;
  useTick(left != null, 250);
  const fired = useRef<number | null>(null);
  useEffect(() => {
    if (left != null && left <= 0 && fired.current !== a.restUntil) {
      fired.current = a.restUntil;
      beep(880); setTimeout(() => beep(1175), 180);
      vibrate([120, 80, 120]);
    }
  });
  if (left == null || left < -15) return null;
  return (
    <div class="rest-bar" role="timer" aria-label="Pause">
      <div class="stack grow" style={{ gap: "6px" }}>
        <div class="row between">
          <span class="small muted">{left > 0 ? "Pause" : "Weiter geht's!"}</span>
          <span class="rest-time">{fmtTime(Math.max(0, left))}</span>
        </div>
        <div class="progress-track"><div class="progress-fill" style={{ width: `${Math.max(0, Math.min(100, (1 - left / a.restTotal) * 100))}%` }} /></div>
      </div>
      <button class="btn sm" onClick={() => update((x) => { x.restUntil = (x.restUntil ?? Date.now()) + 30000; x.restTotal += 30; })}>+30</button>
      <button class="btn sm ghost" aria-label="Pause beenden" onClick={() => update((x) => { x.restUntil = null; })}><Icon name="close" size={18} /></button>
    </div>
  );
}

// --------------------------------------------------------- conditioning
function IntervalTimer({ b, logged, onLog }: { b: Block; logged?: LoggedSet; onLog: (v: Draft) => void }) {
  const iv = b.interval!;
  const phases = useMemo(() => {
    const ph: { kind: "prep" | "work" | "rest"; s: number; move?: string; round?: number }[] = [{ kind: "prep", s: 10 }];
    for (let r = 0; r < iv.rounds; r++) {
      ph.push({ kind: "work", s: iv.work_s, move: iv.moves[r % iv.moves.length], round: r + 1 });
      if (r < iv.rounds - 1) ph.push({ kind: "rest", s: iv.rest_s, move: iv.moves[(r + 1) % iv.moves.length], round: r + 1 });
    }
    return ph;
  }, [b.key]);
  const [run, setRun] = useState<{ idx: number; end: number } | null>(null);
  const [paused, setPaused] = useState<{ idx: number; left: number } | null>(null);
  const [rounds, setRounds] = useState<number | null>(logged?.rounds ?? null);
  useTick(run != null, 200);

  useEffect(() => {
    if (!run) return;
    if (Date.now() >= run.end) {
      const nextIdx = run.idx + 1;
      if (phases[run.idx].kind === "work") setRounds(phases[run.idx].round!);
      if (nextIdx >= phases.length) {
        setRun(null); beep(523, 400); vibrate([200, 100, 200]);
        return;
      }
      const nx = phases[nextIdx];
      beep(nx.kind === "work" ? 988 : 587); vibrate(nx.kind === "work" ? [60, 40, 60] : 150);
      setRun({ idx: nextIdx, end: Date.now() + nx.s * 1000 });
    }
  });

  const ph = run ? phases[run.idx] : paused ? phases[paused.idx] : null;
  const left = run ? (run.end - Date.now()) / 1000 : paused?.left ?? null;
  return (
    <div class="stack">
      <p class="small muted">Vorher ~{Math.round(iv.warmup_s / 60)} min locker aufwärmen (marschieren, Arme kreisen). Ziel-Anstrengung gesamt: RPE {b.target_session_rpe}.</p>
      <div class="card flat stack center">
        {ph ? (
          <>
            <div class={`phase ${ph.kind}`}>{ph.kind === "work" ? `Runde ${ph.round}/${iv.rounds}` : ph.kind === "rest" ? "Pause" : "Gleich geht's los"}</div>
            <div class="big-timer">{fmtTime(left ?? 0)}</div>
            <p>{ph.kind === "rest" ? `Als Nächstes: ${ph.move}` : ph.move ?? iv.moves[0]}</p>
          </>
        ) : (
          <>
            <div class="big-timer">{fmtTime(iv.work_s)}</div>
            <p class="muted small">{iv.moves.join(" · ")}</p>
          </>
        )}
        <div class="row" style={{ justifyContent: "center" }}>
          {run
            ? <button class="btn" onClick={() => { setPaused({ idx: run.idx, left: (run.end - Date.now()) / 1000 }); setRun(null); }}><Icon name="pause" size={18} /> Pause</button>
            : <button class="btn primary" onClick={() => {
                if (paused) { setRun({ idx: paused.idx, end: Date.now() + paused.left * 1000 }); setPaused(null); }
                else { beep(660); setRun({ idx: 0, end: Date.now() + phases[0].s * 1000 }); }
              }}><Icon name="play" size={18} /> {paused ? "Weiter" : "Start"}</button>}
        </div>
      </div>
      <div class="row" style={{ alignItems: "flex-end" }}>
        <div class="grow"><Stepper label="Runden geschafft" value={rounds} step={1} max={100} onChange={setRounds} /></div>
        <button class={`btn ${logged ? "" : "primary"}`} disabled={rounds == null} onClick={() => onLog({ rounds })}>{logged ? "Aktualisieren" : "Eintragen"}</button>
      </div>
    </div>
  );
}

function Stopwatch({ onStop }: { onStop: (s: number) => void }) {
  const [start, setStart] = useState<number | null>(null);
  useTick(start != null, 500);
  return (
    <div class="row">
      <div class="grow big-timer" style={{ fontSize: "2.2rem", textAlign: "left" }}>{fmtTime(start ? (Date.now() - start) / 1000 : 0)}</div>
      <button class="btn" onClick={() => { if (start) { onStop((Date.now() - start) / 1000); setStart(null); } else setStart(Date.now()); }}>
        <Icon name={start ? "pause" : "play"} size={18} /> {start ? "Stopp" : "Start"}
      </button>
    </div>
  );
}

function SteadyLog({ b, logged, onLog }: { b: Block; logged?: LoggedSet; onLog: (v: Draft) => void }) {
  const [min, setMin] = useState<number | null>(logged?.seconds ? Math.round(logged.seconds / 60) : b.steady!.minutes);
  const [km, setKm] = useState<number | null>(logged?.distance_m ? logged.distance_m / 1000 : null);
  const [hr, setHr] = useState<number | null>(logged?.avg_hr ?? null);
  return (
    <div class="stack">
      <ul class="cues">{b.steady!.options.map((o) => <li>{o}</li>)}</ul>
      <Stopwatch onStop={(s) => setMin(Math.round(s / 60))} />
      <div class="row">
        <div class="grow"><Stepper label="Minuten" value={min} step={5} max={600} onChange={setMin} /></div>
        <div class="grow"><Stepper label="km (opt.)" value={km} step={0.5} max={100} decimals={2} onChange={setKm} /></div>
      </div>
      <Stepper label="Ø Puls (optional)" value={hr} step={1} min={30} max={240} onChange={setHr} />
      <button class={`btn block ${logged ? "" : "primary"}`} disabled={!min} onClick={() => onLog({ seconds: (min ?? 0) * 60, distance_m: km ? km * 1000 : null, avg_hr: hr })}>
        {logged ? "Aktualisieren" : "Eintragen"}
      </button>
    </div>
  );
}

function CardioTest({ b, logged, onLog }: { b: Block; logged?: LoggedSet; onLog: (v: Draft) => void }) {
  const cooper = b.protocol === "cooper";
  const [dist, setDist] = useState<number | null>(logged?.distance_m ?? (cooper ? 2000 : 2000));
  const [min, setMin] = useState<number | null>(logged?.seconds ? +(logged.seconds / 60).toFixed(2) : null);
  const [hr, setHr] = useState<number | null>(logged?.avg_hr ?? null);
  const [end, setEnd] = useState<number | null>(null);
  useTick(end != null, 500);
  useEffect(() => {
    if (end && Date.now() >= end) { setEnd(null); beep(523, 600); vibrate([300, 100, 300, 100, 300]); }
  });
  return (
    <div class="stack">
      <ul class="cues">{b.cues?.map((c) => <li>{c}</li>)}</ul>
      {cooper ? (
        <>
          <div class="card flat center stack">
            <div class="big-timer">{fmtTime(end ? (end - Date.now()) / 1000 : 720)}</div>
            <button class="btn primary" onClick={() => setEnd(end ? null : Date.now() + 720_000)}>{end ? "Abbrechen" : "12-min-Timer starten"}</button>
          </div>
          <Stepper label="Distanz (m)" value={dist} step={50} max={6000} onChange={setDist} />
          <button class="btn primary block" disabled={!dist} onClick={() => onLog({ distance_m: dist })}>{logged ? "Aktualisieren" : "Ergebnis eintragen"}</button>
        </>
      ) : (
        <>
          <Stopwatch onStop={(s) => setMin(+(s / 60).toFixed(2))} />
          <div class="row">
            <div class="grow"><Stepper label="Zeit (min)" value={min} step={0.25} max={60} decimals={2} onChange={setMin} /></div>
            <div class="grow"><Stepper label="Puls am Ende" value={hr} step={1} min={40} max={220} onChange={setHr} /></div>
          </div>
          <button class="btn primary block" disabled={!min || !hr} onClick={() => onLog({ seconds: Math.round((min ?? 0) * 60), avg_hr: hr, distance_m: 2000 })}>{logged ? "Aktualisieren" : "Ergebnis eintragen"}</button>
        </>
      )}
    </div>
  );
}

function Mobility({ b, logged, onLog }: { b: Block; logged: boolean; onLog: () => void }) {
  const [done, setDone] = useState<Set<number>>(new Set());
  return (
    <div class="stack">
      {b.items!.map((it, i) => (
        <button class="row card flat" style={{ textAlign: "left", cursor: "pointer" }} aria-pressed={done.has(i)}
          onClick={() => { const n = new Set(done); n.has(i) ? n.delete(i) : n.add(i); setDone(n); }}>
          <span class={`check`} aria-pressed={done.has(i)} style={{ width: "32px", height: "32px" }}><Icon name="check" size={18} /></span>
          <span>{it}</span>
        </button>
      ))}
      <button class="btn primary block" disabled={logged} onClick={onLog}>{logged ? "Erledigt ✓" : "Mobility erledigt"}</button>
    </div>
  );
}

// ---------------------------------------------------------------- finish
const RPE_LABEL: Record<number, string> = {
  1: "sehr leicht", 2: "leicht", 3: "moderat", 4: "etwas anstrengend", 5: "anstrengend", 6: "anstrengend+",
  7: "sehr anstrengend", 8: "sehr anstrengend+", 9: "extrem", 10: "maximal",
};

function FinishSheet({ open, onClose, minutes, target, onFinish }: {
  open: boolean; onClose: () => void; minutes: number; target?: string; onFinish: (rpe: number, min: number, notes: string) => Promise<void>;
}) {
  const [rpe, setRpe] = useState<number | null>(null);
  const [min, setMin] = useState<number | null>(minutes);
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) setMin(minutes); }, [open]);
  return (
    <Sheet open={open} onClose={onClose} label="Einheit abschließen">
      <div class="stack lg">
        <h2>Wie anstrengend war die Einheit insgesamt?</h2>
        <p class="muted small">Session-RPE (Skala 1–10){target ? ` · Ziel heute: ${target}` : ""}. Bitte ~nach dem Abkühlen ehrlich einschätzen.</p>
        <div class="seg" style={{ gridTemplateColumns: "repeat(5, 1fr)", gridAutoFlow: "row" }} role="group" aria-label="Session-RPE">
          {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => <button aria-pressed={rpe === n} onClick={() => setRpe(n)}>{n}</button>)}
        </div>
        <p class="center">{rpe ? RPE_LABEL[rpe] : <span class="faint">Bitte wählen</span>}</p>
        <Stepper label="Dauer (min)" value={min} step={5} min={1} max={600} onChange={setMin} />
        <label class="field">Notiz (optional)
          <textarea class="input" maxLength={2000} value={notes} onInput={(e) => setNotes((e.target as HTMLTextAreaElement).value)}
            placeholder="z. B. Knie gezwickt, schlecht geschlafen, neue Bestleistung…" />
        </label>
        <button class="btn grad lg block" disabled={!rpe || !min || busy}
          onClick={async () => { setBusy(true); try { await onFinish(rpe!, min!, notes); } finally { setBusy(false); } }}>
          Speichern & auswerten
        </button>
      </div>
    </Sheet>
  );
}

function ResultView({ w, r }: { w: Workout | null; r: WorkoutResult | null }) {
  return (
    <div class="stack lg">
      <div class="card hero stack center">
        <h1 style={{ color: "#fff" }}>Stark gemacht! 💪</h1>
        <p class="muted">{w ? w.prescription.title : "Einheit gespeichert"}</p>
        {r && <p class="muted small">Trainingslast: {fmtNum(r.load, 0)} (RPE × min)</p>}
      </div>
      {r && r.changes.length > 0 && (
        <div class="card stack">
          <h2>Was die App gelernt hat</h2>
          {r.changes.map((c) => (
            <div class="list-item">
              <div class="grow"><p>{c.label}</p>
                {c.sd != null && <p class="tiny faint">Unsicherheit ±{fmtNum(c.sd)} {c.unit}</p>}</div>
              <div class="num" style={{ textAlign: "right" }}>
                <strong>{fmtNum(c.after)} {c.unit}</strong>
                {c.delta_pct != null && <div class={`small ${c.delta_pct >= 0 ? "delta-up" : "delta-down"}`}>{c.delta_pct > 0 ? "+" : ""}{fmtNum(c.delta_pct)} %</div>}
                {c.before == null && c.key.startsWith("e1rm") && <div class="tiny faint">erste Messung</div>}
              </div>
            </div>
          ))}
          <p class="tiny faint">Kraftwerte = geschätztes 1-Wiederholungs-Maximum (e1RM) aus Gewicht, Wiederholungen und Reserve; per Kalman-Filter geglättet.</p>
        </div>
      )}
      {r && r.hints.length > 0 && <div class="card stack">{r.hints.map((h) => <p class="small">💡 {h}</p>)}</div>}
      <button class="btn primary lg block" onClick={() => { toast("Gespeichert"); navigate("today"); }}>Fertig</button>
    </div>
  );
}
