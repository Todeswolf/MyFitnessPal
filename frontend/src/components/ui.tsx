import type { ComponentChildren } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";

// ------------------------------------------------------------------ icons
const PATHS: Record<string, string> = {
  today: "M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z",
  plan: "M7 3v3M17 3v3M4 8h16M5 5h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1Zm3 8h3m-3 4h6",
  progress: "M4 19h16M6 16l4-5 3 3 5-7",
  settings: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Zm7.4-3a7.4 7.4 0 0 0-.1-1.2l2-1.6-2-3.4-2.4 1a7.6 7.6 0 0 0-2-1.2L14.5 3h-4l-.4 2.6a7.6 7.6 0 0 0-2 1.2l-2.4-1-2 3.4 2 1.6a7.4 7.4 0 0 0 0 2.4l-2 1.6 2 3.4 2.4-1a7.6 7.6 0 0 0 2 1.2l.4 2.6h4l.4-2.6a7.6 7.6 0 0 0 2-1.2l2.4 1 2-3.4-2-1.6c.1-.4.1-.8.1-1.2Z",
  check: "m5 12.5 4.5 4.5L19 7.5",
  close: "M6 6l12 12M18 6 6 18",
  back: "M15 5 8 12l7 7",
  play: "M8 5v14l11-7z",
  pause: "M8 5h3v14H8zM13 5h3v14h-3z",
  plus: "M12 5v14M5 12h14",
  info: "M12 8h.01M11 12h1v5h1M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Z",
  cloud: "M7 18h10a4 4 0 0 0 .6-8A6 6 0 0 0 6 9.5 4.3 4.3 0 0 0 7 18Z",
  bolt: "M13 3 5 13h6l-1 8 8-10h-6z",
};

export function Icon({ name, size = 24 }: { name: string; size?: number }) {
  const filled = name === "play" || name === "pause" || name === "bolt";
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true"
      fill={filled ? "currentColor" : "none"} stroke={filled ? "none" : "currentColor"}
      stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <path d={PATHS[name]} />
    </svg>
  );
}

// ------------------------------------------------------------- controls
export function Seg<T extends string | number>({ value, options, onChange, label, class: cls }: {
  value: T | null | undefined; options: { v: T; l: string }[]; onChange: (v: T) => void; label: string; class?: string;
}) {
  return (
    <div class={`seg ${cls ?? ""}`} role="group" aria-label={label}>
      {options.map((o) => (
        <button type="button" aria-pressed={value === o.v} onClick={() => onChange(o.v)}>{o.l}</button>
      ))}
    </div>
  );
}

export function Stepper({ value, step, onChange, label, min = 0, max = 999, decimals = 0 }: {
  value: number | null | undefined; step: number; onChange: (v: number | null) => void; label: string;
  min?: number; max?: number; decimals?: number;
}) {
  const [text, setText] = useState(value == null ? "" : String(value));
  useEffect(() => setText(value == null ? "" : String(+value.toFixed(decimals))), [value, decimals]);
  const clamp = (v: number) => Math.min(max, Math.max(min, +v.toFixed(decimals)));
  const bump = (d: number) => onChange(clamp((value ?? 0) + d));
  return (
    <div>
      <div class="stepper-label">{label}</div>
      <div class="stepper">
        <button type="button" aria-label={`${label} verringern`} onClick={() => bump(-step)}>−</button>
        <input inputMode={decimals ? "decimal" : "numeric"} aria-label={label} value={text}
          onInput={(e) => setText((e.target as HTMLInputElement).value)}
          onBlur={() => {
            const v = parseFloat(text.replace(",", "."));
            onChange(Number.isFinite(v) ? clamp(v) : null);
          }} />
        <button type="button" aria-label={`${label} erhöhen`} onClick={() => bump(step)}>+</button>
      </div>
    </div>
  );
}

export function Sheet({ open, onClose, children, label }: { open: boolean; onClose: () => void; children: ComponentChildren; label: string }) {
  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [open]);
  if (!open) return null;
  return (
    <div class="sheet-backdrop" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div class="sheet" role="dialog" aria-modal="true" aria-label={label}>{children}</div>
    </div>
  );
}

export function Toasts() {
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => {
    let t: number | undefined;
    const h = (e: Event) => {
      setMsg((e as CustomEvent).detail);
      clearTimeout(t);
      t = window.setTimeout(() => setMsg(null), 3500);
    };
    window.addEventListener("mfp:toast", h);
    return () => window.removeEventListener("mfp:toast", h);
  }, []);
  return msg ? <div class="toast" role="status">{msg}</div> : null;
}

export const toast = (m: string) => window.dispatchEvent(new CustomEvent("mfp:toast", { detail: m }));

export function vibrate(p: number | number[]) {
  try { navigator.vibrate?.(p); } catch { /* not supported */ }
}

let audioCtx: AudioContext | null = null;
export function beep(freq = 880, ms = 160) {
  try {
    audioCtx ??= new AudioContext();
    const o = audioCtx.createOscillator();
    const g = audioCtx.createGain();
    o.frequency.value = freq;
    g.gain.value = 0.08;
    o.connect(g).connect(audioCtx.destination);
    o.start();
    o.stop(audioCtx.currentTime + ms / 1000);
  } catch { /* ignore */ }
}

export function fmtTime(s: number) {
  s = Math.max(0, Math.round(s));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export function fmtDate(iso: string, opts: Intl.DateTimeFormatOptions = { day: "2-digit", month: "2-digit" }) {
  return new Date(iso + "T12:00:00").toLocaleDateString("de-DE", opts);
}

export const fmtNum = (v: number | null | undefined, d = 1) =>
  v == null ? "–" : v.toLocaleString("de-DE", { maximumFractionDigits: d, minimumFractionDigits: 0 });

// ------------------------------------------------------------------ chart
export interface Series {
  name: string;
  color: string;
  points: { date: string; value: number; sd?: number | null }[];
  style?: "line" | "dots";
}

const W = 340, H = 180, PL = 36, PR = 10, PT = 10, PB = 22;

/** Minimal time-series chart: one y-axis, thin 2px lines, uncertainty band,
 *  tap/hover crosshair with a readout above the plot. */
export function LineChart({ series, unit, label, height = H }: { series: Series[]; unit: string; label: string; height?: number }) {
  const [hover, setHover] = useState<number | null>(null);
  const svg = useRef<SVGSVGElement>(null);
  const all = series.flatMap((s) => s.points);
  const geo = useMemo(() => {
    if (!all.length) return null;
    const ts = all.map((p) => +new Date(p.date));
    let t0 = Math.min(...ts), t1 = Math.max(...ts);
    if (t1 === t0) { t0 -= 86400e3 * 3; t1 += 86400e3 * 3; }
    const lo = Math.min(...all.map((p) => p.value - (p.sd ?? 0)));
    const hi = Math.max(...all.map((p) => p.value + (p.sd ?? 0)));
    const pad = (hi - lo) * 0.12 || Math.max(1, Math.abs(hi) * 0.05);
    const y0 = lo - pad, y1 = hi + pad;
    const x = (d: string) => PL + ((+new Date(d) - t0) / (t1 - t0)) * (W - PL - PR);
    const y = (v: number) => PT + (1 - (v - y0) / (y1 - y0)) * (height - PT - PB);
    const ticks = niceTicks(y0, y1, 4);
    const dates = [...new Set(all.map((p) => p.date))].sort();
    return { x, y, ticks, dates, t0, t1 };
  }, [series, height]);

  if (!geo) return <p class="muted small">Noch keine Daten.</p>;
  const { x, y, ticks, dates } = geo;
  const hd = hover != null ? dates[hover] : null;

  const move = (e: PointerEvent) => {
    const r = svg.current!.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * W;
    let best = 0, bd = Infinity;
    dates.forEach((d, i) => { const dd = Math.abs(x(d) - px); if (dd < bd) { bd = dd; best = i; } });
    setHover(best);
  };

  const readout = hd
    ? `${fmtDate(hd, { day: "2-digit", month: "short", year: "2-digit" })}: ` +
      series.map((s) => {
        const p = s.points.find((q) => q.date === hd);
        return p ? `${series.length > 1 ? s.name + " " : ""}${fmtNum(p.value)} ${unit}${p.sd ? ` (±${fmtNum(p.sd)})` : ""}` : null;
      }).filter(Boolean).join(" · ")
    : (() => {
        const s = series[series.length - 1];
        const p = s.points[s.points.length - 1];
        return p ? `Aktuell: ${fmtNum(p.value)} ${unit}` : "";
      })();

  return (
    <figure class="stack" style={{ margin: 0, gap: "6px" }}>
      <div class="chart-tip" aria-live="polite">{readout}</div>
      <svg ref={svg} class="chart" viewBox={`0 0 ${W} ${height}`} role="img" aria-label={label}
        onPointerMove={move} onPointerDown={move} onPointerLeave={() => setHover(null)}>
        <g class="grid">
          {ticks.map((t) => <line x1={PL} x2={W - PR} y1={y(t)} y2={y(t)} />)}
        </g>
        <g class="axis">
          {ticks.map((t) => <text x={PL - 6} y={y(t) + 3} text-anchor="end">{fmtNum(t, 1)}</text>)}
          {[dates[0], dates[dates.length - 1]].filter((d, i, a) => a.indexOf(d) === i).map((d, i) => (
            <text x={x(d)} y={height - 6} text-anchor={dates.length === 1 ? "middle" : i === 0 ? "start" : "end"}>{fmtDate(d)}</text>
          ))}
        </g>
        {series.map((s) => {
          const pts = s.points;
          const band = pts.some((p) => p.sd)
            ? `M${pts.map((p) => `${x(p.date)},${y(p.value + (p.sd ?? 0))}`).join("L")}L${[...pts].reverse().map((p) => `${x(p.date)},${y(p.value - (p.sd ?? 0))}`).join("L")}Z`
            : null;
          return (
            <g>
              {band && <path class="band" d={band} fill={s.color} />}
              {s.style === "dots"
                ? pts.map((p) => <circle cx={x(p.date)} cy={y(p.value)} r={2.5} fill={s.color} opacity={0.55} />)
                : <path class="line" stroke={s.color} d={`M${pts.map((p) => `${x(p.date)},${y(p.value)}`).join("L")}`} />}
              {s.style !== "dots" && pts.length > 0 && (
                <circle cx={x(pts[pts.length - 1].date)} cy={y(pts[pts.length - 1].value)} r={4} fill={s.color} stroke="var(--surface)" stroke-width="2" />
              )}
            </g>
          );
        })}
        {hd && (
          <g>
            <line x1={x(hd)} x2={x(hd)} y1={PT} y2={height - PB} stroke="var(--muted)" stroke-dasharray="3 3" />
            {series.map((s) => {
              const p = s.points.find((q) => q.date === hd);
              return p ? <circle cx={x(hd)} cy={y(p.value)} r={5} fill={s.color} stroke="var(--surface)" stroke-width="2" /> : null;
            })}
          </g>
        )}
      </svg>
      {series.length > 1 && (
        <div class="legend">
          {series.map((s) => <span><i class={s.style === "dots" ? "dotted" : ""} style={{ background: s.color }} />{s.name}</span>)}
        </div>
      )}
    </figure>
  );
}

function niceTicks(lo: number, hi: number, n: number): number[] {
  const span = hi - lo || 1;
  const raw = span / n;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => span / s <= n + 1) ?? raw;
  const out = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) out.push(+v.toFixed(6));
  return out;
}
