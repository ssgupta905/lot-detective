import { askAboutFactorPrompt, askAboutRunPrompt, AGENT_KEY, AGENT_NAME } from '../src/core/ask';

describe('askAboutFactorPrompt', () => {
  it('names the factor and its standing', () => {
    const prompt = askAboutFactorPrompt({
      name: 'lot 24-117',
      assay: 'hs-Troponin I',
      flagged: 'SUSPECT',
    });
    expect(prompt).toContain('lot 24-117');
    expect(prompt).toContain('is a suspect in failing hs-Troponin I QC runs');
    expect(prompt).toContain('what the evidence cannot separate yet');
  });

  it('says watch, not suspect, for a watched factor', () => {
    const prompt = askAboutFactorPrompt({
      name: 'Chemistry analyzer B',
      assay: 'Creatinine',
      flagged: 'WATCH',
    });
    expect(prompt).toContain('is on watch');
    expect(prompt).not.toContain('is a suspect');
  });

  it('asks, and never supplies the answer', () => {
    const prompt = askAboutFactorPrompt({
      name: 'lot 24-117',
      assay: 'hs-Troponin I',
      flagged: 'SUSPECT',
    });
    expect(prompt).not.toMatch(/\d+ of \d+|%|1 in /);
    expect(prompt.toLowerCase()).not.toMatch(/confirm|quarantine|tell the|send/);
  });
});

describe('askAboutRunPrompt', () => {
  const base = {
    issueKey: 'LAB-363',
    assay: 'hs-Troponin I',
    outcome: 'FAILED' as const,
    lotLabels: ['hs-Troponin I reagent lot 24-117', 'Cardiac marker control lot QC-71'],
  };

  it('names the work item, the test and the lots', () => {
    const prompt = askAboutRunPrompt(base);
    expect(prompt).toContain('LAB-363');
    expect(prompt).toContain('hs-Troponin I reagent lot 24-117');
    expect(prompt).toContain('Cardiac marker control lot QC-71');
  });

  it('uses the outcome word a person sees', () => {
    expect(askAboutRunPrompt(base)).toContain('came back failed');
    expect(askAboutRunPrompt({ ...base, outcome: 'PARTIAL' })).toContain(
      'came back warning',
    );
  });

  it('still reads sensibly when no lot is recorded', () => {
    expect(askAboutRunPrompt({ ...base, lotLabels: [] })).toContain('the lots it used');
  });

  it('carries no patient or person wording', () => {
    expect(askAboutRunPrompt(base).toLowerCase()).not.toMatch(
      /patient|operator|technologist|who ran/,
    );
  });
});

describe('the agent it opens', () => {
  it('matches the manifest', () => {
    expect(AGENT_KEY).toBe('lab-detective');
    expect(AGENT_NAME).toBe('Lab Detective');
  });
});
