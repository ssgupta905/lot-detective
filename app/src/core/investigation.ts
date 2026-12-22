/**
 * What an investigation work item says.
 *
 * Pure: it builds a summary and an Atlassian Document Format description from the
 * evidence the board is already showing, and knows nothing about Jira or Forge. The
 * sentences are the card's own, so a judge comparing the work item with the board finds
 * the same numbers and the same words.
 *
 * The app drafts; people act. This builds the text; a person presses the button that
 * creates it, and is its reporter.
 */
import { readableDate } from './dates';
import { OUTCOME_LABELS } from './labrun';
import type { Outcome } from './types';

/** The checklist an investigation opens with, in the order the work happens. */
export const INVESTIGATION_TASKS: readonly string[] = [
  'Quarantine the lot',
  'Run the crossover check',
  'Send the supplier complaint',
  'Record the outcome',
];

export interface InvestigationRun {
  key: string;
  date: string;
  analyzer: string | null;
  outcome: Outcome;
}

export interface InvestigationInput {
  lotNo: string;
  material: string;
  assay: string;
  /** The card's own evidence lines, already built by explainFactor. */
  evidence: readonly string[];
  failsWith: number;
  runsWith: number;
  /** The other flagged factors this one can't be told apart from, with their evidence. */
  cannotSeparate: readonly { name: string; line: string }[];
  /** The crossover design from suggestControl, or null if none can be designed. */
  crossover: string | null;
  runs: readonly InvestigationRun[];
}

/** "Investigate lot 24-117 (hs-Troponin I reagent): 9 of 11 QC runs failed" */
export const investigationSummary = (input: InvestigationInput): string =>
  `Investigate lot ${input.lotNo} (${input.material}): ${input.failsWith} of ${input.runsWith} QC runs failed`;

/* ------------------------------------------------------------------- ADF */

type Node = Record<string, unknown>;

const text = (value: string): Node => ({ type: 'text', text: value });

const strong = (value: string): Node => ({
  type: 'text',
  text: value,
  marks: [{ type: 'strong' }],
});

const link = (value: string, href: string): Node => ({
  type: 'text',
  text: value,
  marks: [{ type: 'link', attrs: { href } }],
});

const paragraph = (content: Node[]): Node => ({ type: 'paragraph', content });

const heading = (value: string): Node => ({
  type: 'heading',
  attrs: { level: 3 },
  content: [text(value)],
});

const cell = (content: Node[], header = false): Node => ({
  type: header ? 'tableHeader' : 'tableCell',
  attrs: {},
  content: [paragraph(content)],
});

const row = (cells: Node[]): Node => ({ type: 'tableRow', content: cells });

/**
 * The description, as ADF.
 *
 * `browseUrl` turns a work item key into a link; the caller supplies it so this file
 * stays free of any knowledge of where Jira lives.
 */
export const investigationDescription = (
  input: InvestigationInput,
  browseUrl: (key: string) => string,
): Node => {
  const content: Node[] = [];

  content.push(
    paragraph([
      text('Opened from Lot Detective. '),
      strong(`Lot ${input.lotNo}`),
      text(` of ${input.material} is a suspect in failing ${input.assay} QC runs.`),
    ]),
  );

  content.push(heading('What the QC record shows'));
  for (const line of input.evidence) content.push(paragraph([text(line)]));

  if (input.cannotSeparate.length > 0) {
    content.push(heading('What can’t be ruled out yet'));
    content.push(
      paragraph([
        text(
          'These QC runs cannot separate this lot from the factors below. A split check can.',
        ),
      ]),
    );
    for (const other of input.cannotSeparate) {
      content.push(paragraph([strong(`${other.name}: `), text(other.line)]));
    }
  }

  if (input.crossover !== null) {
    content.push(heading('The check that would settle it'));
    content.push(paragraph([text(input.crossover)]));
    content.push(
      paragraph([
        text(
          'Laboratories also call this parallel testing or a lot-to-lot comparison. A person performs the runs under the laboratory’s own procedures and records the result in Lot Detective.',
        ),
      ]),
    );
  }

  if (input.runs.length > 0) {
    content.push(heading(`QC runs that used lot ${input.lotNo}`));
    content.push({
      type: 'table',
      attrs: { isNumberColumnEnabled: false, layout: 'default' },
      content: [
        row([
          cell([text('QC run')], true),
          cell([text('Date')], true),
          cell([text('Analyzer')], true),
          cell([text('Outcome')], true),
        ]),
        ...input.runs.map((run) =>
          row([
            cell([link(run.key, browseUrl(run.key))]),
            cell([text(readableDate(run.date))]),
            cell([text(run.analyzer ?? '—')]),
            cell([text(OUTCOME_LABELS[run.outcome])]),
          ]),
        ),
      ],
    });
  }

  content.push(heading('What to do'));
  content.push({
    type: 'taskList',
    attrs: { localId: 'lot-detective-tasks' },
    content: INVESTIGATION_TASKS.map((task, index) => ({
      type: 'taskItem',
      attrs: { localId: `lot-detective-task-${index}`, state: 'TODO' },
      content: [text(task)],
    })),
  });

  content.push(
    paragraph([
      text(
        'Lot Detective is a quality-investigation aid. It holds no patient data, is not a medical device, and doesn’t replace a laboratory’s QC procedures or professional judgement.',
      ),
    ]),
  );

  return { type: 'doc', version: 1, content };
};

/** The comment added when a person chooses to put a crossover result on the work item. */
export const crossoverComment = (input: {
  lotNo: string;
  verdictLabel: string;
  sentence: string;
  decidedOn: string;
}): string =>
  `Crossover check recorded in Lot Detective on ${readableDate(input.decidedOn)}. Lot ${input.lotNo}: ${input.verdictLabel}. ${input.sentence.charAt(0).toUpperCase()}${input.sentence.slice(1)}.`;
