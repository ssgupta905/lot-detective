import { addDays } from '../src/core/dates';
import { suggestAlternatives, warningsForLots, worstLevel } from '../src/core/warnings';
import type { Lot } from '../src/core/types';
import { AS_OF } from './helpers';

const lot = (id: string, extra: Partial<Lot> = {}): Lot => ({ id, reagentId: 'r1', lotNo: id, status: 'IN_USE', ...extra });

describe('warningsForLots', () => {
  const lots: Lot[] = [
    lot('bad', { status: 'CONFIRMED_BAD' }),
    lot('quar', { status: 'QUARANTINED' }),
    lot('sus', { status: 'SUSPECT' }),
    lot('watch', { status: 'WATCH' }),
    lot('old', { expiry: addDays(AS_OF, -1) }),
    lot('soon', { expiry: addDays(AS_OF, 9) }),
    lot('today', { expiry: AS_OF }),
    lot('fine', { expiry: addDays(AS_OF, 200) }),
  ];

  it('warns about each lot, most serious first', () => {
    const w = warningsForLots(['watch', 'sus', 'bad', 'fine', 'old', 'soon', 'today', 'quar', 'ghost'], lots, AS_OF);
    expect(w.map((x) => x.code)).toEqual([
      'CONFIRMED_BAD', 'QUARANTINED', 'SUSPECT', 'EXPIRED', 'WATCH', 'EXPIRES_SOON', 'EXPIRES_SOON', 'UNKNOWN_LOT',
    ]);
    expect(w.find((x) => x.lotId === 'soon')?.message).toBe('Lot soon expires in 9 days.');
    expect(w.find((x) => x.lotId === 'today')?.message).toBe('Lot today expires today.');
    expect(worstLevel(w)).toBe('danger');
  });

  it('is silent for a healthy lot', () => {
    expect(warningsForLots(['fine'], lots, AS_OF)).toEqual([]);
    expect(worstLevel([])).toBeUndefined();
  });
});

describe('suggestAlternatives', () => {
  it('prefers proven lots, then the newest, and skips anything with a warning', () => {
    const lots: Lot[] = [
      lot('target', { status: 'SUSPECT' }),
      lot('proven', { received: addDays(AS_OF, -100) }),
      lot('fresh', { received: addDays(AS_OF, -2) }),
      lot('expiring', { received: addDays(AS_OF, -1), expiry: addDays(AS_OF, 5) }),
      lot('flagged', { received: addDays(AS_OF, -1) }),
      lot('cleared', { status: 'CLEARED', received: addDays(AS_OF, -200) }),
      lot('other-reagent', { reagentId: 'r2' }),
    ];
    const usage = new Map([
      ['proven', { runs: 12, state: 'CLEAR' as const }],
      ['flagged', { runs: 4, state: 'WATCH' as const }],
    ]);
    const alts = suggestAlternatives('target', { lots }, usage, AS_OF, 5);
    expect(alts.map((a) => a.lotId)).toEqual(['proven', 'cleared', 'fresh']);
    expect(alts.map((a) => a.reason)).toEqual([
      'Used in 12 recent QC runs without standing out.',
      'Cleared by a crossover check.',
      'New lot, received 2 days ago, no QC runs yet.',
    ]);
  });

  it('returns nothing for an unknown lot', () => {
    expect(suggestAlternatives('nope', { lots: [] }, new Map(), AS_OF)).toEqual([]);
  });
});
