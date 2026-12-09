import { describe, expect, it } from "vitest";
import cases from "../../../backend/tests/fixtures/autoreg_cases.json";
import { nextLoad, nextRepsBodyweight } from "./autoreg";

describe("autoreg parity with Python engine", () => {
  for (const c of cases as { fn: string; args: number[]; expected: number }[]) {
    it(`${c.fn}(${c.args.join(", ")}) = ${c.expected}`, () => {
      const a = c.args;
      const got = c.fn === "next_load"
        ? nextLoad(a[0], a[1], a[2], a[3], a[4], a[5])
        : nextRepsBodyweight(a[0], a[1], a[2], a[3], a[4]);
      expect(got).toBeCloseTo(c.expected, 6);
    });
  }
});
