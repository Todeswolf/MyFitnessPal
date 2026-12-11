import { useEffect, useState } from "preact/hooks";
import { Seg, Stepper } from "../components/ui";
import { api } from "../lib/api";
import type { Catalog, Profile } from "../lib/types";
import { localToday } from "../core/dates";
import { ProgramPicker, ScheduleEditor, pickAndImport } from "./Settings";

// Short pre-participation screening, adapted from PAR-Q+ (2023) key questions.
const PARQ: [string, string][] = [
  ["heart", "Hat ein Arzt je gesagt, dass du eine Herzerkrankung oder Bluthochdruck hast?"],
  ["chest", "Hast du in Ruhe, im Alltag oder beim Sport Schmerzen in der Brust?"],
  ["dizzy", "Verlierst du das Gleichgewicht durch Schwindel oder warst du in den letzten 12 Monaten bewusstlos?"],
  ["chronic", "Hast du eine andere chronische Erkrankung (z. B. Diabetes, Lunge, Niere)?"],
  ["meds", "Nimmst du verschreibungspflichtige Medikamente wegen einer chronischen Erkrankung?"],
  ["joints", "Hast du ein Knochen-, Gelenk- oder Weichteilproblem, das sich durch Sport verschlechtern könnte?"],
  ["supervised", "Hat dir ein Arzt gesagt, dass du nur unter medizinischer Aufsicht Sport treiben sollst?"],
];

export function Onboarding({ onDone }: { onDone: () => void }) {
  const [step, setStep] = useState(0);
  const [p, setP] = useState<Profile | null>(null);
  const [weight, setWeight] = useState<number | null>(85);
  const [parq, setParq] = useState<Record<string, boolean>>({});
  const [err, setErr] = useState<string | null>(null);
  const [cat, setCat] = useState<Catalog | null>(null);

  useEffect(() => {
    // New users start with the recommended programme (and its week plan).
    void Promise.all([api<Catalog>("GET", "/api/catalog"), api<Profile>("GET", "/api/profile")]).then(([c, x]) => {
      setCat(c);
      const rec = c.programs.rekomp;
      setP({ ...x, birth_year: x.birth_year ?? 1990, height_cm: x.height_cm ?? 180,
        ...(rec ? { program: "rekomp", schedule: { ...rec.schedule } } : {}) });
    });
  }, []);
  if (!p) return <div class="auth-wrap"><p class="muted center">Lade…</p></div>;
  const upd = (patch: Partial<Profile>) => setP({ ...p, ...patch });
  const anyYes = Object.values(parq).some(Boolean);

  const finish = async () => {
    setErr(null);
    try {
      const today = localToday();
      if (weight) await api("PUT", `/api/body/${today}`, { weight_kg: weight });
      await api("PUT", "/api/profile", {
        birth_year: p.birth_year, sex: p.sex, height_cm: p.height_cm, experience: p.experience,
        low_impact: p.low_impact, cardio_test: p.cardio_test, schedule: p.schedule, equipment: p.equipment,
        parq, onboarded: true, program: p.program,
      });
      onDone();
    } catch (e: any) { setErr(e.message); }
  };

  const steps = [
    <div class="stack lg">
      <h1>Sicherheit zuerst</h1>
      <p class="muted">Kurzer Gesundheits-Check (angelehnt an PAR-Q+). Deine Antworten bleiben auf diesem Gerät – die App hat keinen Server und kein Konto.</p>
      <button class="btn ghost block small" onClick={() => void pickAndImport()}>Ich habe schon ein Backup – einspielen</button>
      {PARQ.map(([k, q]) => (
        <div class="card flat stack">
          <p>{q}</p>
          <Seg label={q} value={parq[k] === undefined ? undefined : parq[k] ? "y" : "n"}
            options={[{ v: "n", l: "Nein" }, { v: "y", l: "Ja" }]} onChange={(v) => setParq({ ...parq, [k]: v === "y" })} />
        </div>
      ))}
      {anyYes && (
        <div class="error">Bitte kläre vor dem Start ärztlich ab, ob und wie intensiv du trainieren darfst. Die App ersetzt keine medizinische Beratung.</div>
      )}
      <button class="btn grad lg block" disabled={Object.keys(parq).length < PARQ.length} onClick={() => setStep(1)}>Weiter</button>
    </div>,

    <div class="stack lg">
      <h1>Über dich</h1>
      <p class="muted">Für Ausdauer-Schätzungen (VO₂max) und die Körpergewichts-Übungen.</p>
      <div class="row">
        <div class="grow"><Stepper label="Geburtsjahr" value={p.birth_year} step={1} min={1920} max={2015} onChange={(v) => upd({ birth_year: v })} /></div>
        <div class="grow"><Stepper label="Größe (cm)" value={p.height_cm} step={1} min={120} max={230} onChange={(v) => upd({ height_cm: v })} /></div>
      </div>
      <Stepper label="Aktuelles Gewicht (kg)" value={weight} step={0.5} min={30} max={300} decimals={1} onChange={setWeight} />
      <div class="stack"><span class="section-label">Geschlecht (für Formeln)</span>
        <Seg label="Geschlecht" value={p.sex} options={[{ v: "m", l: "Männlich" }, { v: "f", l: "Weiblich" }]} onChange={(v) => upd({ sex: v })} />
      </div>
      <div class="stack"><span class="section-label">Krafttrainings-Erfahrung</span>
        <Seg label="Erfahrung" value={p.experience} onChange={(v) => upd({ experience: v })}
          options={[{ v: "none", l: "Keine" }, { v: "beginner", l: "< 1 Jahr" }, { v: "intermediate", l: "> 1 Jahr" }]} />
      </div>
      <div class="row"><button class="btn ghost" onClick={() => setStep(0)}>Zurück</button>
        <button class="btn grad lg grow" disabled={!p.sex || !weight} onClick={() => setStep(2)}>Weiter</button></div>
    </div>,

    <div class="stack lg">
      <h1>Deine Woche</h1>
      {cat?.programs && <ProgramPicker cat={cat} value={p.program} onChange={(v) => upd({ program: v, schedule: { ...cat.programs[v].schedule } })} />}
      <p class="muted">2 Gym-Tage, der Rest zu Hause. Gym A/B wechseln sich automatisch ab – auch wenn du mal einen Tag verschiebst.</p>
      <ScheduleEditor schedule={p.schedule} onChange={(s) => upd({ schedule: s })} />
      <div class="row"><button class="btn ghost" onClick={() => setStep(1)}>Zurück</button>
        <button class="btn grad lg grow" onClick={() => setStep(3)}>Weiter</button></div>
    </div>,

    <div class="stack lg">
      <h1>Zu Hause</h1>
      <div class="card flat stack">
        <h3>Gelenkschonend</h3>
        <p class="muted small">Keine Sprünge bei Intervallen. Empfohlen bei höherem Körpergewicht oder Knie-/Fußproblemen.</p>
        <Seg label="Gelenkschonend" value={p.low_impact ? "y" : "n"} options={[{ v: "y", l: "Ja" }, { v: "n", l: "Sprünge ok" }]} onChange={(v) => upd({ low_impact: v === "y" })} />
      </div>
      <div class="card flat stack">
        <h3>Was hast du zu Hause?</h3>
        <p class="muted small">Für Zug-Übungen ohne Geräte. Nur wählen, wenn wirklich stabil!</p>
        <Seg label="Tür" value={p.equipment.door ? "y" : "n"} options={[{ v: "y", l: "Tür + Handtuch" }, { v: "n", l: "Keine Tür" }]} onChange={(v) => upd({ equipment: { ...p.equipment, door: v === "y" } })} />
        <Seg label="Tisch" value={p.equipment.table ? "y" : "n"} options={[{ v: "y", l: "Sehr stabiler Tisch" }, { v: "n", l: "Kein Tisch" }]} onChange={(v) => upd({ equipment: { ...p.equipment, table: v === "y" } })} />
      </div>
      <div class="card flat stack">
        <h3>Ausdauertest alle 4–6 Wochen</h3>
        <Seg label="Ausdauertest" value={p.cardio_test} onChange={(v) => upd({ cardio_test: v })}
          options={[{ v: "cooper", l: "12-min-Lauf (Cooper)" }, { v: "ukk", l: "2-km-Gehtest (UKK)" }]} />
        <p class="muted small">Der Gehtest ist ideal für den Einstieg; er braucht deinen Puls am Ende.</p>
      </div>
      {err && <div class="error">{err}</div>}
      <div class="row"><button class="btn ghost" onClick={() => setStep(2)}>Zurück</button>
        <button class="btn grad lg grow" onClick={finish}>Los geht's</button></div>
    </div>,
  ];

  return (
    <main class="app" style={{ paddingBottom: "40px" }}>
      <div class="topbar"><span class="brand">MyFintessPal</span><span class="badge">{step + 1} / {steps.length}</span></div>
      <div class="progress-track" style={{ marginBottom: "20px" }}><div class="progress-fill" style={{ width: `${((step + 1) / steps.length) * 100}%` }} /></div>
      {steps[step]}
    </main>
  );
}
