import { useEffect, useState } from "preact/hooks";
import { Icon, Toasts } from "./components/ui";
import { BootError, api, ready } from "./lib/api";
import { Onboarding } from "./views/Onboarding";
import { PlanView } from "./views/Plan";
import { ProgressView } from "./views/Progress";
import { SettingsView } from "./views/Settings";
import { TodayView } from "./views/Today";
import { WorkoutView } from "./views/Workout";

type Route = "today" | "plan" | "progress" | "settings" | "workout";
const TABS: { r: Route; label: string; icon: string }[] = [
  { r: "today", label: "Heute", icon: "today" },
  { r: "plan", label: "Plan", icon: "plan" },
  { r: "progress", label: "Fortschritt", icon: "progress" },
  { r: "settings", label: "Profil", icon: "settings" },
];

function readRoute(): Route {
  const h = location.hash.replace("#/", "") as Route;
  return ["today", "plan", "progress", "settings", "workout"].includes(h) ? h : "today";
}

export function navigate(r: Route) {
  location.hash = "#/" + r;
}

export function App() {
  const [bootErr, setBootErr] = useState<BootError | Error | null>(null);
  const [onboarded, setOnboarded] = useState<boolean | null>(null);
  const [route, setRoute] = useState<Route>(readRoute());
  const [saveErr, setSaveErr] = useState<string | null>(null);

  useEffect(() => {
    ready()
      .then(() => api("GET", "/api/profile"))
      .then((p) => setOnboarded(p.onboarded))
      .catch((e) => setBootErr(e));
    const onHash = () => setRoute(readRoute());
    const onSaveErr = (e: Event) => setSaveErr((e as CustomEvent).detail);
    const onSaved = () => setSaveErr(null);
    window.addEventListener("hashchange", onHash);
    window.addEventListener("mfp:save-error", onSaveErr);
    window.addEventListener("mfp:saved", onSaved);
    return () => {
      window.removeEventListener("hashchange", onHash);
      window.removeEventListener("mfp:save-error", onSaveErr);
      window.removeEventListener("mfp:saved", onSaved);
    };
  }, []);

  if (bootErr) {
    return (
      <div class="auth-wrap stack">
        <h1 class="center">MyFintessPal</h1>
        <div class="card stack">
          <p>{bootErr.message}</p>
          {bootErr instanceof BootError && bootErr.kind === "other-tab"
            ? <p class="muted small">Schließe den anderen Tab und lade diese Seite neu – so können sich zwei Kopien nicht gegenseitig überschreiben.</p>
            : <p class="muted small">Deine Daten wurden nicht verändert. Falls das Problem bleibt: unter „Profil“ lässt sich ein Backup wieder einspielen.</p>}
          <button class="btn grad block" onClick={() => location.reload()}>Neu laden</button>
        </div>
      </div>
    );
  }
  if (onboarded === null) return <div class="auth-wrap"><p class="muted center">Lade…</p></div>;
  if (!onboarded) return <><Onboarding onDone={() => setOnboarded(true)} /><Toasts /></>;

  const active = route === "workout" ? "today" : route;
  return (
    <>
      <main class="app">
        {saveErr && (
          <div class="card" role="alert" style={{ borderColor: "var(--red)", marginBottom: "10px" }}>
            <p class="small"><b>Speichern fehlgeschlagen.</b> Der Browser-Speicher ist evtl. voll. Bitte jetzt unter „Profil“ ein Backup erstellen.</p>
          </div>
        )}
        {route === "today" && <TodayView />}
        {route === "workout" && <WorkoutView />}
        {route === "plan" && <PlanView />}
        {route === "progress" && <ProgressView />}
        {route === "settings" && <SettingsView />}
      </main>
      <nav class="tabbar" aria-label="Hauptnavigation">
        {TABS.map((t) => (
          <button class="tab" aria-current={active === t.r ? "page" : undefined} onClick={() => navigate(t.r)}>
            <Icon name={t.icon} />{t.label}
          </button>
        ))}
      </nav>
      <Toasts />
    </>
  );
}
