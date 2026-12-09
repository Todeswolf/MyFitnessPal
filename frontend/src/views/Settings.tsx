import { useEffect, useState } from "preact/hooks";
import { Seg, Stepper, toast } from "../components/ui";
import { api, cacheGet, cacheSet } from "../lib/api";
import type { Catalog, Profile } from "../lib/types";

const DAYS = ["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"];
const KIND_LABEL: Record<string, string> = { gym: "Gym", home_strength: "Home Kraft", hiit: "Intervalle", zone2: "Zone 2", rest: "Ruhe" };
const KINDS = Object.keys(KIND_LABEL);

export function ScheduleEditor({ schedule, onChange }: { schedule: Record<string, string>; onChange: (s: Record<string, string>) => void }) {
  const gyms = Object.values(schedule).filter((v) => v === "gym").length;
  return (
    <div class="stack">
      {DAYS.map((d, i) => (
        <div class="row">
          <span style={{ width: "28px", fontWeight: 700 }}>{d}</span>
          <select class="input grow" aria-label={`Einheit ${d}`} value={schedule[String(i)]}
            onChange={(e) => onChange({ ...schedule, [String(i)]: (e.target as HTMLSelectElement).value })}>
            {KINDS.map((k) => <option value={k}>{KIND_LABEL[k]}</option>)}
          </select>
        </div>
      ))}
      {gyms !== 2 && <p class="small" style={{ color: "var(--warn)" }}>Hinweis: Der Plan ist für 2 Gym-Tage optimiert (aktuell {gyms}).</p>}
      {Object.values(schedule).every((v) => v !== "rest") && <p class="small" style={{ color: "var(--warn)" }}>Mindestens ein Ruhetag pro Woche wird empfohlen.</p>}
      <p class="tiny faint">Tipp: Gym-Tage nicht direkt hintereinander; Intervalle nicht am Tag vor einem Beintag.</p>
    </div>
  );
}

export function SettingsView({ onLogout }: { onLogout: () => void }) {
  const [p, setP] = useState<Profile | null>(null);
  const [cat, setCat] = useState<Catalog | null>(cacheGet("catalog"));
  const [dirty, setDirty] = useState(false);
  const [pw, setPw] = useState({ current_password: "", new_password: "" });

  useEffect(() => {
    api<Profile>("GET", "/api/profile").then(setP);
    api<Catalog>("GET", "/api/catalog").then((c) => { setCat(c); cacheSet("catalog", c); });
  }, []);
  if (!p) return <p class="muted">Lade…</p>;
  const upd = (patch: Partial<Profile>) => { setP({ ...p, ...patch }); setDirty(true); };

  const save = async () => {
    try {
      const { onboarded: _o, parq: _q, ...rest } = p;
      setP(await api<Profile>("PUT", "/api/profile", rest));
      setDirty(false);
      toast("Gespeichert – gilt ab der nächsten Einheit");
    } catch (e) { toast((e as Error).message); }
  };

  const changePw = async (e: Event) => {
    e.preventDefault();
    try {
      await api("POST", "/api/auth/password", pw);
      setPw({ current_password: "", new_password: "" });
      toast("Passwort geändert, andere Geräte abgemeldet");
    } catch (er) { toast((er as Error).message); }
  };

  return (
    <div class="stack lg">
      <h1>Profil & Einstellungen</h1>

      <div class="card stack">
        <h2>Wochenplan</h2>
        <ScheduleEditor schedule={p.schedule} onChange={(s) => upd({ schedule: s })} />
      </div>

      <div class="card stack">
        <h2>Übungen im Gym</h2>
        <p class="muted small">Wähle pro Bewegungsmuster die Variante, die dein Gym hat und die sich für dich gut anfühlt. Der Fortschritt wird je Übung getrennt gemessen.</p>
        {cat && Object.entries(cat.slots).map(([sid, s]) => (
          <label class="field">{sid.startsWith("a_") ? "A" : "B"} · {s.label}
            <select class="input" value={p.slot_choices[sid]} onChange={(e) => upd({ slot_choices: { ...p.slot_choices, [sid]: (e.target as HTMLSelectElement).value } })}>
              {s.options.map((o) => <option value={o}>{cat.exercises[o].name}</option>)}
            </select>
          </label>
        ))}
      </div>

      <div class="card stack">
        <h2>Zu Hause & Ausdauer</h2>
        <span class="small muted">Gelenkschonend (keine Sprünge)</span>
        <Seg label="Gelenkschonend" value={p.low_impact ? "y" : "n"} options={[{ v: "y", l: "Ja" }, { v: "n", l: "Sprünge ok" }]} onChange={(v) => upd({ low_impact: v === "y" })} />
        <span class="small muted">Ausstattung</span>
        <Seg label="Tür" value={p.equipment.door ? "y" : "n"} options={[{ v: "y", l: "Tür + Handtuch" }, { v: "n", l: "Keine Tür" }]} onChange={(v) => upd({ equipment: { ...p.equipment, door: v === "y" } })} />
        <Seg label="Tisch" value={p.equipment.table ? "y" : "n"} options={[{ v: "y", l: "Stabiler Tisch" }, { v: "n", l: "Kein Tisch" }]} onChange={(v) => upd({ equipment: { ...p.equipment, table: v === "y" } })} />
        <span class="small muted">Ausdauertest</span>
        <Seg label="Ausdauertest" value={p.cardio_test} options={[{ v: "cooper", l: "Cooper 12 min" }, { v: "ukk", l: "2-km-Gehtest" }]} onChange={(v) => upd({ cardio_test: v })} />
      </div>

      <div class="card stack">
        <h2>Körperdaten</h2>
        <div class="row">
          <div class="grow"><Stepper label="Geburtsjahr" value={p.birth_year} step={1} min={1920} max={2015} onChange={(v) => upd({ birth_year: v })} /></div>
          <div class="grow"><Stepper label="Größe (cm)" value={p.height_cm} step={1} min={120} max={230} onChange={(v) => upd({ height_cm: v })} /></div>
        </div>
        <Seg label="Geschlecht" value={p.sex} options={[{ v: "m", l: "Männlich" }, { v: "f", l: "Weiblich" }]} onChange={(v) => upd({ sex: v })} />
      </div>

      {dirty && <button class="btn grad lg block" style={{ position: "sticky", bottom: "90px", zIndex: 5 }} onClick={save}>Änderungen speichern</button>}

      <div class="card stack">
        <h2>Daten-Export</h2>
        <p class="muted small">Alle Rohdaten im „tidy"-Format für Python/R. Beschreibung der Spalten: docs/DATA.md im Repo.</p>
        <div class="chips">
          {["sets", "workouts", "readiness", "body_metrics", "state_history", "benchmarks", "mesocycles"].map((t) => (
            <a class="chip" href={`/api/export/${t}.csv`} download>{t}.csv</a>
          ))}
        </div>
        <a class="btn block" href="/api/export/database.sqlite" download>Komplette Datenbank (SQLite)</a>
      </div>

      <form class="card stack" onSubmit={changePw}>
        <h2>Sicherheit</h2>
        <label class="field">Aktuelles Passwort
          <input class="input" type="password" autocomplete="current-password" value={pw.current_password} onInput={(e) => setPw({ ...pw, current_password: (e.target as HTMLInputElement).value })} />
        </label>
        <label class="field">Neues Passwort (mind. 12 Zeichen)
          <input class="input" type="password" autocomplete="new-password" value={pw.new_password} onInput={(e) => setPw({ ...pw, new_password: (e.target as HTMLInputElement).value })} />
        </label>
        <button class="btn block" disabled={!pw.current_password || pw.new_password.length < 12}>Passwort ändern</button>
        <button type="button" class="btn danger block" onClick={async () => { await api("POST", "/api/auth/logout-all"); onLogout(); }}>Auf allen Geräten abmelden</button>
        <button type="button" class="btn ghost block" onClick={async () => { await api("POST", "/api/auth/logout").catch(() => {}); onLogout(); }}>Abmelden</button>
      </form>

      <p class="tiny faint center">MyFintessPal · Kein Ersatz für ärztlichen Rat. Bei Schmerzen, Schwindel oder Brustdruck Training abbrechen.</p>
    </div>
  );
}
