// Plain step-by-step instructions for one block of a session: what to do, and what
// to enter. Derived from the prescription, so they always match the numbers shown.
import type { Block } from "./types";

const kg = (x: number) => `${String(Math.round(x * 100) / 100).replace(".", ",")} kg`;
const rest = (s: number) => (s >= 60 && s % 60 === 0 ? `${s / 60} min` : s > 60 ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")} min` : `${s} s`);
const reserve = (r: number) => (r === 0 ? "keine Wiederholung mehr" : r === 1 ? "noch 1 Wiederholung" : `noch ${r} Wiederholungen`);

/** `circuit`: the blocks of the same superset/circuit, in order (empty if none). */
export function blockInstructions(b: Block, circuit: Block[] = []): string[] {
  const work = b.sets.filter((s) => s.type === "work");
  const warm = b.sets.filter((s) => s.type === "warmup");
  const test = b.sets.find((s) => s.type === "test");
  const r = b.target_rir ?? 2;
  const perHand = b.per_hand ? " je Hand" : "";
  const out: string[] = [];

  if (b.kind === "loaded") {
    if (warm.length) out.push(`Aufwärmen: ${warm.map((s) => `${kg(s.load ?? 0)} × ${s.reps}`).join(", ")} – locker, nur ✓ tippen.`);
    if (test) {
      out.push(`Testsatz: ${kg(test.load ?? 0)}${perHand}, so viele saubere Wiederholungen wie möglich. `
        + "Hör auf, sobald die nächste nicht mehr sauber wäre. Trag die Zahl ein.");
      if (work.length) out.push(`Danach ${work.length} normale${work.length === 1 ? "r Satz" : " Sätze"} mit ${kg(work[0].load ?? 0)}${perHand} × ${work[0].reps}, Pause ${rest(b.rest_s ?? 120)}.`);
      return out;
    }
    const reps = work[0]?.reps ?? b.rep_min ?? 10;
    if (b.calibrate) {
      out.push(`Gewicht finden: Nimm ein Gewicht, das sich leicht anfühlt, und mach ${reps} Wiederholungen.`);
      out.push(`Trag ein, wie viele noch gegangen wären. Bei „4+“ schlägt die App für den nächsten Satz ca. 20 % mehr vor, `
        + `sonst rechnet sie das Gewicht für ${reps} Wdh. mit ${reserve(r)} aus.`);
      out.push(`Die restlichen Sätze machst du mit dem vorgeschlagenen Gewicht. Pause ${rest(b.rest_s ?? 120)}.`);
      return out;
    }
    out.push(`${work.length} Sätze: ${kg(work[0]?.load ?? 0)}${perHand} × ${reps} Wiederholungen. `
      + `Richtig ist es, wenn danach ${reserve(r)} gegangen wäre${r === 1 ? "" : "n"}.`);
    out.push("Eintragen: Passt es, nur ✓ tippen. Sonst die geschafften Wdh. und die Reserve ändern – "
      + "die App passt das Gewicht für den nächsten Satz an.");
    out.push(`Pause ${rest(b.rest_s ?? 120)} (Timer startet automatisch). Wenn ${b.rep_max ?? reps} Wdh. leicht gehen, erhöht die App von selbst.`);
    return out;
  }

  if (b.kind === "bodyweight") {
    if (test) return ["Test: ein Satz, so viele saubere Wiederholungen wie möglich. Trag die Zahl ein.", "Danach 3 min Pause."];
    const reps = work[0]?.reps ?? b.rep_min ?? 10;
    out.push(`${work.length} × ${reps} Wiederholungen, danach ${reserve(r)} in Reserve. `
      + "Variante wie angezeigt – wechselt die App sie, ist das Absicht.");
    out.push(b.calibrate
      ? "Erstes Mal: Trag ein, wie viele Wdh. du wirklich geschafft hast und wie viele noch gegangen wären – "
        + "die App passt die nächsten Sätze und das nächste Training daran an."
      : "Eintragen: Passt es, nur ✓ tippen. Sonst Wdh. und Reserve anpassen.");
  } else if (b.kind === "hold") {
    if (test) return ["Test: so lange halten, wie es sauber geht. Trag die Sekunden ein."];
    out.push(`${work.length} × ${work[0]?.seconds ?? 30} s halten. Geschafft: ✓ tippen. Sonst die gehaltenen Sekunden eintragen.`);
  } else {
    return out;
  }
  if (circuit.length > 2) {
    const pos = circuit.findIndex((o) => o.key === b.key);
    out.push(pos < circuit.length - 1
      ? `Danach direkt weiter zu ${b.superset}${pos + 2} (die App öffnet die Übung).`
      : `Danach ${rest(b.rest_s ?? 120)} Pause, dann die nächste Runde ab ${b.superset}1.`);
  } else if (circuit.length === 2) {
    out.push(`Im Wechsel mit der Partnerübung, Pause ${rest(b.rest_s ?? 75)} nach jedem Paar.`);
  } else {
    out.push(`Pause ${rest(b.rest_s ?? 75)}.`);
  }
  return out;
}
