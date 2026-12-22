/**
 * The supplier complaint and the traceability record, as plain text.
 *
 * Rendered here, deterministically, from the facts in facts.ts, so the case file can
 * show a usable draft on a site with no Rovo at all. The agent may reword these; it
 * never adds a fact that is not already in them.
 *
 * Every sentence states what the QC record shows. None of them calls a lot safe, none
 * asks for anything to be done to patient results, and none is sent by the app.
 *
 * Pure: no Forge imports.
 */
import { readableDate } from './dates';
import { MATERIAL_KIND_LABELS } from './explain';
import type { SupplierReportFacts } from './facts';
import { OUTCOME_LABELS } from './labrun';

const line = (label: string, value: string | undefined): string | null =>
  value === undefined || value.trim() === '' ? null : `${label}: ${value}`;

/**
 * A factual complaint asking the manufacturer to look into a lot. Addressed to nobody:
 * a person adds the recipient and decides whether to send it.
 */
export const supplierComplaintDraft = (facts: SupplierReportFacts): string => {
  const header = [
    line('Material', `${facts.reagent} (${MATERIAL_KIND_LABELS[facts.kind].toLowerCase()})`),
    line('Manufacturer', facts.vendor),
    line('Catalogue number', facts.catalogNo),
    line('Lot number', facts.lotNo),
    line('Received', readableDate(facts.received)),
    line('Expiry', readableDate(facts.expiry)),
    line(
      'In use',
      facts.firstUsed === undefined
        ? undefined
        : `${readableDate(facts.firstUsed)} to ${readableDate(facts.lastUsed ?? facts.firstUsed)}`,
    ),
  ].filter((entry): entry is string => entry !== null);

  const total = facts.failed + facts.worked;
  const body: string[] = [
    `We are writing about the lot above. Across ${total} quality-control run${total === 1 ? '' : 's'} on this lot, ${facts.failed} failed.`,
  ];

  // A manufacturer's first two questions are what it ran on and what it was run
  // against, so the draft answers them without being asked.
  const analyzers = [...new Set(facts.runs.map((run) => run.instrument).filter(Boolean))];
  if (analyzers.length > 0) {
    body.push(
      `${analyzers.length === 1 ? 'The analyzer was' : 'The analyzers were'} ${analyzers.join(' and ')}.`,
    );
  }
  const controls = [
    ...new Set(
      facts.runs
        .flatMap((run) => run.materials)
        .filter((material) => material.kind === 'CONTROL')
        .map((material) => `${material.reagent} lot ${material.lotNo}`),
    ),
  ];
  if (controls.length > 0) {
    body.push(
      `The control material used alongside it: ${controls.join('; ')}.`,
    );
  }

  const invalid = facts.runs.filter((run) => run.outcome === 'INCONCLUSIVE').length;
  if (invalid > 0) {
    body.push(
      `${invalid} further run${invalid === 1 ? ' was' : 's were'} invalid and ${invalid === 1 ? 'is' : 'are'} not counted above.`,
    );
  }

  if (facts.comparison !== undefined) {
    const comparisonTotal = facts.comparison.failed + facts.comparison.worked;
    body.push(
      `Over the same period, lot ${facts.comparison.lotNo} of the same material failed ${facts.comparison.failed} of ${comparisonTotal} quality-control run${comparisonTotal === 1 ? '' : 's'}.`,
    );
  }

  if (facts.control !== undefined) {
    const { suspectOutcome, comparisonOutcome, comparisonLotNo } = facts.control;
    body.push(
      `We ran the two lots side by side on the same analyzer on the same day. Lot ${facts.lotNo}: ${OUTCOME_LABELS[suspectOutcome].toLowerCase()}. Lot ${comparisonLotNo ?? 'the comparison lot'}: ${OUTCOME_LABELS[comparisonOutcome].toLowerCase()}.`,
    );
  }

  body.push(
    'We would like you to investigate this lot, and to let us know whether a replacement or credit is available.',
  );

  const runs = facts.runs
    .map(
      (run) =>
        `  ${readableDate(run.date).padEnd(12)}${run.key.padEnd(10)}${run.assay.padEnd(16)}${OUTCOME_LABELS[run.outcome]}${run.demo ? '  (demo data)' : ''}`,
    )
    .join('\n');

  return [
    'Subject: Quality-control performance of the lot below',
    '',
    ...header,
    '',
    ...body,
    '',
    'Quality-control runs on this lot:',
    runs === '' ? '  (none recorded)' : runs,
    '',
    'Prepared from our quality-control records by Lot Detective. Please reply to the sender.',
  ].join('\n');
};

/**
 * The traceability record: what a set of QC runs actually used. `paragraph` comes from
 * methodsParagraph, which already leaves simulated runs out.
 */
export const traceabilityDraft = (input: {
  paragraph: string;
  runKeys: readonly string[];
  asOf: string;
}): string => {
  if (input.paragraph.trim() === '') {
    return 'No QC runs were found for those work items.';
  }
  return [
    `Traceability record, prepared ${readableDate(input.asOf)}`,
    '',
    input.paragraph,
    '',
    `Work items: ${input.runKeys.join(', ')}`,
    '',
    'Prepared from the lot register by Lot Detective.',
  ].join('\n');
};
