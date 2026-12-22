/** Exact statistics used to name suspects. No approximations: lab sample sizes are small. */

const logFactorials: number[] = [0];

function logFactorial(n: number): number {
  for (let i = logFactorials.length; i <= n; i++) {
    logFactorials[i] = (logFactorials[i - 1] as number) + Math.log(i);
  }
  return logFactorials[n] as number;
}

function logChoose(n: number, k: number): number {
  return logFactorial(n) - logFactorial(k) - logFactorial(n - k);
}

function assertCount(name: string, v: number): void {
  if (!Number.isInteger(v) || v < 0) throw new Error(`${name} must be a non-negative integer, got ${v}`);
}

/**
 * One-sided Fisher's exact test, alternative "greater", for the 2×2 table
 *
 *                  failed   worked
 *   with factor      a        b
 *   without          c        d
 *
 * Returns P(X ≥ a) under the hypergeometric null: the chance of seeing at least this many
 * failures with the factor if the factor made no difference.
 */
export function fisherGreater(a: number, b: number, c: number, d: number): number {
  assertCount('a', a);
  assertCount('b', b);
  assertCount('c', c);
  assertCount('d', d);
  const withTotal = a + b;
  const withoutTotal = c + d;
  const failTotal = a + c;
  const n = withTotal + withoutTotal;
  if (n === 0 || withTotal === 0 || withoutTotal === 0 || failTotal === 0 || failTotal === n) return 1;
  const logDenominator = logChoose(n, failTotal);
  const maxX = Math.min(withTotal, failTotal);
  let p = 0;
  for (let x = a; x <= maxX; x++) {
    const failsWithout = failTotal - x;
    if (failsWithout > withoutTotal) continue;
    p += Math.exp(logChoose(withTotal, x) + logChoose(withoutTotal, failsWithout) - logDenominator);
  }
  return Math.min(1, p);
}

/** Benjamini–Hochberg adjusted p-values (q-values), in the input order. */
export function benjaminiHochberg(pValues: readonly number[]): number[] {
  const m = pValues.length;
  const order = pValues.map((_, i) => i).sort((i, j) => (pValues[i] as number) - (pValues[j] as number));
  const q = new Array<number>(m);
  let running = 1;
  for (let rank = m - 1; rank >= 0; rank--) {
    const i = order[rank] as number;
    running = Math.min(running, ((pValues[i] as number) * m) / (rank + 1));
    q[i] = Math.min(1, running);
  }
  return q;
}

function niceRound(n: number): number {
  if (n < 10) return Math.max(2, Math.round(n));
  if (n < 100) return Math.round(n / 5) * 5;
  const magnitude = 10 ** (Math.floor(Math.log10(n)) - 1);
  return Math.round(n / magnitude) * magnitude;
}

/**
 * The chance of a pattern arising by luck, in words people use:
 * "about 1 in 30", "about 1 in 1,600", "less than 1 in 10,000", or "could easily be chance".
 */
export function plainOdds(p: number): string {
  if (Number.isNaN(p) || p >= 0.2) return 'could easily be chance';
  if (p <= 1e-4) return 'less than 1 in 10,000';
  return `about 1 in ${niceRound(1 / p).toLocaleString('en-US')}`;
}

/** "9 of 11 QC runs failed" (Warning runs are mentioned separately). */
export function describeFailures(fails: number, runs: number, partials = 0): string {
  const base = `${fails} of ${runs} QC run${runs === 1 ? '' : 's'} failed`;
  return partials > 0 ? `${base} (${partials} with a warning)` : base;
}

export function percent(rate: number): string {
  return Number.isFinite(rate) ? `${Math.round(rate * 100)}%` : 'n/a';
}
