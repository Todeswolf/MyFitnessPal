// Thin API client + persistent offline outbox.
//
// Gyms often have poor reception, so every write during a workout goes
// through an ordered outbox in localStorage. Set writes are idempotent
// (client-generated UUID -> PUT), so retrying is always safe.

export class ApiError extends Error {
  constructor(public status: number, message: string, public data?: any) {
    super(message);
  }
}

const HEADERS = { "Content-Type": "application/json", "X-MFP-CSRF": "1" };

export async function api<T = any>(method: string, url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    credentials: "same-origin",
    headers: method === "GET" ? { "X-MFP-CSRF": "1" } : HEADERS,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (res.status === 401 && !url.startsWith("/api/auth/")) {
    window.dispatchEvent(new CustomEvent("mfp:unauthorized"));
  }
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  if (!res.ok) {
    const d = data?.detail;
    const msg = typeof d === "string" ? d : d?.message ?? (Array.isArray(d) ? d.map((x: any) => x.msg).join("; ") : `Fehler ${res.status}`);
    throw new ApiError(res.status, msg, d);
  }
  return data as T;
}

// ------------------------------------------------------------------ outbox
interface OutboxItem { id: string; method: string; url: string; body?: unknown; tries: number }
const KEY = "mfp.outbox";
const listeners = new Set<(n: number) => void>();

function load(): OutboxItem[] {
  try { return JSON.parse(localStorage.getItem(KEY) || "[]"); } catch { return []; }
}
function save(items: OutboxItem[]) {
  localStorage.setItem(KEY, JSON.stringify(items));
  listeners.forEach((l) => l(items.length));
}

export function onOutboxChange(fn: (n: number) => void): () => void {
  listeners.add(fn);
  fn(load().length);
  return () => listeners.delete(fn);
}

export function enqueue(method: string, url: string, body?: unknown): Promise<void> {
  const items = load();
  // Collapse repeated writes to the same idempotent resource.
  const idx = items.findIndex((i) => i.method === method && i.url === url && method === "PUT");
  const item = { id: crypto.randomUUID(), method, url, body, tries: 0 };
  if (idx >= 0) items[idx] = item; else items.push(item);
  save(items);
  return flush();
}

let flushing: Promise<void> | null = null;

export function flush(): Promise<void> {
  if (flushing) return flushing;
  // Note: reset via .finally() so it always runs *after* the assignment below
  // (a try/finally inside the async fn could run synchronously first and
  // leave `flushing` stuck on a settled promise forever).
  flushing = drain().finally(() => { flushing = null; });
  return flushing;
}

async function drain(): Promise<void> {
  while (true) {
    const items = load();
    if (!items.length || !navigator.onLine) return;
    const it = items[0];
    try {
      await api(it.method, it.url, it.body);
    } catch (e) {
      if (e instanceof ApiError && e.status >= 400 && e.status < 500 && e.status !== 401 && e.status !== 429) {
        // Permanently rejected (validation / conflict): drop it, but tell the user.
        console.warn("Outbox item rejected", it, e.message);
        window.dispatchEvent(new CustomEvent("mfp:toast", { detail: `Nicht gespeichert: ${e.message}` }));
      } else {
        it.tries += 1;
        save(items);
        return; // network / server error: retry later
      }
    }
    save(load().filter((x) => x.id !== it.id));
  }
}

export function pending(): number {
  return load().length;
}

if (typeof window !== "undefined") {
  window.addEventListener("online", () => void flush());
  document.addEventListener("visibilitychange", () => { if (!document.hidden) void flush(); });
  setInterval(() => void flush(), 20_000);
}

// --------------------------------------------------------- small helpers
export function cacheGet<T>(key: string): T | null {
  try { return JSON.parse(localStorage.getItem("mfp.cache." + key) || "null"); } catch { return null; }
}
export function cacheSet(key: string, v: unknown) {
  localStorage.setItem("mfp.cache." + key, JSON.stringify(v));
}
export function cacheClear() {
  Object.keys(localStorage).filter((k) => k.startsWith("mfp.")).forEach((k) => localStorage.removeItem(k));
}
