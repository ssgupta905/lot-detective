/**
 * The vocabulary rules from PLAN.md §2, enforced rather than remembered.
 *
 * Every string a person can read is checked against the words that must not reach
 * them: research-laboratory terms from v1.0, and words that would read as clinical
 * advice. Identifiers are exempt — `PARTIAL` is an enum value, "Warning" is what a
 * person sees.
 */
import { readFileSync, readdirSync, statSync } from 'fs';
import { join } from 'path';
import {
  ANALYSIS_STATE_LOZENGE,
  LOT_STATUS_LOZENGE,
  MATERIAL_KIND_LABELS,
  ODDS_CAVEAT,
  VERDICT_LABELS,
  explainFactor,
  suggestControl,
} from '../src/core/explain';
import { NOTE_HELP, OUTCOME_HELP, OUTCOME_LABELS } from '../src/core/labrun';
import { supplierComplaintDraft, traceabilityDraft } from '../src/core/drafts';
import { methodsParagraph, supplierReportFacts } from '../src/core/facts';
import { applyControl, applySplitControl, deriveLotStatus } from '../src/core/lifecycle';
import { suggestAlternatives, warningsForLots, warningsForRun } from '../src/core/warnings';
import { analyzeAll } from '../src/core/analyze';
import { askAboutFactorPrompt, askAboutRunPrompt } from '../src/core/ask';
import { decidedSentence } from '../src/service/present';
import { buildDemoLab } from '../src/core/demo/demoLab';

const AS_OF = '2026-12-21';
const lab = buildDemoLab(AS_OF);
const analyses = analyzeAll(lab.runs, { asOf: AS_OF });

/** An ISO date in a sentence a person reads. "21 Dec 2026", not "2026-12-21". */
const ISO_DATE_IN_PROSE = /\d{4}-\d{2}-\d{2}/;

/** Words that must never reach a person. */
const BANNED = [
  // v1.0 research-laboratory vocabulary
  'experiment',
  'bench scientist',
  'western',
  'qpcr',
  'elisa',
  'antibody',
  'split control',
  'control run',
  'methods paragraph',
  'supplier report',
  // outcome words that belong to the enum, not to a reader. A person sees
  // Passed, Failed, Warning and Invalid.
  'partial',
  'inconclusive',
  'worked',
  'failed_',
  'no_such',
  // clinical advice
  'safe to use',
  'release results',
  'report results',
  // people
  'operator',
  'technologist',
  // patient data
  'patient identifier',
  'specimen id',
];

/**
 * Phrases that contain a banned word but are themselves correct, so they are removed
 * before the search. "quality-control run" contains "control run"; §5.2.3 requires the
 * patient-samples sentence in the crossover design.
 */
const ALLOWED_PHRASES = [
  'add patient samples if your procedure calls for them',
  'quality-control run',
  'quality control run',
];

const offences = (text: string): string[] => {
  let haystack = text.toLowerCase();
  for (const allowed of ALLOWED_PHRASES) haystack = haystack.split(allowed).join('');
  return BANNED.filter((word) => haystack.includes(word));
};

const everySentence = (): string[] => {
  const out: string[] = [
    ODDS_CAVEAT,
    NOTE_HELP,
    ...Object.values(OUTCOME_LABELS),
    ...Object.values(OUTCOME_HELP),
    ...Object.values(VERDICT_LABELS),
    ...Object.values(MATERIAL_KIND_LABELS),
    ...Object.values(LOT_STATUS_LOZENGE).map((l) => l.label),
    ...Object.values(ANALYSIS_STATE_LOZENGE).map((l) => l.label),
  ];
  for (const analysis of analyses) {
    for (const stats of analysis.factors) {
      out.push(...explainFactor(stats, analysis, lab.catalog).lines);
      const plan = suggestControl(stats, analysis, lab.catalog);
      if (plan !== null) out.push(plan);
    }
  }
  out.push(
    ...warningsForLots(
      lab.catalog.lots.map((lot) => lot.id),
      lab.catalog.lots,
      AS_OF,
    ).map((w) => w.message),
  );
  for (const run of lab.runs.slice(0, 20)) {
    out.push(
      ...warningsForRun(
        {
          assay: run.assay,
          lotIds: run.lotIds,
          ...(run.instrumentId !== undefined ? { instrumentId: run.instrumentId } : {}),
          ...(run.protocolId !== undefined ? { protocolId: run.protocolId } : {}),
        },
        lab.catalog,
        analyses,
        AS_OF,
      ).map((w) => w.message),
    );
  }
  for (const lot of lab.catalog.lots) {
    out.push(
      ...suggestAlternatives(lot.id, lab.catalog, new Map(), AS_OF).map((a) => a.reason),
    );
    out.push(
      deriveLotStatus({ status: lot.status }, 'SUSPECT', lab.runs).reason,
      deriveLotStatus({ status: lot.status }, 'WATCH', lab.runs).reason,
      deriveLotStatus({ status: lot.status }, 'CLEAR', lab.runs).reason,
    );
  }
  const outcomes = ['WORKED', 'FAILED', 'PARTIAL', 'INCONCLUSIVE'] as const;
  for (const a of outcomes) {
    for (const b of outcomes) {
      out.push(applyControl('SUSPECT', { suspectOutcome: a, comparisonOutcome: b }).reason);
      out.push(
        applySplitControl(
          { first: 'lot CR-88', second: 'Chemistry analyzer B' },
          { firstWithoutSecond: a, secondWithoutFirst: b },
        ).reason,
      );
    }
  }
  for (const flagged of ['SUSPECT', 'WATCH'] as const) {
    out.push(
      askAboutFactorPrompt({ name: 'lot 24-117', assay: 'hs-Troponin I', flagged }),
    );
  }
  for (const outcome of ['FAILED', 'PARTIAL'] as const) {
    out.push(
      askAboutRunPrompt({
        issueKey: 'LAB-363',
        assay: 'hs-Troponin I',
        outcome,
        lotLabels: ['hs-Troponin I reagent lot 24-117'],
      }),
    );
  }
  const facts = supplierReportFacts('24-117', lab.catalog, lab.runs, {
    comparisonLotId: '24-089',
    control: { suspectOutcome: 'FAILED', comparisonOutcome: 'WORKED', comparisonLotNo: '24-089' },
  });
  if (facts !== null) out.push(supplierComplaintDraft(facts));
  out.push(
    traceabilityDraft({
      paragraph: methodsParagraph(
        lab.runs.slice(0, 2).map((r) => r.key),
        lab.runs,
        lab.catalog,
      ),
      runKeys: lab.runs.slice(0, 2).map((r) => r.key),
      asOf: AS_OF,
    }),
  );
  return out;
};

describe('every sentence a person can read', () => {
  it('uses none of the banned words', () => {
    const found = everySentence()
      .map((sentence) => ({ sentence, words: offences(sentence) }))
      .filter((entry) => entry.words.length > 0);
    expect(found).toEqual([]);
  });

  it('never calls a lot safe', () => {
    for (const sentence of everySentence()) {
      expect(sentence.toLowerCase()).not.toMatch(/\bis safe\b|\bsafe lot\b/);
    }
  });
});

/**
 * The layers outside core/ that also produce sentences: the presenter's verdict
 * sentences, and the lot-usage figures. These were missed the first time, and the
 * leaks found while filming all lived here.
 */
describe('sentences built outside the engine', () => {
  const check = (verdict: string, comparisonLotNo: string | null) =>
    decidedSentence({
      factorType: 'lot',
      factorId: '24-117',
      verdict,
      decidedOn: '2026-12-21',
      comparisonLotNo,
      suspectOutcome: 'FAILED',
      comparisonOutcome: 'WORKED',
    });

  it('names the comparison lot rather than calling it "a lot that worked"', () => {
    expect(check('CONFIRMED_BAD', '24-089')).toBe(
      'it failed side by side with lot 24-089, which passed, on the same analyzer on the same day',
    );
    expect(check('CLEARED', '24-089')).toBe(
      'it passed side by side with lot 24-089, which also passed, on the same analyzer on the same day',
    );
  });

  it('still reads correctly when no comparison lot was recorded', () => {
    expect(check('CONFIRMED_BAD', null)).toContain('the comparison lot');
  });

  it('uses none of the banned words, in any verdict', () => {
    for (const verdict of ['CONFIRMED_BAD', 'CLEARED', 'FIRST', 'SECOND', 'BOTH', 'NEITHER', 'INCONCLUSIVE']) {
      for (const lot of ['24-089', null]) {
        const sentence = check(verdict, lot);
        expect(offences(sentence)).toEqual([]);
        expect(sentence).not.toMatch(ISO_DATE_IN_PROSE);
      }
    }
  });
});

describe('no sentence a person reads carries an ISO date', () => {
  it('holds across the engine, the warnings and both drafts', () => {
    const offenders = everySentence().filter((sentence) =>
      ISO_DATE_IN_PROSE.test(sentence),
    );
    expect(offenders).toEqual([]);
  });

  it('holds for an expired lot, which is where it leaked', () => {
    const expired = lab.catalog.lots.find((lot) => lot.id === 'K-288');
    expect(expired).toBeDefined();
    const messages = warningsForLots(['K-288'], lab.catalog.lots, AS_OF).map(
      (warning) => warning.message,
    );
    expect(messages.join(' ')).toContain('expired on');
    expect(messages.join(' ')).not.toMatch(ISO_DATE_IN_PROSE);
  });
});

/** The agent prompt and the demo lab are read by people too. */
describe('the agent prompt and the demo data', () => {
  const read = (path: string) => readFileSync(join(__dirname, '..', path), 'utf8');

  it('keep the clinical vocabulary', () => {
    const prompt = read('src/agent/prompt.txt').toLowerCase();
    for (const word of ['western', 'qpcr', 'elisa', 'experiment', 'bench scientist']) {
      expect(prompt).not.toContain(word);
    }
  });

  it('give every demo run a title with no patient or sample identifier', () => {
    for (const run of lab.runs) {
      expect(run.title).toMatch(/^(QC run|Simulated QC run)/);
      expect(run.title.toLowerCase()).not.toMatch(/patient|specimen|lysate|plate \d/);
    }
  });
});
