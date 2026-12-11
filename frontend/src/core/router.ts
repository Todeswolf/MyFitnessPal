// The app's "server", running inside the browser. It accepts the same
// requests the former HTTP API did (method + "/api/..." path + JSON body),
// so the views did not need to change: lib/api.ts calls handle() instead of
// fetch(). Every write runs in one SQLite transaction.

import { catalogPayload } from "./catalog";
import { addDays, isIsoDate } from "./dates";
import type { DB } from "./db";
import { Conflict, Invalid, NotFound, Services, type Env } from "./services";
import * as V from "./validate";

export class ApiError extends Error {
  constructor(public status: number, message: string, public data?: any) {
    super(message);
  }
}

export interface RouterEnv extends Env {
  today(): string;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

type Handler = (p: string[], body: any, q: URLSearchParams) => unknown;
interface Route { method: string; re: RegExp; write: boolean; fn: Handler }

export class LocalApi {
  readonly svc: Services;
  private routes: Route[] = [];

  constructor(private db: DB, private env: RouterEnv) {
    this.svc = new Services(db, env);
    const s = this.svc;
    const r = (method: string, path: string, write: boolean, fn: Handler) =>
      this.routes.push({ method, re: new RegExp("^" + path.replace(/\{[a-z]+\}/g, "([^/]+)") + "$"), write, fn });

    r("GET", "/api/catalog", false, () => catalogPayload());
    r("GET", "/api/profile", true, () => s.getProfile());
    r("PUT", "/api/profile", true, (_, b) => s.updateProfile(V.parse(V.ProfileIn, b), env.today()));
    r("PUT", "/api/readiness/{day}", true, ([day], b) => s.putReadiness(this.day(day), V.parse(V.ReadinessIn, b)));
    r("PUT", "/api/body/{day}", true, ([day], b) => {
      const d = this.day(day);
      const body = V.parse<{ weight_kg: number | null; waist_cm: number | null }>(V.BodyIn, b);
      if (body.weight_kg === null && body.waist_cm === null) throw new Invalid("Kein Wert angegeben");
      s.putBody(d, body.weight_kg, body.waist_cm);
      return s.bodySummary(env.today());
    });
    r("GET", "/api/today", true, () => s.todayOverview(env.today()));
    r("POST", "/api/workouts", true, (_, b) => s.createWorkout(V.parse<{ type: string }>(V.WorkoutIn, b).type, env.today()));
    r("GET", "/api/workouts", false, (_, __, q) => s.listWorkouts(Math.max(1, Math.min(Number(q.get("limit") ?? 50) || 50, 500))));
    r("GET", "/api/workouts/{id}", false, ([wid]) => s.getWorkout(wid));
    r("PUT", "/api/workouts/{id}/sets/{id}", true, ([wid, sid], b) => {
      if (!UUID_RE.test(sid)) throw new Invalid("Ungültige Satz-ID");
      return s.upsertSet(wid, sid, V.parse(V.SetIn, b));
    });
    r("DELETE", "/api/workouts/{id}/sets/{id}", true, ([wid, sid]) => { s.deleteSet(wid, sid); return { ok: true }; });
    r("POST", "/api/workouts/{id}/finish", true, ([wid], b) => {
      const f = V.parse<{ session_rpe: number; duration_min: number; notes: string | null }>(V.FinishIn, b);
      return s.finishWorkout(wid, f.session_rpe, f.duration_min, f.notes, env.today());
    });
    r("POST", "/api/workouts/{id}/abandon", true, ([wid]) => { s.abandonWorkout(wid); return { ok: true }; });
    r("GET", "/api/progress", false, () => s.progress(env.today()));
  }

  private day(s: string): string {
    if (!isIsoDate(s)) throw new Invalid("Ungültiges Datum");
    const t = this.env.today();
    if (s > addDays(t, 1) || s < addDays(t, -366)) throw new Invalid("Datum außerhalb des erlaubten Bereichs");
    return s;
  }

  /** Returns [result, wroteSomething]. Throws ApiError with an HTTP-like status. */
  handle(method: string, url: string, body?: unknown): [unknown, boolean] {
    const [path, qs] = url.split("?");
    for (const rt of this.routes) {
      if (rt.method !== method) continue;
      const m = rt.re.exec(path);
      if (!m) continue;
      const params = m.slice(1).map(decodeURIComponent);
      try {
        const out = rt.write ? this.db.tx(() => rt.fn(params, body, new URLSearchParams(qs))) : rt.fn(params, body, new URLSearchParams(qs));
        // JSON round trip: callers get plain data, never live references.
        return [out === undefined ? null : JSON.parse(JSON.stringify(out)), rt.write];
      } catch (e) {
        throw toApiError(e);
      }
    }
    throw new ApiError(404, `Unbekannter Pfad: ${method} ${path}`);
  }
}

export function toApiError(e: unknown): ApiError {
  if (e instanceof ApiError) return e;
  if (e instanceof NotFound) return new ApiError(404, e.message);
  if (e instanceof Conflict) return new ApiError(409, e.message, { message: e.message, ...e.data });
  if (e instanceof Invalid || e instanceof V.ValidationError) return new ApiError(422, e.message);
  console.error(e);
  return new ApiError(500, e instanceof Error ? e.message : String(e));
}
