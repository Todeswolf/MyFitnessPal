import { useState } from "preact/hooks";
import { api } from "../lib/api";

export function AuthView({ setup, onDone }: { setup: boolean; onDone: () => void }) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [password2, setPassword2] = useState("");
  const [token, setToken] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: Event) => {
    e.preventDefault();
    setErr(null);
    if (setup && password !== password2) return setErr("Passwörter stimmen nicht überein.");
    setBusy(true);
    try {
      if (setup) await api("POST", "/api/auth/setup", { setup_token: token.trim(), username, password });
      else await api("POST", "/api/auth/login", { username, password });
      onDone();
    } catch (e: any) {
      setErr(e.message ?? "Fehler");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div class="auth-wrap">
      <div class="stack center" style={{ alignItems: "center" }}>
        <img class="logo" src="/icons/icon.svg" alt="" />
        <h1 class="brand">MyFintessPal</h1>
        <p class="muted">{setup ? "Ersteinrichtung – lege dein Konto an." : "Willkommen zurück."}</p>
      </div>
      <form class="card stack" onSubmit={submit}>
        {setup && (
          <label class="field">Setup-Token (aus den Server-Logs)
            <input class="input" value={token} onInput={(e) => setToken((e.target as HTMLInputElement).value)} autocomplete="off" required />
          </label>
        )}
        <label class="field">Benutzername
          <input class="input" value={username} autocomplete="username" autocapitalize="none" required
            onInput={(e) => setUsername((e.target as HTMLInputElement).value)} />
        </label>
        <label class="field">Passwort {setup && <span class="faint tiny">(mind. 12 Zeichen – eine Passphrase ist ideal)</span>}
          <input class="input" type="password" value={password} autocomplete={setup ? "new-password" : "current-password"} required
            onInput={(e) => setPassword((e.target as HTMLInputElement).value)} />
        </label>
        {setup && (
          <label class="field">Passwort wiederholen
            <input class="input" type="password" value={password2} autocomplete="new-password" required
              onInput={(e) => setPassword2((e.target as HTMLInputElement).value)} />
          </label>
        )}
        {err && <div class="error" role="alert">{err}</div>}
        <button class="btn grad lg block" disabled={busy}>{setup ? "Konto anlegen" : "Anmelden"}</button>
      </form>
    </div>
  );
}
