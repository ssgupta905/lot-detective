/** Calendar-date helpers on ISO YYYY-MM-DD strings, in UTC so results never depend on the server's time zone. */

const DAY_MS = 86_400_000;

function toUtcMs(date: string): number {
  const ms = Date.parse(`${date.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(ms)) throw new Error(`Invalid date: ${date}`);
  return ms;
}

export function addDays(date: string, days: number): string {
  return new Date(toUtcMs(date) + days * DAY_MS).toISOString().slice(0, 10);
}

/** Whole days from `from` to `to` (positive when `to` is later). */
export function daysBetween(from: string, to: string): number {
  return Math.round((toUtcMs(to) - toUtcMs(from)) / DAY_MS);
}

export function isoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** Sort comparator: oldest first, then by key, so output never depends on input order. */
export function byDateThenKey<T extends { date: string; key: string }>(a: T, b: T): number {
  if (a.date !== b.date) return a.date < b.date ? -1 : 1;
  if (a.key !== b.key) return a.key < b.key ? -1 : 1;
  return 0;
}

const MONTHS = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
];

/**
 * "2026-12-21" -> "21 Dec 2026". The stored form stays ISO, which sorts and compares
 * correctly; this is only for reading. Anything that is not a calendar date is
 * returned untouched, so a half-typed field never turns into nonsense.
 */
export function readableDate(date: string | null | undefined): string {
  if (typeof date !== 'string') return '';
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(date.trim());
  if (match === null) return date.trim();
  const [, year, month, day] = match;
  const name = MONTHS[Number(month) - 1];
  if (name === undefined) return date.trim();
  return `${Number(day)} ${name} ${year}`;
}
