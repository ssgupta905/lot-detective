import { addDays } from '../src/core/dates';
import type { Outcome, Run } from '../src/core/types';

export const AS_OF = '2026-12-10';

let counter = 0;

/** A run in assay X, `daysAgo` before AS_OF. */
export function run(lotIds: string[], outcome: Outcome, daysAgo = 10, extra: Partial<Run> = {}): Run {
  counter += 1;
  return { key: `T-${counter}`, assay: 'X', date: addDays(AS_OF, -daysAgo), lotIds, outcome, ...extra };
}

/** `n` runs with the same lots and outcome, spread one day apart. */
export function runs(n: number, lotIds: string[], outcome: Outcome, startDaysAgo = 60, extra: Partial<Run> = {}): Run[] {
  return Array.from({ length: n }, (_, i) => run(lotIds, outcome, startDaysAgo - i, extra));
}
