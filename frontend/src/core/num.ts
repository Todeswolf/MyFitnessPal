// Small numeric helpers that reproduce Python semantics exactly. The training
// logic was first written (and validated) in Python; the golden scenario test
// requires bit-for-bit identical rounding.

/** Python's round(x, nd): round half to even, on the exact binary value. */
export function pyRound(x: number, nd = 0): number {
  if (!Number.isFinite(x)) return x;
  if (nd === 0) {
    if (Math.abs(x - Math.trunc(x)) === 0.5) { // exact tie -> even
      const f = Math.floor(x);
      return f % 2 === 0 ? f : f + 1;
    }
    return Math.round(x);
  }
  // Note: x * 10**nd is itself rounded (101.35 * 10 === 1013.5 although
  // 101.35 is really 101.34999…), so ties must be detected on the exact
  // decimal expansion of x. toFixed() works on the exact binary value.
  const exact = Math.abs(x).toFixed(Math.min(100, nd + 60));
  const [intPart, frac] = exact.split(".");
  if (/^50*$/.test(frac.slice(nd))) {
    const truncated = intPart + "." + frac.slice(0, nd);
    const lastDigit = Number(truncated[truncated.length - 1]);
    const mag = lastDigit % 2 === 0 ? Number(truncated) : Number(Math.abs(x).toFixed(nd));
    return x < 0 ? -mag : mag;
  }
  return Number(x.toFixed(nd)); // toFixed rounds the exact binary value, like Python
}

/** Same semantics as JS Math.round, used where the Python code had round_half_up. */
export const roundHalfUp = (x: number) => Math.floor(x + 0.5);

/** Python statistics.fmean (exactly rounded sum). */
export function fmean(xs: number[]): number {
  return fsum(xs) / xs.length;
}

/** Neumaier-compensated sum – matches Python's math.fsum for realistic inputs. */
export function fsum(xs: number[]): number {
  let s = 0, c = 0;
  for (const x of xs) {
    const t = s + x;
    c += Math.abs(s) >= Math.abs(x) ? (s - t) + x : (x - t) + s;
    s = t;
  }
  return s + c;
}

/** Python statistics.pstdev (population standard deviation). */
export function pstdev(xs: number[]): number {
  const mu = fmean(xs);
  return Math.sqrt(fsum(xs.map((x) => (x - mu) ** 2)) / xs.length);
}

/** Python f"{x:+.1f}" */
export function signed1(x: number): string {
  const neg = x < 0 || Object.is(x, -0);
  return (neg ? "-" : "+") + Math.abs(x).toFixed(1);
}
