// Data export for analysis (CSV in "tidy" format) and backups (.sqlite).
// A tiny ZIP writer bundles all CSV files into one download.

import type { DB } from "./db";

export const EXPORT_TABLES: Record<string, string> = {
  workouts: "SELECT id, mesocycle_id, meso_week, date, type, status, started_at, finished_at, readiness_class,"
    + " session_rpe, duration_min, notes, prescription_json, result_json FROM workouts",
  sets: "SELECT s.*, e.date AS workout_date, e.type AS workout_type FROM sets s JOIN workouts e ON e.id=s.workout_id",
  readiness: "SELECT * FROM readiness",
  body_metrics: "SELECT * FROM body_metrics",
  state_history: "SELECT * FROM state_history",
  benchmarks: "SELECT * FROM benchmarks",
  mesocycles: "SELECT * FROM mesocycles",
};

function csvCell(v: unknown): string {
  if (v === null || v === undefined) return "";
  if (v instanceof Uint8Array) return "";
  const s = String(v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function tableCsv(db: DB, table: string): string {
  const st = db.raw.prepare(EXPORT_TABLES[table] + " ORDER BY 1");
  try {
    const lines = [st.getColumnNames().map(csvCell).join(",")];
    while (st.step()) lines.push(st.get().map(csvCell).join(","));
    return lines.join("\r\n") + "\r\n";
  } finally {
    st.free();
  }
}

// ------------------------------------------------------------- ZIP (stored)
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of data) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** Minimal ZIP archive without compression ("stored"); fine for a few MB of CSV. */
export function zip(files: { name: string; data: Uint8Array }[]): Uint8Array {
  const enc = new TextEncoder();
  const parts: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const f of files) {
    const name = enc.encode(f.name);
    const crc = crc32(f.data);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(6, 0x0800, true); // UTF-8 names
    local.setUint32(14, crc, true);
    local.setUint32(18, f.data.length, true);
    local.setUint32(22, f.data.length, true);
    local.setUint16(26, name.length, true);
    parts.push(new Uint8Array(local.buffer), name, f.data);

    const cd = new DataView(new ArrayBuffer(46));
    cd.setUint32(0, 0x02014b50, true);
    cd.setUint16(4, 20, true);
    cd.setUint16(6, 20, true);
    cd.setUint16(8, 0x0800, true);
    cd.setUint32(16, crc, true);
    cd.setUint32(20, f.data.length, true);
    cd.setUint32(24, f.data.length, true);
    cd.setUint16(28, name.length, true);
    cd.setUint32(42, offset, true);
    central.push(new Uint8Array(cd.buffer), name);
    offset += 30 + name.length + f.data.length;
  }
  const cdSize = central.reduce((n, p) => n + p.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, cdSize, true);
  end.setUint32(16, offset, true);
  const all = [...parts, ...central, new Uint8Array(end.buffer)];
  const out = new Uint8Array(all.reduce((n, p) => n + p.length, 0));
  let pos = 0;
  for (const p of all) { out.set(p, pos); pos += p.length; }
  return out;
}

export function csvZip(db: DB): Uint8Array {
  const enc = new TextEncoder();
  return zip(Object.keys(EXPORT_TABLES).map((t) => ({ name: `mfp_${t}.csv`, data: enc.encode(tableCsv(db, t)) })));
}
