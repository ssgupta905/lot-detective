/**
 * The prompts the app hands to Lab Detective when someone presses "Ask Lab Detective".
 *
 * Here, pure and tested, rather than inline in the frontend, for the same reason every
 * other sentence lives in core: these are words a person reads, in the chat they just
 * opened, and `wording.test.ts` checks them like any other.
 *
 * A prompt names the thing and asks a question. It never tells the agent what the
 * answer is, and never asks it to do anything but explain: the agent's own prompt and
 * its actions decide the rest.
 */
import { OUTCOME_LABELS } from './labrun';
import type { Outcome } from './types';

export const AGENT_KEY = 'lab-detective';
export const AGENT_NAME = 'Lab Detective';

/** Asked from a suspect card. `name` is the in-sentence form: "lot 24-117". */
export const askAboutFactorPrompt = (input: {
  name: string;
  assay: string;
  flagged: 'SUSPECT' | 'WATCH';
}): string => {
  const standing =
    input.flagged === 'SUSPECT'
      ? `is a suspect in failing ${input.assay} QC runs`
      : `is on watch for ${input.assay} QC runs`;
  return [
    `Explain why ${input.name} ${standing}.`,
    'Give me the counts and the odds from the board, say what else could explain the',
    'failures and what the evidence cannot separate yet, and tell me what to check next.',
  ].join(' ');
};

/** Asked from the run panel of a QC run that failed or came back with a warning. */
export const askAboutRunPrompt = (input: {
  issueKey: string;
  assay: string;
  outcome: Outcome;
  lotLabels: readonly string[];
}): string => {
  const lots =
    input.lotLabels.length === 0
      ? 'the lots it used'
      : input.lotLabels.join(', ');
  return [
    `QC run ${input.issueKey} (${input.assay}) came back ${OUTCOME_LABELS[input.outcome].toLowerCase()}.`,
    `It used ${lots}.`,
    'Is any of those lots, the analyzer or the procedure version already flagged across',
    'recent QC runs? Tell me what the record shows and what to check next.',
  ].join(' ');
};
