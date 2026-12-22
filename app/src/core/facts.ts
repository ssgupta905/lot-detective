import { byDateThenKey } from './dates';
import type { Catalog, MaterialKind, Outcome, Run } from './types';

/**
 * Facts behind the drafts: the supplier complaint and the traceability record. Each is
 * also rendered as a plain template in the case file, so the app works without Rovo.
 *
 * The agent writes the prose; these functions decide what is true, and nothing here
 * sends anything. The app drafts; people act.
 *
 * Runs created by Load demo lab (`demo`) count everywhere, because the demo has to
 * behave like a real laboratory. Runs added by the Simulate runs button (`simulated`)
 * are left out of both drafts: no such QC run happened, so it must not reach a
 * manufacturer or a traceability record.
 */

export interface MaterialFact {
  /** The material's name, as it appears in the lot register. */
  reagent: string;
  kind: MaterialKind;
  /** Shown to people as "manufacturer". */
  vendor: string;
  catalogNo: string;
  lotNo: string;
}

export interface RunFact {
  key: string;
  date: string;
  assay: string;
  outcome: Outcome;
  /** Created by Load demo lab. Counted everywhere, labelled "Demo data". */
  demo: boolean;
  /** Added by Simulate runs. Never reaches a supplier complaint. */
  simulated: boolean;
  materials: MaterialFact[];
  instrument?: string;
  protocol?: string;
}

function materials(run: Run, catalog: Catalog): MaterialFact[] {
  return run.lotIds.map((id) => {
    const lot = catalog.lots.find((l) => l.id === id);
    const reagent = lot ? catalog.reagents.find((r) => r.id === lot.reagentId) : undefined;
    return {
      reagent: reagent?.name ?? 'Unknown material',
      kind: reagent?.kind ?? 'OTHER',
      vendor: reagent?.vendor ?? '',
      catalogNo: reagent?.catalogNo ?? '',
      lotNo: lot?.lotNo ?? id,
    };
  });
}

export function runFact(run: Run, catalog: Catalog): RunFact {
  const protocol = catalog.protocols.find((p) => p.id === run.protocolId);
  const fact: RunFact = {
    key: run.key,
    date: run.date,
    assay: run.assay,
    outcome: run.outcome,
    demo: Boolean(run.demo),
    simulated: Boolean(run.simulated),
    materials: materials(run, catalog),
  };
  const instrument = catalog.instruments.find((i) => i.id === run.instrumentId)?.name;
  if (instrument) fact.instrument = instrument;
  if (protocol) fact.protocol = `${protocol.name} ${protocol.version}`;
  return fact;
}

/** Every QC run that used a lot, any date and any test, oldest first. */
export function affectedRuns(lotId: string, runs: readonly Run[]): Run[] {
  return runs.filter((r) => r.lotIds.includes(lotId)).sort(byDateThenKey);
}

export interface SupplierReportFacts {
  reagent: string;
  kind: MaterialKind;
  vendor: string;
  catalogNo: string;
  lotNo: string;
  received?: string;
  expiry?: string;
  status: string;
  runs: RunFact[];
  failed: number;
  worked: number;
  /** The first and last date the lot appears in the QC log. */
  firstUsed?: string;
  lastUsed?: string;
  comparison?: { lotNo: string; failed: number; worked: number };
  control?: { key?: string; suspectOutcome: Outcome; comparisonOutcome: Outcome; comparisonLotNo?: string };
}

/**
  * The facts behind a supplier complaint asking for a replacement or credit. Runs added
  * by Simulate runs are excluded; runs from Load demo lab are not.
  */
export function supplierReportFacts(
  lotId: string,
  catalog: Catalog,
  runs: readonly Run[],
  options: { comparisonLotId?: string; control?: SupplierReportFacts['control'] } = {},
): SupplierReportFacts | null {
  const lot = catalog.lots.find((l) => l.id === lotId);
  if (!lot) return null;
  const reagent = catalog.reagents.find((r) => r.id === lot.reagentId);
  const real = runs.filter((r) => !r.simulated);
  const used = affectedRuns(lotId, real);
  const tally = (rs: readonly Run[]) => ({
    failed: rs.filter((r) => r.outcome === 'FAILED').length,
    worked: rs.filter((r) => r.outcome === 'WORKED').length,
  });
  const facts: SupplierReportFacts = {
    reagent: reagent?.name ?? 'Unknown material',
    kind: reagent?.kind ?? 'OTHER',
    vendor: reagent?.vendor ?? '',
    catalogNo: reagent?.catalogNo ?? '',
    lotNo: lot.lotNo,
    status: lot.status,
    runs: used.map((r) => runFact(r, catalog)),
    ...tally(used),
  };
  if (lot.received) facts.received = lot.received;
  if (lot.expiry) facts.expiry = lot.expiry;
  if (used.length > 0) {
    facts.firstUsed = used[0]?.date;
    facts.lastUsed = used[used.length - 1]?.date;
  }
  const comparison = options.comparisonLotId ? catalog.lots.find((l) => l.id === options.comparisonLotId) : undefined;
  if (comparison) {
    const assays = new Set(used.map((r) => r.assay));
    facts.comparison = { lotNo: comparison.lotNo, ...tally(affectedRuns(comparison.id, real).filter((r) => assays.has(r.assay))) };
  }
  if (options.control) facts.control = options.control;
  return facts;
}

/**
 * The traceability record: one sentence per test with the exact materials, lots,
 * analyzer and procedure version, deterministic so it can be pasted into a record even
 * without the agent. Runs added by Simulate runs are left out.
 */
export function methodsParagraph(runKeys: readonly string[], runs: readonly Run[], catalog: Catalog): string {
  const chosen = runs.filter((r) => runKeys.includes(r.key) && !r.simulated).sort(byDateThenKey);
  const byAssay = new Map<string, Run[]>();
  for (const r of chosen) byAssay.set(r.assay, [...(byAssay.get(r.assay) ?? []), r]);
  const sentences: string[] = [];
  for (const [assay, rs] of byAssay) {
    const seen = new Map<string, MaterialFact & { lots: Set<string> }>();
    for (const r of rs) {
      for (const m of materials(r, catalog)) {
        const k = `${m.reagent}|${m.vendor}|${m.catalogNo}`;
        const entry = seen.get(k) ?? { ...m, lots: new Set<string>() };
        entry.lots.add(m.lotNo);
        seen.set(k, entry);
      }
    }
    const parts = [...seen.values()].map((m) => {
      const lots = [...m.lots].sort();
      const lotText = `${lots.length === 1 ? 'lot' : 'lots'} ${lots.join(', ')}`;
      const source = [m.vendor, m.catalogNo].filter(Boolean).join(', ');
      return `${m.reagent} (${source ? `${source}, ` : ''}${lotText})`;
    });
    const instruments = [...new Set(rs.map((r) => catalog.instruments.find((i) => i.id === r.instrumentId)?.name).filter(Boolean))];
    const protocols = [...new Set(rs.map((r) => catalog.protocols.find((p) => p.id === r.protocolId)).filter(Boolean).map((p) => `${p?.name} ${p?.version}`))];
    let s = `${assay} (${rs.length} QC run${rs.length === 1 ? '' : 's'}) used ${parts.join('; ')}`;
    if (instruments.length) s += `, on ${instruments.join(' and ')}`;
    if (protocols.length) s += `, following procedure ${protocols.join(' and ')}`;
    sentences.push(`${s}.`);
  }
  return sentences.join(' ');
}
