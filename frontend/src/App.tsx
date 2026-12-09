import { useEffect, useState } from "preact/hooks";
import { Icon, Toasts } from "./components/ui";
import { api, cacheClear, flush, onOutboxChange } from "./lib/api";
import { loadActive } from "./lib/store";
import { AuthView } from "./views/Auth";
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
  const [auth, setAuth] = useState<{ setup_required: boolean; authenticated: boolean } | null>(null);
  const [onboarded, setOnboarded] = useState<boolean | null>(null);
  const [route, setRoute] = useState<Route>(readRoute());
  const [pending, setPending] = useState(0);
  const [offline, setOffline] = useState(!navigator.onLine);

  const checkAuth = () =>
    api("GET", "/api/auth/status")
      .then(setAuth)
      .catch(() => setAuth((a) => a ?? { setup_required: false, authenticated: !!loadActive() }));

  useEffect(() => {
    void checkAuth();
    const onHash = () => setRoute(readRoute());
    const onUnauth = () => setAuth({ setup_required: false, authenticated: false });
    const net = () => setOffline(!navigator.onLine);
    window.addEventListener("hashchange", onHash);
    window.addEventListener("mfp:unauthorized", onUnauth);
    window.addEventListener("online", net);
    window.addEventListener("offline", net);
    const off = onOutboxChange(setPending);
    return () => {
      window.removeEventListener("hashchange", onHash);
      window.removeEventListener("mfp:unauthorized", onUnauth);
      window.removeEventListener("online", net);
      window.removeEventListener("offline", net);
      off();
    };
  }, []);

  useEffect(() => {
    if (auth?.authenticated) {
      void flush();
      api("GET", "/api/profile").then((p) => setOnboarded(p.onboarded)).catch(() => setOnboarded(true));
    }
  }, [auth?.authenticated]);

  if (!auth) return <div class="auth-wrap"><p class="muted center">Lade…</p></div>;
  if (!auth.authenticated) {
    return <><AuthView setup={auth.setup_required} onDone={() => { cacheClear(); void checkAuth(); }} /><Toasts /></>;
  }
  if (onboarded === null) return <div class="auth-wrap"><p class="muted center">Lade…</p></div>;
  if (!onboarded) return <><Onboarding onDone={() => setOnboarded(true)} /><Toasts /></>;

  const active = route === "workout" ? "today" : route;
  return (
    <>
      <main class="app">
        {(offline || pending > 0) && (
          <div class="row" style={{ marginBottom: "10px" }}>
            <span class="sync"><Icon name="cloud" size={16} />
              {offline ? "Offline – Eingaben werden lokal gespeichert" : `${pending} Änderung(en) werden synchronisiert…`}
            </span>
          </div>
        )}
        {route === "today" && <TodayView />}
        {route === "workout" && <WorkoutView />}
        {route === "plan" && <PlanView />}
        {route === "progress" && <ProgressView />}
        {route === "settings" && <SettingsView onLogout={() => { cacheClear(); setAuth({ setup_required: false, authenticated: false }); }} />}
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
