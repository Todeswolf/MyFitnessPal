// Calendar dates as ISO strings ("2026-01-05"). All arithmetic is done in UTC
// day numbers, so daylight-saving changes can never shift a day.

const DAY = 86_400_000;

export const dayNum = (d: string): number => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)) / DAY;
export const fromDayNum = (n: number): string => new Date(n * DAY).toISOString().slice(0, 10);
export const addDays = (d: string, n: number): string => fromDayNum(dayNum(d) + n);
export const diffDays = (a: string, b: string): number => dayNum(a) - dayNum(b);
/** Python date.weekday(): Monday = 0 … Sunday = 6. */
export const weekday = (d: string): number => (new Date(dayNum(d) * DAY).getUTCDay() + 6) % 7;
export const isIsoDate = (s: string): boolean =>
  /^\d{4}-\d{2}-\d{2}$/.test(s) && fromDayNum(dayNum(s)) === s;

/** The user's local calendar day (the phone's time zone). */
export function localToday(now = new Date()): string {
  const y = now.getFullYear(), m = now.getMonth() + 1, d = now.getDate();
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/** UTC timestamp in the same format the Python version stored: 2026-01-05T12:00:00+00:00 */
export const isoUtc = (t: Date): string => t.toISOString().slice(0, 19) + "+00:00";
