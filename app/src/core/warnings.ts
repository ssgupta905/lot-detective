import { daysBetween, readableDate } from './dates';
import type { AnalysisState, AssayAnalysis, Catalog, FactorRef, Lot, LotStatus } from './types';

export type WarningLevel = 'danger' | 'warning' | 'info';

export type WarningCode =
  | 'CONFIRMED_BAD'
  | 'QUARANTINED'
  | 'RETIRED'
  | 'SUSPECT'
  | 'EXPIRED'
  | 'WATCH'
  | 'EXPIRES_SOON'
  | 'UNKNOWN_LOT';

export interface LotWarning {
  lotId: string;
  level: WarningLevel;
  code: WarningCode;
  message: string;
}

export const EXPIRES_SOON_DAYS = 14;

const LEVEL_RANK: Record<WarningLevel, number> = { danger: 0, warning: 1, info: 2 };

/**
 * Warnings for the lots picked for a QC run, most serious first. Shown before the run
 * starts. Each states a fact from the lot register; none tells anyone what to do, and
 * none says a lot is safe. The laboratory's own procedures decide that.
 */
export function warningsForLots(
  lotIds: readonly string[],
  lots: readonly Lot[],
  asOf: string,
  expiresSoonDays = EXPIRES_SOON_DAYS,
): LotWarning[] {
  const out: LotWarning[] = [];
  for (const lotId of [...new Set(lotIds)]) {
    const lot = lots.find((l) => l.id === lotId);
    if (!lot) {
      out.push({ lotId, level: 'info', code: 'UNKNOWN_LOT', message: `Lot ${lotId} isn’t in the lot register yet.` });
      continue;
    }
    const name = `Lot ${lot.lotNo}`;
    const byStatus: Partial<Record<LotStatus, Omit<LotWarning, 'lotId'>>> = {
      CONFIRMED_BAD: { level: 'danger', code: 'CONFIRMED_BAD', message: `${name} is confirmed bad.` },
      QUARANTINED: { level: 'danger', code: 'QUARANTINED', message: `${name} is quarantined.` },
      RETIRED: { level: 'warning', code: 'RETIRED', message: `${name} is retired.` },
      SUSPECT: { level: 'warning', code: 'SUSPECT', message: `${name} is a suspect in recent failed QC runs.` },
      WATCH: { level: 'info', code: 'WATCH', message: `${name} is on watch: it has failed more often than usual.` },
    };
    const fromStatus = byStatus[lot.status];
    if (fromStatus) out.push({ lotId, ...fromStatus });
    if (lot.expiry) {
      const days = daysBetween(asOf, lot.expiry);
      if (days < 0) {
        out.push({ lotId, level: 'warning', code: 'EXPIRED', message: `${name} expired on ${readableDate(lot.expiry)}.` });
      } else if (days <= expiresSoonDays) {
        const when = days === 0 ? 'today' : `in ${days} day${days === 1 ? '' : 's'}`;
        out.push({ lotId, level: 'info', code: 'EXPIRES_SOON', message: `${name} expires ${when}.` });
      }
    }
  }
  return out.sort((a, b) => LEVEL_RANK[a.level] - LEVEL_RANK[b.level]);
}

export function worstLevel(warnings: readonly LotWarning[]): WarningLevel | undefined {
  return warnings.reduce<WarningLevel | undefined>(
    (w, x) => (w === undefined || LEVEL_RANK[x.level] < LEVEL_RANK[w] ? x.level : w),
    undefined,
  );
}

export interface Alternative {
  lotId: string;
  lotNo: string;
  reason: string;
}

/**
 * Other lots of the same material with nothing against them: in use or cleared, not
 * expired or expiring soon, not flagged by the analysis. Lots with a track record come
 * first, then the newest. The reasons state what the QC record shows; none of them
 * calls a lot safe.
 */
export function suggestAlternatives(
  lotId: string,
  catalog: Pick<Catalog, 'lots'>,
  usage: ReadonlyMap<string, { runs: number; state: AnalysisState }>,
  asOf: string,
  limit = 3,
): Alternative[] {
  const target = catalog.lots.find((l) => l.id === lotId);
  if (!target) return [];
  const candidates = catalog.lots.filter(
    (l) =>
      l.reagentId === target.reagentId &&
      l.id !== lotId &&
      (l.status === 'IN_USE' || l.status === 'CLEARED') &&
      (usage.get(l.id)?.state ?? 'CLEAR') === 'CLEAR' &&
      warningsForLots([l.id], catalog.lots, asOf).length === 0,
  );
  const proven = (l: Lot) => (usage.get(l.id)?.runs ?? 0) >= 3 || l.status === 'CLEARED';
  candidates.sort(
    (a, b) =>
      Number(proven(b)) - Number(proven(a)) ||
      (b.received ?? '').localeCompare(a.received ?? '') ||
      a.lotNo.localeCompare(b.lotNo),
  );
  return candidates.slice(0, limit).map((l) => {
    const runs = usage.get(l.id)?.runs ?? 0;
    let reason: string;
    if (l.status === 'CLEARED') reason = 'Cleared by a crossover check.';
    else if (runs >= 3) reason = `Used in ${runs} recent QC runs without standing out.`;
    else if (runs > 0) reason = `Nothing against this lot in ${runs} recent QC run${runs === 1 ? '' : 's'}.`;
    else if (l.received) {
      const d = daysBetween(l.received, asOf);
      reason = `New lot, received ${d === 0 ? 'today' : `${d} day${d === 1 ? '' : 's'} ago`}, no QC runs yet.`;
    } else reason = 'No QC runs yet.';
    return { lotId: l.id, lotNo: l.lotNo, reason };
  });
}

export interface RunWarning {
  factor: FactorRef;
  level: WarningLevel;
  code: WarningCode;
  message: string;
}

/**
 * Everything worth flagging before a QC run starts: the chosen lots (status and expiry)
 * plus the chosen analyzer and procedure version if the latest analysis of this test
 * flags them.
 */
export function warningsForRun(
  input: { assay: string; lotIds: readonly string[]; instrumentId?: string; protocolId?: string },
  catalog: Catalog,
  analyses: readonly AssayAnalysis[],
  asOf: string,
): RunWarning[] {
  const out: RunWarning[] = warningsForLots(input.lotIds, catalog.lots, asOf).map(({ lotId, ...w }) => ({
    factor: { type: 'lot' as const, id: lotId },
    ...w,
  }));
  const analysis = analyses.find((a) => a.assay === input.assay);
  const others: FactorRef[] = [];
  if (input.instrumentId) others.push({ type: 'instrument', id: input.instrumentId });
  if (input.protocolId) others.push({ type: 'protocol', id: input.protocolId });
  for (const ref of others) {
    const stats = analysis?.factors.find((f) => f.factor.type === ref.type && f.factor.id === ref.id);
    if (!stats || stats.state === 'CLEAR') continue;
    const name =
      ref.type === 'instrument'
        ? (catalog.instruments.find((i) => i.id === ref.id)?.name ?? ref.id)
        : (() => {
            const p = catalog.protocols.find((x) => x.id === ref.id);
            return p ? `Procedure ${p.name} ${p.version}` : ref.id;
          })();
    out.push(
      stats.state === 'SUSPECT'
        ? { factor: ref, level: 'warning', code: 'SUSPECT', message: `${name} is a suspect in recent failed ${input.assay} QC runs (${stats.failsWith} of ${stats.runsWith} failed).` }
        : { factor: ref, level: 'info', code: 'WATCH', message: `${name} is on watch for ${input.assay} (${stats.failsWith} of ${stats.runsWith} failed).` },
    );
  }
  return out.sort((a, b) => LEVEL_RANK[a.level] - LEVEL_RANK[b.level]);
}
