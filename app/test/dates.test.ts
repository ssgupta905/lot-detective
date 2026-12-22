import { addDays, daysBetween, readableDate } from '../src/core/dates';

describe('readableDate', () => {
  it('reads the way a person writes a date', () => {
    expect(readableDate('2026-12-21')).toBe('21 Dec 2026');
    expect(readableDate('2026-01-05')).toBe('5 Jan 2026');
    expect(readableDate('2027-06-30')).toBe('30 Jun 2027');
  });

  it('ignores a time if one is present', () => {
    expect(readableDate('2026-12-21T04:00:00.000Z')).toBe('21 Dec 2026');
  });

  it('leaves anything that is not a date alone', () => {
    expect(readableDate('')).toBe('');
    expect(readableDate('not a date')).toBe('not a date');
    expect(readableDate(null)).toBe('');
    expect(readableDate(undefined)).toBe('');
    expect(readableDate('2026-13-01')).toBe('2026-13-01');
  });

  it('does not disturb the ISO form the engine compares on', () => {
    const iso = '2026-12-21';
    expect(addDays(iso, 1)).toBe('2026-12-22');
    expect(daysBetween(iso, '2026-12-31')).toBe(10);
  });
});
