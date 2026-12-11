import { useEffect, useState } from "preact/hooks";
import { Seg, Stepper, fmtDate, toast } from "../components/ui";
import { storageInfo } from "../core/storage";
import { api, backupFile, cacheClear, cacheGet, cacheSet, csvFile, deleteAllData, deliver, importBackup, lastBackup, markBackedUp } from "../lib/api";
import { saveActive } from "../lib/store";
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

export function ProgramPicker({ cat, value, onChange }: { cat: Catalog; value: string; onChange: (v: string) => void }) {
  return (
    <div class="stack">
      <Seg label="Programm" value={value} onChange={onChange}
        options={Object.entries(cat.programs).map(([id, pr]) => ({ v: id, l: pr.name }))} />
      <p class="small muted">{cat.programs[value]?.description}</p>
    </div>
  );
}

export function SettingsView() {
  const [p, setP] = useState<Profile | null>(null);
  const [cat, setCat] = useState<Catalog | null>(cacheGet("catalog"));
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    api<Profile>("GET", "/api/profile").then(setP);
    api<Catalog>("GET", "/api/catalog").then((c) => { setCat(c); cacheSet("catalog", c); });
  }, []);
  if (!p) return <p class="muted">Lade…</p>;
  const upd = (patch: Partial<Profile>) => { setP({ ...p, ...patch }); setDirty(true); };

  const save = async () => {
    try {
      const { onboarded: _o, parq: _q, program_start: _s, ...rest } = p;
      setP(await api<Profile>("PUT", "/api/profile", rest));
      setDirty(false);
      toast("Gespeichert – gilt ab der nächsten Einheit");
    } catch (e) { toast((e as Error).message); }
  };

  return (
    <div class="stack lg">
      <h1>Profil & Einstellungen</h1>

      <div class="card stack">
        <h2>Programm</h2>
        {cat?.programs && <ProgramPicker cat={cat} value={p.program} onChange={(v) => upd({ program: v, schedule: { ...cat.programs[v].schedule } })} />}
        {p.program_start && <p class="small muted">Aktiv seit {new Date(p.program_start).toLocaleDateString("de-DE")}. Ein Wechsel übernimmt den Wochenplan des Programms; deine bisherigen Werte bleiben erhalten.</p>}
      </div>

      <div class="card stack">
        <h2>Wochenplan</h2>
        <ScheduleEditor schedule={p.schedule} onChange={(s) => upd({ schedule: s })} />
      </div>

      <div class="card stack">
        <h2>Übungen im Gym</h2>
        <p class="muted small">Wähle pro Bewegungsmuster die Variante, die dein Gym hat und die sich für dich gut anfühlt. Der Fortschritt wird je Übung getrennt gemessen.</p>
        {cat && Object.entries(cat.programs?.[p.program]?.gym ?? {}).flatMap(([session, ids]) => ids.map((sid) => [session, sid, cat.slots[sid]] as const))
          .filter(([, , s]) => s.options.length > 1).map(([session, sid, s]) => (
          <label class="field">{session === "gym_a" ? "A" : "B"} · {s.label}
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

      <DataCard />

      <p class="tiny faint center">MyFintessPal · Kein Ersatz für ärztlichen Rat. Bei Schmerzen, Schwindel oder Brustdruck Training abbrechen.</p>
    </div>
  );
}

async function run(label: string, fn: () => Promise<unknown>) {
  try { await fn(); } catch (e) { toast(`${label}: ${(e as Error).message}`); }
}

export async function pickAndImport() {
  const input = document.createElement("input");
  input.type = "file";
  input.accept = ".sqlite,.sqlite3,.db,application/vnd.sqlite3,application/octet-stream";
  input.onchange = () => {
    const f = input.files?.[0];
    if (!f) return;
    if (!confirm(`„${f.name}“ einspielen? Alle aktuellen Daten in der App werden dadurch ersetzt.`)) return;
    void run("Import fehlgeschlagen", async () => {
      await importBackup(f);
      saveActive(null);
      cacheClear();
      location.hash = "#/today";
      location.reload();
    });
  };
  input.click();
}

function DataCard() {
  const [last, setLast] = useState<string | null>(null);
  const [info, setInfo] = useState<{ persisted: boolean | null; usage: number | null }>({ persisted: null, usage: null });
  useEffect(() => { void lastBackup().then(setLast); void storageInfo().then(setInfo); }, []);

  const backup = (share: boolean) => run("Backup fehlgeschlagen", async () => {
    if (await deliver(await backupFile(), share)) {
      await markBackedUp();
      setLast(await lastBackup());
      toast("Backup erstellt");
    }
  });

  return (
    <div class="card stack">
      <h2>Deine Daten</h2>
      <p class="muted small">
        Alle Daten liegen nur auf diesem Gerät, in diesem Browser. Es gibt keinen Server und kein Konto.
        Deshalb gilt: <b>Regelmäßig ein Backup machen</b> (z. B. per Teilen in Google Drive), sonst sind die
        Daten bei Verlust des Handys weg.
      </p>
      <p class="small">Letztes Backup: <b>{last ? fmtDate(last.slice(0, 10), { day: "numeric", month: "long", year: "numeric" }) : "noch nie"}</b></p>
      <button class="btn grad block" onClick={() => backup(true)}>Backup teilen / speichern</button>
      <button class="btn block" onClick={() => backup(false)}>Backup herunterladen (.sqlite)</button>
      <button class="btn block" onClick={() => void pickAndImport()}>Backup einspielen …</button>
      <h3>Für Datenanalyse</h3>
      <p class="muted small">Alle Tabellen als CSV („tidy“-Format) in einer ZIP-Datei, oder direkt die .sqlite-Datei für pandas/R. Spalten: docs/DATA.md im Repo.</p>
      <button class="btn block" onClick={() => run("Export fehlgeschlagen", async () => { await deliver(await csvFile(), false); })}>CSV-Export (ZIP)</button>
      <p class="tiny faint">
        Speicher: {info.persisted === true ? "dauerhaft (vom Browser geschützt)" : info.persisted === false ? "nicht dauerhaft – App am besten auf dem Startbildschirm installieren" : "unbekannt"}
        {info.usage !== null && ` · belegt ca. ${(info.usage / 1024 / 1024).toFixed(1)} MB`}
      </p>
      <button class="btn danger block" onClick={() => {
        if (!confirm("Wirklich ALLE Trainingsdaten auf diesem Gerät löschen?")) return;
        if (prompt("Zur Bestätigung LÖSCHEN eintippen") !== "LÖSCHEN") return;
        void run("Löschen fehlgeschlagen", async () => { await deleteAllData(); saveActive(null); cacheClear(); location.hash = "#/today"; location.reload(); });
      }}>Alle Daten löschen</button>
    </div>
  );
}
