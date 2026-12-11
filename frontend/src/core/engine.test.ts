// Unit tests for the pure training engine (ported from the former pytest suite).
import { describe, expect, it } from "vitest";
import * as A from "./adaptation";
import * as C from "./catalog";
import { addDays } from "./dates";
import autoreg from "./fixtures/autoreg_cases.json";
import pyround from "./fixtures/pyround_cases.json";
import { fmean, pstdev, pyRound } from "./num";
import { buildPrescription, planContext } from "./planner";
import * as S from "./strength";
import { blockInstructions } from "../lib/instructions";

const work = (b: { sets: { type: string }[] }) => b.sets.filter((s) => s.type === "work") as any[];

describe("numerics match Python", () => {
  it("pyRound reproduces Python round() on 4000 cases", () => {
    for (const [x, nd, want] of pyround as [number, number, number][]) expect(pyRound(x, nd), `round(${x}, ${nd})`).toBe(want);
  });
  it("fmean / pstdev", () => {
    expect(fmean([1, 2, 3, 4])).toBe(2.5);
    expect(pstdev([2, 4, 4, 4, 5, 5, 7, 9])).toBe(2);
  });
});

describe("strength", () => {
  it("epley round trip", () => {
    const e = S.epley1rm(100, 5, 2);
    expect(e).toBeCloseTo(100 * (1 + 7 / 30), 9);
    expect(S.loadFor(e, 5, 2)).toBeCloseTo(100, 9);
    expect(S.rtfFor(e, 100)).toBeCloseTo(7, 9);
    expect(S.epley1rm(120, 1, 0)).toBe(120);
  });

  for (const c of autoreg as { fn: string; args: number[]; expected: number }[]) {
    it(`${c.fn}(${c.args.join(", ")}) = ${c.expected}`, () => {
      const a = c.args;
      const got = c.fn === "next_load" ? S.nextLoad(a[0], a[1], a[2], a[3], a[4], a[5]) : S.nextRepsBodyweight(a[0], a[1], a[2], a[3], a[4]);
      expect(got).toBeCloseTo(c.expected, 9);
    });
  }

  it("next load is clamped to ±10 %", () => {
    expect(S.nextLoad(100, 1, 0, 10, 3, 2.5)).toBe(90);
    expect(S.nextLoad(100, 20, 5, 3, 1, 2.5)).toBe(110);
  });

  it("kalman converges and shrinks variance", () => {
    let est: S.Estimate | null = null;
    for (let i = 0; i < 10; i++) est = S.update(est, 120, 0.03);
    expect(est!.mean).toBeCloseTo(120, 6);
    expect(S.sd(est!)).toBeLessThan(0.02 * 120);
  });

  it("kalman weights reliable observations more", () => {
    const prior = { mean: 100, var: 16 };
    const precise = S.update(prior, 110, S.measurementRelSd(3, 0, { test: true }));
    const noisy = S.update(prior, 110, S.measurementRelSd(14, 4));
    expect(precise.mean).toBeGreaterThan(noisy.mean);
    expect(noisy.mean).toBeGreaterThan(100);
  });

  it("predict inflates variance with time", () => {
    const e = { mean: 100, var: 1 };
    expect(S.predict(e, 30).var).toBeGreaterThan(S.predict(e, 3).var);
    expect(S.predict(e, 3).var).toBeGreaterThan(e.var);
  });

  it("session observation uses the best (least fatigued) set", () => {
    const obs = [{ load: 80, reps: 8, rir: 2, test: false }, { load: 80, reps: 6, rir: 2, test: false }, { load: 80, reps: 5, rir: 1, test: false }];
    expect(S.sessionObservation(obs)![0]).toBeCloseTo(S.epley1rm(80, 8, 2), 9);
  });

  const push = C.FAMILIES.push.map((e) => [e, C.EXERCISES[e].bw_factor!] as [string, number]);
  it("chooses the hardest feasible variation", () => {
    const ch = S.chooseVariation(0.64 * 90 * 1.5, 90, push, "pushup", 2, 6, 20);
    expect(ch.exercise_id).toBe("pushup");
    expect(ch.target_reps).toBeGreaterThanOrEqual(6);
    const strong = S.chooseVariation(0.74 * 90 * (1 + 14 / 30), 90, push, "pushup_decline", 2, 6, 20);
    expect(C.EXERCISES[strong.exercise_id].bw_factor).toBeGreaterThanOrEqual(0.74);
  });

  it("weight loss makes bodyweight work easier", () => {
    const cap = 0.64 * 100 * (1 + 8 / 30);
    const f = (c: S.BWChoice) => C.EXERCISES[c.exercise_id].bw_factor!;
    expect(f(S.chooseVariation(cap, 90, push, "pushup", 2, 6, 20))).toBeGreaterThanOrEqual(f(S.chooseVariation(cap, 100, push, "pushup", 2, 6, 20)));
    expect(S.rtfFor(cap, 0.64 * 90)).toBeGreaterThan(S.rtfFor(cap, 0.64 * 100));
  });

  it("hysteresis prevents flip-flopping", () => {
    const ladder: [string, number][] = [["a", 0.5], ["b", 0.6]];
    const cap = 0.6 * 100 * (1 + 8.5 / 30);
    expect(S.chooseVariation(cap, 100, ladder, "a", 2, 6, 20).exercise_id).toBe("a");
    expect(S.chooseVariation(cap, 100, ladder, "b", 2, 6, 20).exercise_id).toBe("b");
  });

  it("hold levels up", () => {
    const [lvl, secs, cap] = S.holdPrescription(80, 1, 5);
    expect(lvl).toBe(2);
    expect(cap).toBeCloseTo(48, 9);
    expect(secs).toBeGreaterThanOrEqual(20);
  });
});

describe("adaptation", () => {
  it("readiness: absolute, then personal", () => {
    expect(A.readinessClass(A.readinessComposite({ sleep_quality: 4, energy: 4, soreness: 2, stress: 2 }), [])[0]).toBe("green");
    expect(A.readinessClass(A.readinessComposite({ sleep_quality: 1, energy: 2, soreness: 5, stress: 5 }), [])[0]).toBe("red");
    const [cls, z] = A.readinessClass(3.5, [4.5, 4.25, 4.5, 4.75, 4.5, 4.5, 4.25, 4.5]);
    expect(["yellow", "red"]).toContain(cls);
    expect(z!).toBeLessThan(0);
    expect(A.readinessClass(4.5, [], 4.5)[0]).toBe("yellow");
  });

  it("weight trend smooths and slopes", () => {
    const pts: A.Point[] = Array.from({ length: 28 }, (_, i) => [addDays("2026-01-01", i), 100 - 0.1 * i + (i % 2 ? 0.8 : -0.8)]);
    const tr = A.weightTrend(pts);
    for (let i = 0; i < tr.length - 1; i++) expect(Math.abs(tr[i + 1][1] - tr[i][1])).toBeLessThan(0.3);
    expect(Math.abs(A.slopePerWeek(pts)! + 0.7)).toBeLessThan(0.15);
  });

  it("benchmark timing stays within 4–6 weeks", () => {
    const sb = (w: number, d: number, s: number) => A.shouldBenchmark({ weeks_done: w, readiness_drop: d, stagnant_fraction: s, adherence: 1 })[0];
    expect([sb(3, 1, 1), sb(6, 0, 0), sb(4, 0, 0), sb(4, 0, 0.6), sb(4, 0.5, 0), sb(5, 0, 0.2), sb(5, 0, 0.5)])
      .toEqual([false, true, false, true, true, false, true]);
  });

  it.each([
    [0.05, true, 0.9, 0, 0], [0, true, 0.9, 0, 1], [0, true, 0.9, 2, 2], [0, false, 0.9, 0, -1], [0, true, 0.5, 1, 1],
  ])("recalibrate volume (progress %s, recovered %s, adherence %s, current %s) -> %s", (p, rec, adh, cur, want) => {
    expect(A.recalibrateVolume(cur, { group: "x", progress: p, recovered: rec, adherence: adh })[0]).toBe(want);
  });

  it("conditioning progressions", () => {
    expect([A.hiitNextLevel(2, 8, 6, true), A.hiitNextLevel(2, 8, 8, true), A.hiitNextLevel(2, 8, 9.5, true)]).toEqual([3, 2, 1]);
    expect(A.zone2NextMinutes(30, 3, true, 25, 60, 5)).toBe(35);
    expect(A.zone2NextMinutes(60, 3, true, 25, 60, 5)).toBe(60);
  });

  it("VO2max estimates are plausible", () => {
    expect(A.vo2maxCooper(2400)).toBeCloseTo(42.4, 1);
    const v = A.vo2maxUkk(17.5, 140, 38, 29, "m");
    expect(v > 25 && v < 50).toBe(true);
  });

  it("RIR ramp", () => {
    expect([1, 2, 3, 4, 5].map((w) => A.targetRir(w, "main", false))).toEqual([3, 2, 2, 1, 1]);
    expect(A.targetRir(4, "main", true)).toBe(3);
  });
});

describe("planner", () => {
  it("gym without data calibrates", () => {
    const p = buildPrescription(planContext("gym_a"));
    expect(p.blocks.every((b) => b.calibrate)).toBe(true);
    expect(p.blocks.every((b) => b.sets.every((s) => s.load === null))).toBe(true);
  });

  it("gym with e1RM has warm-ups and loads", () => {
    const sq = buildPrescription(planContext("gym_a", { week: 2, e1rm: { back_squat: 120 } })).blocks[0];
    expect(sq.sets.filter((s) => s.type === "warmup")).toHaveLength(3);
    expect(work(sq)).toHaveLength(3);
    expect(work(sq)[0].load).toBe(S.roundTo(S.loadFor(120, 6, 2), 2.5));
  });

  it("red readiness reduces volume and raises RIR", () => {
    const g = work(buildPrescription(planContext("gym_a", { e1rm: { back_squat: 120 } })).blocks[0]);
    const r = work(buildPrescription(planContext("gym_a", { e1rm: { back_squat: 120 }, readiness: "red" })).blocks[0]);
    expect(r.length).toBeLessThan(g.length);
    expect(r[0].rir).toBeGreaterThan(g[0].rir);
    expect(r[0].load).toBeLessThan(g[0].load);
  });

  it("volume adjustment applies per group", () => {
    const p = buildPrescription(planContext("gym_a", { volume_adj: { push: 1 } }));
    const by = Object.fromEntries(p.blocks.map((b) => [b.key, work(b).length]));
    expect([by.a_hpush, by.a_squat]).toEqual([4, 3]);
  });

  it("gym benchmark has AMRAP tests", () => {
    const p = buildPrescription(planContext("bench_gym_a", { e1rm: { back_squat: 120, bench_press: 90 } }));
    const tests = p.blocks.filter((b) => b.test);
    expect(tests.map((b) => b.key).sort()).toEqual(["a_hpush", "a_squat"]);
    expect(tests[0].sets[tests[0].sets.length - 1].type).toBe("test");
  });

  it("home strength respects equipment and impact", () => {
    const p = buildPrescription(planContext("home_strength", { equipment: { door: false, table: false } }));
    const pull = p.blocks.find((b) => b.family === "pull")!;
    expect(pull.ladder!.every((e) => C.EXERCISES[e].needs === null)).toBe(true);
    const h = buildPrescription(planContext("hiit", { low_impact: true }));
    expect(h.blocks[0].interval!.moves).not.toContain("Burpees");
  });

  it.each(Object.keys(C.WORKOUT_TYPES))("type %s builds", (t) => {
    const p = buildPrescription(planContext(t));
    expect(p.blocks.length).toBeGreaterThan(0);
    expect(p.title).toBeTruthy();
  });
});

describe("programme Rekomposition (planner)", () => {
  it("benchmark: 10-rep max test, then the normal work sets", () => {
    const p = buildPrescription(planContext("bench_gym_a", { program: "rekomp", program_week: 6, week: 5, e1rm: { leg_press: 150 } }));
    const lp = p.blocks[0];
    const types = lp.sets.map((x) => x.type);
    expect(types.filter((t) => t === "test")).toHaveLength(1);
    expect(types.filter((t) => t === "work")).toHaveLength(2);
    const testSet = lp.sets.find((x) => x.type === "test")!;
    expect(testSet.load).toBe(S.roundTo(S.loadFor(150, 10, 0), 5));
  });

  it("finding the weight: 4+ in reserve means 20 % more, otherwise a wider guard rail", () => {
    expect(S.calibrationLoad(20, 10, 4, 10, 3, 2.5)).toBe(25);
    expect(S.calibrationLoad(10, 10, 4, 10, 3, 2.5)).toBe(12.5);
    expect(S.calibrationLoad(40, 3, 0, 10, 3, 2.5)).toBe(32.5); // only 3 reps: −20 % cap, not −10 %
    expect(S.nextLoad(40, 3, 0, 10, 3, 2.5)).toBe(35);             // normal sets keep ±10 %
  });
});

describe("instructions", () => {
  it("say what to do and what to enter", () => {
    const p = buildPrescription(planContext("gym_a", { program: "rekomp", e1rm: { lat_pulldown: 35.8 } }));
    const how = blockInstructions(p.blocks[2]);
    expect(how[0]).toBe("3 Sätze: 25 kg × 10 Wiederholungen. Richtig ist es, wenn danach noch 3 Wiederholungen gegangen wären.");
    expect(how.join(" ")).toContain("Pause 2 min");
    expect(blockInstructions(p.blocks[0])[0]).toContain("Gewicht finden");
    const home = buildPrescription(planContext("home_strength", { program: "rekomp" }));
    const z = home.blocks.filter((b) => b.superset === "Z");
    expect(blockInstructions(z[0], z).at(-1)).toContain("Z2");
    expect(blockInstructions(z[5], z).at(-1)).toContain("2 min Pause, dann die nächste Runde ab Z1");
  });
});
