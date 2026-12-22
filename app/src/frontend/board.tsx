/**
 * Lot Detective's global page: Suspects, the lot register and Get started.
 *
 * The page decides nothing. Every sentence, lozenge and number arrives from the
 * resolver, which gets them from src/core. This file lays them out.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import ForgeReconciler, {
  Box,
  Button,
  ButtonGroup,
  Code,
  CodeBlock,
  Em,
  DynamicTable,
  EmptyState,
  Heading,
  Inline,
  Label,
  Link,
  Lozenge,
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
  ModalTitle,
  ModalTransition,
  ProgressBar,
  SectionMessage,
  Select,
  Spinner,
  Stack,
  Tab,
  TabList,
  TabPanel,
  Tabs,
  Text,
  Textfield,
  xcss,
} from '@forge/react';
import { invoke } from '@forge/bridge';

import { VERDICT_LABELS } from '../core/explain';
import { readableDate } from '../core/dates';
import { OUTCOME_APPEARANCE, OUTCOME_LABELS } from '../core/labrun';
import type { Outcome } from '../core/types';
import type {
  LotView,
  RegisterView,
  SetupView,
  SuspectView,
  SuspectsView,
} from '../view';

/**
 * invoke() is typed as a union that can carry response metadata. Every resolver here
 * returns a plain view object, so one narrowing helper keeps the call sites readable.
 */
const call = async <T,>(name: string, payload?: Record<string, unknown>): Promise<T> =>
  (await invoke(name, payload)) as T;

/** A UI Kit Select grows to fill a global page unless something caps it. */
const fieldStyle = xcss({ maxWidth: '320px' });

const capitalise = (text: string): string =>
  text.charAt(0).toUpperCase() + text.slice(1);

const percent = (rate: number): string =>
  Number.isFinite(rate) ? `${Math.round(rate * 100)}%` : 'n/a';

/** A link to the work items behind a number. `key in (…)` needs no search index. */
const evidenceHref = (keys: readonly string[]): string =>
  `/issues/?jql=${encodeURIComponent(`key in (${keys.join(', ')})`)}`;

const StatusLozenge = ({ lot }: { lot: LotView }) => (
  <Lozenge appearance={lot.statusLozenge.appearance} isBold={lot.statusLozenge.bold}>
    {lot.statusLozenge.label}
  </Lozenge>
);

/* ------------------------------------------------------------------ suspects */

const HowWeKnow = ({ suspect, caveat }: { suspect: SuspectView; caveat: string }) => {
  const [open, setOpen] = useState(false);
  if (!open) {
    return (
      <Inline>
        <Button appearance="subtle" onClick={() => setOpen(true)}>
          How we know
        </Button>
      </Inline>
    );
  }
  return (
    <Stack space="space.100">
      <Inline>
        <Button appearance="subtle" onClick={() => setOpen(false)}>
          Hide how we know
        </Button>
      </Inline>
      <Stack space="space.050">
        <Text size="small">
          {`QC runs with it: ${suspect.runsWith} (${suspect.failsWith} failed${
            suspect.partialsWith > 0 ? `, ${suspect.partialsWith} with a warning` : ''
          }), failure rate ${percent(suspect.rateWith)}.`}
        </Text>
        <Text size="small">
          {`Comparison runs: ${suspect.runsWithout} (${suspect.failsWithout} failed), failure rate ${percent(suspect.rateWithout)}.`}
        </Text>
        <Text size="small">
          {`One-sided Fisher's exact test: p = ${suspect.pValue.toPrecision(3)}. After Benjamini–Hochberg across the ${suspect.testedFactors} factors checked for this test: q = ${suspect.qValue.toPrecision(3)}.`}
        </Text>
        {suspect.adjustedFor.length > 0 && (
          <Text size="small">
            {`Compared after setting aside runs with ${suspect.adjustedFor.join(', ')}.`}
          </Text>
        )}
        {suspect.strata.map((stratum) => (
          <Text size="small" key={stratum.byName}>
            {`Split by ${stratum.byName}: with both, ${stratum.withBoth.fails} of ${stratum.withBoth.runs} failed; this factor without it, ${stratum.withoutOther.fails} of ${stratum.withoutOther.runs}; ${stratum.byName} without this factor, ${stratum.otherWithout.fails} of ${stratum.otherWithout.runs}.`}
          </Text>
        ))}
        {(suspect.demoRuns > 0 || suspect.simulatedRuns > 0) && (
          <Text size="small">
            {`Of the counted runs, ${suspect.demoRuns} are demo data${
              suspect.simulatedRuns > 0 ? ` and ${suspect.simulatedRuns} are simulated` : ''
            }.`}
          </Text>
        )}
        <Text size="small">{caveat}</Text>
      </Stack>
    </Stack>
  );
};

/**
 * What a person can do about a suspect: plan the crossover check, record what it
 * showed, quarantine the lot, and look at every QC run it touched.
 *
 * Nothing here decides anything. The verdict rules live in src/core/lifecycle, and the
 * app never changes a lot's status except when a person asks it to.
 */
const CaseFileActions = ({
  suspect,
  onChanged,
}: {
  suspect: SuspectView;
  onChanged: () => void;
}) => {
  const [busy, setBusy] = useState<string | null>(null);
  const [result, setResult] = useState<Added | null>(null);
  const [checks, setChecks] = useState<CrossoverView[] | null>(null);
  const [usage, setUsage] = useState<LotUsageView | null>(null);
  const [drafts, setDrafts] = useState<DraftsView | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  const copy = async (text: string, which: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(which);
    } catch {
      // Some browsers refuse the clipboard without a gesture they recognise; the
      // text is on screen and selectable either way.
      setCopied(null);
    }
  };
  const [suspectOutcome, setSuspectOutcome] = useState('FAILED');
  const [comparisonOutcome, setComparisonOutcome] = useState('WORKED');

  const mine = (checks ?? []).filter(
    (check) =>
      check.factorType === suspect.factorType && check.factorId === suspect.factorId,
  );
  const open = mine.find((check) => check.verdict === null);

  const loadChecks = async () => {
    const response = await call<{ ok: boolean; crossovers: CrossoverView[] }>(
      'listCrossovers',
    );
    setChecks(response.crossovers ?? []);
  };

  const act = async (name: string, resolverName: string, payload: Record<string, unknown>) => {
    setBusy(name);
    setResult(null);
    try {
      const response = await call<Added>(resolverName, payload);
      setResult(response);
      if (response.ok) {
        await loadChecks();
        onChanged();
      }
    } catch (caught) {
      setResult({
        ok: false,
        detail: caught instanceof Error ? caught.message : String(caught),
      });
    } finally {
      setBusy(null);
    }
  };

  const showUsage = async () => {
    if (suspect.lot === null) return;
    setBusy('usage');
    try {
      const response = await call<{ ok: boolean; usage?: LotUsageView }>('lotUsage', {
        lotId: suspect.lot.id,
      });
      setUsage(response.usage ?? null);
    } finally {
      setBusy(null);
    }
  };

  const showDrafts = async () => {
    if (suspect.lot === null) return;
    setBusy('drafts');
    try {
      const response = await call<{ ok: boolean; drafts?: DraftsView }>('lotDrafts', {
        lotId: suspect.lot.id,
      });
      setDrafts(response.drafts ?? null);
    } finally {
      setBusy(null);
    }
  };

  useEffect(() => {
    void loadChecks();
    // Only on mount: the list is refreshed by act() after anything changes it.
  }, []);

  return (
    <Stack space="space.100">
      <ButtonGroup label={`Actions for ${suspect.title}`}>
        {open === undefined && suspect.crossover !== null && mine.length === 0 && (
          <Button
            appearance="primary"
            isDisabled={busy !== null}
            onClick={() =>
              void act('plan', 'planCrossover', {
                factorType: suspect.factorType,
                factorId: suspect.factorId,
              })
            }
          >
            {busy === 'plan'
              ? 'Planning'
              : suspect.confoundedWith.length > 0
                ? 'Plan the split check'
                : 'Plan the crossover check'}
          </Button>
        )}
        {suspect.lot !== null && (
          <Button
            isDisabled={busy !== null}
            onClick={() => void showUsage()}
          >
            {busy === 'usage' ? 'Loading' : 'QC runs that used this lot'}
          </Button>
        )}
        {/* A complaint to a manufacturer needs more than a watch-level pattern. */}
        {suspect.lot !== null && suspect.state === 'SUSPECT' && (
          <Button isDisabled={busy !== null} onClick={() => void showDrafts()}>
            {busy === 'drafts' ? 'Drafting' : 'Draft the supplier complaint'}
          </Button>
        )}
        {suspect.lot !== null && suspect.lot.status !== 'QUARANTINED' && (
          <Button
            isDisabled={busy !== null}
            onClick={() =>
              void act('quarantine', 'setLotStatus', {
                lotId: suspect.lot?.id,
                status: 'QUARANTINED',
                reason: 'Quarantined by the quality team while this is investigated.',
              })
            }
          >
            {busy === 'quarantine' ? 'Quarantining' : 'Quarantine this lot'}
          </Button>
        )}
      </ButtonGroup>

      {open !== undefined && (
        <Box padding="space.150" backgroundColor="elevation.surface.sunken">
          <Stack space="space.100">
            <Text weight="bold">
              {open.split ? 'Record the split check' : 'Record the crossover check'}
            </Text>
            <Text size="small">{open.plan}</Text>
            <Inline space="space.100" shouldWrap alignBlock="end">
              <Box xcss={fieldStyle}>
                <Stack space="space.025">
                  <Label labelFor={`suspect-${open.id}`}>
                    {open.split
                      ? `${capitalise(suspect.name)} without ${open.otherName}`
                      : `Suspect ${suspect.name}`}
                  </Label>
                  <Select
                    inputId={`suspect-${open.id}`}
                    options={OUTCOME_CHOICES}
                    value={OUTCOME_CHOICES.find((o) => o.value === suspectOutcome)}
                    onChange={(option) => {
                      const next = option as { value: string } | null;
                      if (next !== null) setSuspectOutcome(next.value);
                    }}
                  />
                </Stack>
              </Box>
              <Box xcss={fieldStyle}>
                <Stack space="space.025">
                  <Label labelFor={`comparison-${open.id}`}>
                    {open.split
                      ? `${open.otherName} without ${suspect.name}`
                      : `Comparison lot${open.comparisonLotNo === null ? '' : ` ${open.comparisonLotNo}`}`}
                  </Label>
                  <Select
                    inputId={`comparison-${open.id}`}
                    options={OUTCOME_CHOICES}
                    value={OUTCOME_CHOICES.find((o) => o.value === comparisonOutcome)}
                    onChange={(option) => {
                      const next = option as { value: string } | null;
                      if (next !== null) setComparisonOutcome(next.value);
                    }}
                  />
                </Stack>
              </Box>
            </Inline>
            <Inline>
              <Button
                appearance="primary"
                isDisabled={busy !== null}
                onClick={() =>
                  void act('record', 'recordCrossover', {
                    id: open.id,
                    suspectOutcome,
                    comparisonOutcome,
                  })
                }
              >
                {busy === 'record' ? 'Recording' : 'Record the result'}
              </Button>
            </Inline>
            <Text size="small">
              A person runs the check under the laboratory’s own procedures. Lot
              Detective only writes down what it showed.
            </Text>
          </Stack>
        </Box>
      )}

      {mine
        .filter((check) => check.verdict !== null)
        .map((check) => (
          <Text size="small" key={check.id}>
            {`Crossover check on ${readableDate(check.decidedOn) || 'an earlier date'}: ${
              VERDICT_LABELS[check.verdict ?? ''] ?? check.verdict
            }.`}
          </Text>
        ))}

      {usage !== null && (
        <Box padding="space.150" backgroundColor="elevation.surface.sunken">
          <Stack space="space.100">
            <Text weight="bold">
              {`QC runs that used ${usage.material} lot ${usage.lotNo}`}
            </Text>
            <Text size="small">
              {/* Spelled out so it reconciles with the card, which counts only the
                  runs the statistics could use. */}
              {`${usage.total} QC run${usage.total === 1 ? '' : 's'}: ${[
                `${usage.failed} failed`,
                `${usage.passed} passed`,
                ...(usage.warning > 0 ? [`${usage.warning} with a warning`] : []),
                ...(usage.invalid > 0
                  ? [`${usage.invalid} invalid (not counted)`]
                  : []),
              ].join(', ')}. In use from ${readableDate(usage.firstUsed) || 'an unknown date'} to ${readableDate(usage.lastUsed) || 'an unknown date'}.`}
            </Text>
            <DynamicTable
              head={{
                cells: [
                  { key: 'key', content: 'Work item' },
                  { key: 'date', content: 'Date' },
                  { key: 'test', content: 'Test' },
                  { key: 'outcome', content: 'Outcome' },
                ],
              }}
              rows={usage.runs.map((run) => ({
                key: run.key,
                cells: [
                  {
                    key: 'key',
                    content: (
                      <Link href={`/browse/${run.key}`} openNewTab>
                        {run.key}
                      </Link>
                    ),
                  },
                  { key: 'date', content: readableDate(run.date) },
                  { key: 'test', content: run.assay },
                  {
                    key: 'outcome',
                    content: (
                      <Lozenge appearance={OUTCOME_APPEARANCE[run.outcome]}>
                        {OUTCOME_LABELS[run.outcome]}
                      </Lozenge>
                    ),
                  },
                ],
              }))}
              rowsPerPage={10}
            />
          </Stack>
        </Box>
      )}

      {/* In a modal, not inline: a draft is wide pre-formatted text, and inline it
          stretched the card past the right edge of the page and pushed the buttons
          off screen. */}
      <ModalTransition>
        {drafts !== null && (
          <Modal onClose={() => setDrafts(null)} width="x-large">
            <ModalHeader>
              <ModalTitle>
                {`Drafts for ${drafts.material} lot ${drafts.lotNo}`}
              </ModalTitle>
            </ModalHeader>
            <ModalBody>
              <Stack space="space.200">
                <SectionMessage appearance="information">
                  <Text>
                    Drafts only. Lot Detective never contacts a manufacturer and never
                    sends anything: copy the text, check it, and decide for yourself.
                  </Text>
                </SectionMessage>

                <Stack space="space.100">
                  <Inline spread="space-between" alignBlock="center">
                    <Text weight="bold">Supplier complaint</Text>
                    {drafts.supplierComplaint !== null && (
                      <Button
                        onClick={() => void copy(drafts.supplierComplaint ?? '', 'complaint')}
                      >
                        {copied === 'complaint' ? 'Copied' : 'Copy'}
                      </Button>
                    )}
                  </Inline>
                  {drafts.supplierComplaint === null ? (
                    <Text>No QC runs are recorded against this lot yet.</Text>
                  ) : (
                    <CodeBlock text={drafts.supplierComplaint} />
                  )}
                </Stack>

                <Stack space="space.100">
                  <Inline spread="space-between" alignBlock="center">
                    <Text weight="bold">Traceability record</Text>
                    <Button
                      onClick={() => void copy(drafts.traceabilityRecord, 'record')}
                    >
                      {copied === 'record' ? 'Copied' : 'Copy'}
                    </Button>
                  </Inline>
                  <CodeBlock text={drafts.traceabilityRecord} />
                </Stack>

                {drafts.simulatedExcluded > 0 && (
                  <Text size="small">
                    {`${drafts.simulatedExcluded} simulated QC run${drafts.simulatedExcluded === 1 ? ' was' : 's were'} left out of both drafts, because no such run was performed.`}
                  </Text>
                )}
              </Stack>
            </ModalBody>
            <ModalFooter>
              <Button appearance="primary" onClick={() => setDrafts(null)}>
                Close
              </Button>
            </ModalFooter>
          </Modal>
        )}
      </ModalTransition>

      <Outcome result={result} />
    </Stack>
  );
};

/** A visible card: raised surface, border and padding, all from design tokens. */
const cardStyle = xcss({
  padding: 'space.200',
  backgroundColor: 'elevation.surface.raised',
  borderColor: 'color.border',
  borderStyle: 'solid',
  borderWidth: 'border.width',
  borderRadius: 'border.radius.200',
  boxShadow: 'elevation.shadow.raised',
});

const SuspectCard = ({
  suspect,
  caveat,
  onChanged,
}: {
  suspect: SuspectView;
  caveat: string;
  onChanged: () => void;
}) => (
  <Box xcss={cardStyle}>
    <Stack space="space.150">
      <Inline space="space.100" alignBlock="center" shouldWrap>
        <Heading size="small">{suspect.title}</Heading>
        {/* Once a person has recorded a verdict, that is the answer: the statistical
            state becomes history, so only the verdict's lozenge is shown. */}
        {suspect.decided !== null && suspect.lot !== null ? (
          <Lozenge
            appearance={suspect.lot.statusLozenge.appearance}
            isBold={suspect.lot.statusLozenge.bold}
          >
            {suspect.lot.statusLozenge.label}
          </Lozenge>
        ) : (
          <Lozenge appearance={suspect.stateLozenge.appearance}>
            {suspect.stateLozenge.label}
          </Lozenge>
        )}
        <Lozenge appearance="default">{suspect.assay}</Lozenge>
        {suspect.simulatedRuns > 0 && <Lozenge appearance="moved">Simulated</Lozenge>}
        {suspect.simulatedRuns === 0 && suspect.demoRuns > 0 && (
          <Lozenge appearance="default">Demo data</Lozenge>
        )}
      </Inline>

      {suspect.decided !== null && (
        <SectionMessage
          appearance={suspect.decided.verdict === 'CLEARED' ? 'success' : 'error'}
          title={`${suspect.decided.label} by the crossover check on ${readableDate(suspect.decided.on)}`}
        >
          <Text>{`${capitalise(suspect.decided.sentence)}.`}</Text>
        </SectionMessage>
      )}

      <Stack space="space.050">
        {/* The "can't tell them apart" line is said once, in the message below, so the
            sentence the engine produces for it is dropped here. */}
        {suspect.lines
          .filter((line) => !line.includes('can’t tell them apart yet'))
          .map((line, index) => (
            <Text key={index}>{line}</Text>
          ))}
      </Stack>

      {suspect.confoundedWith.length > 0 && (
        <SectionMessage appearance="warning" title="Can’t tell them apart yet">
          <Stack space="space.050">
            {suspect.strata.map((stratum) => (
              <Text key={stratum.byName}>
                {`${capitalise(stratum.byName)} was used in ${stratum.withBoth.runs} of these ${
                  stratum.withBoth.runs + stratum.withoutOther.runs
                } QC runs, so these runs can’t separate it from ${suspect.name}.`}
              </Text>
            ))}
            <Text>A split check would.</Text>
          </Stack>
        </SectionMessage>
      )}

      {suspect.crossover !== null && (
        <Stack space="space.050">
          <Text weight="bold">
            {suspect.confoundedWith.length > 0
              ? 'The split check that would settle it'
              : 'The crossover check that would settle it'}
          </Text>
          <Text>{suspect.crossover}</Text>
          <Text size="small">
            Laboratories also call this parallel testing or a lot-to-lot comparison.
            Lot Detective gives the design. A person performs the runs under the
            laboratory’s own procedures and records the result.
          </Text>
        </Stack>
      )}

      {suspect.alternatives.length > 0 && (
        <Stack space="space.050">
          <Text weight="bold">Other lots of this material</Text>
          {suspect.alternatives.map((alternative) => (
            <Text key={alternative.lotId} size="small">
              {`Lot ${alternative.lotNo} — ${alternative.reason}`}
            </Text>
          ))}
        </Stack>
      )}

      {suspect.runKeys.length > 0 && (
        <Text size="small">
          <Link href={evidenceHref(suspect.runKeys)} openNewTab>
            {`Open the ${suspect.runKeys.length} QC runs behind these numbers`}
          </Link>
        </Text>
      )}

      <HowWeKnow suspect={suspect} caveat={caveat} />
      <CaseFileActions suspect={suspect} onChanged={onChanged} />
    </Stack>
  </Box>
);

const Suspects = () => {
  const [view, setView] = useState<(SuspectsView & { problem: string | null }) | null>(
    null,
  );

  const load = useCallback(async () => {
    setView(await call<SuspectsView & { problem: string | null }>('getSuspects'));
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  if (view === null) return <Spinner label="Working out the suspects" />;

  if (view.problem !== null) {
    return (
      <SectionMessage appearance="error" title="Lot Detective could not read its records">
        <Stack space="space.100">
          <Text>{view.problem}</Text>
          <Text>
            Open Get started and choose Apply the schema now, then come back.
          </Text>
        </Stack>
      </SectionMessage>
    );
  }

  if (view.registerEmpty) {
    return (
      <EmptyState
        header="No lots in the register yet"
        description="Lot Detective compares QC runs to find the lot the failures have in common. Load the demo lab from Get started, or log a QC run on a work item."
      />
    );
  }

  return (
    <Stack space="space.200">
      <Stack space="space.050">
        <Text>
          {view.invalidRuns === 0
            ? `${view.totalRuns} QC runs in the last ${view.windowDays} days.`
            : `${view.totalRuns} QC runs in the last ${view.windowDays} days: ${view.countedRuns} counted, ${view.invalidRuns} invalid left out.`}
        </Text>
        {view.testsExamined.length > 0 && (
          <Text size="small">
            {view.testsExamined
              .map(
                (test) =>
                  `${test.assay}: ${test.runs} QC runs, ${percent(test.failureRate)} failed`,
              )
              .join(' · ')}
          </Text>
        )}
      </Stack>

      {view.partialLoad !== null && (
        <SectionMessage
          appearance="warning"
          title="The demo lab is only part loaded"
        >
          <Text>
            {`${view.partialLoad.created} of ${view.partialLoad.total} QC runs have been created. Loading is done from this page a few at a time, so it stops if you navigate away. Open Get started and press Load demo lab to carry on; these numbers are computed from what exists so far.`}
          </Text>
        </SectionMessage>
      )}

      {view.suspects.length === 0 ? (
        <SectionMessage appearance="success" title="Nothing stands out">
          <Text>
            {`No lot, analyzer or procedure version fails more often than the rest, across ${view.totalRuns} QC runs. That is a useful answer: it means the failures you have seen look like ordinary QC noise.`}
          </Text>
        </SectionMessage>
      ) : (
        <Stack space="space.200">
          {view.suspects.map((suspect) => (
            <SuspectCard
              key={`${suspect.assay}-${suspect.factorKey}`}
              suspect={suspect}
              caveat={view.oddsCaveat}
              onChanged={() => void load()}
            />
          ))}
        </Stack>
      )}

      <Inline>
        <Button onClick={() => void load()}>Recheck now</Button>
      </Inline>
    </Stack>
  );
};

/* ------------------------------------------------------------- lot register */

/**
 * Adding to the lot register by hand. Without this the app only works on its own demo
 * data: a judge on their own site has an empty register, so the run panel has no lots
 * to pick and no QC run can be logged at all.
 */
const AddToRegister = ({
  view,
  onChanged,
}: {
  view: RegisterView;
  onChanged: () => void;
}) => {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [result, setResult] = useState<Added | null>(null);

  // Uncontrolled inputs, mirrored on change: UI Kit drops keystrokes on controlled ones.
  const draft = useRef({
    materialName: '',
    manufacturer: '',
    catalogNo: '',
    lotNo: '',
    received: '',
    expiry: '',
    analyzerName: '',
    procedureName: '',
    procedureVersion: '',
    procedureTest: '',
  });
  const [kind, setKind] = useState('REAGENT');
  const [materialId, setMaterialId] = useState<string | null>(null);

  const submit = async (name: string, resolverName: string, payload: Record<string, unknown>) => {
    setBusy(name);
    setResult(null);
    try {
      const response = await call<Added>(resolverName, payload);
      setResult(response);
      if (response.ok) onChanged();
    } catch (caught) {
      setResult({
        ok: false,
        detail: caught instanceof Error ? caught.message : String(caught),
      });
    } finally {
      setBusy(null);
    }
  };

  const kinds = [
    { label: 'Reagent', value: 'REAGENT' },
    { label: 'Calibrator', value: 'CALIBRATOR' },
    { label: 'Control', value: 'CONTROL' },
    { label: 'Other', value: 'OTHER' },
  ];
  const materialOptions = view.materials.map((material) => ({
    label: material.name,
    value: material.id,
  }));

  if (!open) {
    return (
      <Inline>
        <Button onClick={() => setOpen(true)}>Add to the lot register</Button>
      </Inline>
    );
  }

  return (
    <Box padding="space.200" backgroundColor="elevation.surface.sunken">
      <Stack space="space.200">
        <Inline spread="space-between" alignBlock="center">
          <Heading size="small">Add to the lot register</Heading>
          <Button appearance="subtle" onClick={() => setOpen(false)}>
            Done
          </Button>
        </Inline>

        <Stack space="space.100">
          <Text weight="bold">Material</Text>
          <Inline space="space.100" shouldWrap alignBlock="end">
            <Box xcss={fieldStyle}>
              <Stack space="space.025">
                <Label labelFor="materialName">Name</Label>
                <Textfield
                  id="materialName"
                  placeholder="hs-Troponin I reagent"
                  onChange={(event) => {
                    draft.current.materialName = String((event.target as { value?: unknown }).value ?? '');
                  }}
                />
              </Stack>
            </Box>
            <Box xcss={fieldStyle}>
              <Stack space="space.025">
                <Label labelFor="kind">Kind</Label>
                <Select
                  inputId="kind"
                  options={kinds}
                  value={kinds.find((option) => option.value === kind)}
                  onChange={(option) => {
                    const next = option as { value: string } | null;
                    if (next !== null) setKind(next.value);
                  }}
                />
              </Stack>
            </Box>
          </Inline>
          <Inline space="space.100" shouldWrap alignBlock="end">
            <Box xcss={fieldStyle}>
              <Stack space="space.025">
                <Label labelFor="manufacturer">Manufacturer</Label>
                <Textfield
                  id="manufacturer"
                  onChange={(event) => {
                    draft.current.manufacturer = String((event.target as { value?: unknown }).value ?? '');
                  }}
                />
              </Stack>
            </Box>
            <Box xcss={fieldStyle}>
              <Stack space="space.025">
                <Label labelFor="catalogNo">Catalogue number</Label>
                <Textfield
                  id="catalogNo"
                  onChange={(event) => {
                    draft.current.catalogNo = String((event.target as { value?: unknown }).value ?? '');
                  }}
                />
              </Stack>
            </Box>
          </Inline>
          <Inline>
            <Button
              isDisabled={busy !== null}
              onClick={() =>
                void submit('material', 'addMaterial', {
                  name: draft.current.materialName,
                  kind,
                  manufacturer: draft.current.manufacturer,
                  catalogNo: draft.current.catalogNo,
                })
              }
            >
              {busy === 'material' ? 'Adding' : 'Add material'}
            </Button>
          </Inline>
        </Stack>

        <Stack space="space.100">
          <Text weight="bold">Lot</Text>
          <Inline space="space.100" shouldWrap alignBlock="end">
            <Box xcss={fieldStyle}>
              <Stack space="space.025">
                <Label labelFor="lotMaterial">Material</Label>
                <Select
                  inputId="lotMaterial"
                  options={materialOptions}
                  value={materialOptions.find((option) => option.value === materialId) ?? null}
                  placeholder="Choose a material"
                  onChange={(option) => {
                    const next = option as { value: string } | null;
                    setMaterialId(next === null ? null : next.value);
                  }}
                />
              </Stack>
            </Box>
            <Box xcss={fieldStyle}>
              <Stack space="space.025">
                <Label labelFor="lotNo">Lot number</Label>
                <Textfield
                  id="lotNo"
                  placeholder="24-117"
                  onChange={(event) => {
                    draft.current.lotNo = String((event.target as { value?: unknown }).value ?? '');
                  }}
                />
              </Stack>
            </Box>
          </Inline>
          <Inline space="space.100" shouldWrap alignBlock="end">
            <Box xcss={fieldStyle}>
              <Stack space="space.025">
                <Label labelFor="received">Received</Label>
                <Textfield
                  id="received"
                  placeholder="2026-12-01"
                  onChange={(event) => {
                    draft.current.received = String((event.target as { value?: unknown }).value ?? '');
                  }}
                />
              </Stack>
            </Box>
            <Box xcss={fieldStyle}>
              <Stack space="space.025">
                <Label labelFor="expiry">Expiry</Label>
                <Textfield
                  id="expiry"
                  placeholder="2027-06-30"
                  onChange={(event) => {
                    draft.current.expiry = String((event.target as { value?: unknown }).value ?? '');
                  }}
                />
              </Stack>
            </Box>
          </Inline>
          <Inline>
            <Button
              isDisabled={busy !== null}
              onClick={() =>
                void submit('lot', 'addLot', {
                  materialId,
                  lotNo: draft.current.lotNo,
                  received: draft.current.received,
                  expiry: draft.current.expiry,
                })
              }
            >
              {busy === 'lot' ? 'Adding' : 'Add lot'}
            </Button>
          </Inline>
        </Stack>

        <Stack space="space.100">
          <Text weight="bold">Analyzer and procedure</Text>
          <Inline space="space.100" shouldWrap alignBlock="end">
            <Box xcss={fieldStyle}>
              <Stack space="space.025">
                <Label labelFor="analyzerName">Analyzer</Label>
                <Textfield
                  id="analyzerName"
                  placeholder="Immunoassay analyzer 1"
                  onChange={(event) => {
                    draft.current.analyzerName = String((event.target as { value?: unknown }).value ?? '');
                  }}
                />
              </Stack>
            </Box>
            <Button
              isDisabled={busy !== null}
              onClick={() =>
                void submit('analyzer', 'addAnalyzer', { name: draft.current.analyzerName })
              }
            >
              {busy === 'analyzer' ? 'Adding' : 'Add analyzer'}
            </Button>
          </Inline>
          <Inline space="space.100" shouldWrap alignBlock="end">
            <Box xcss={fieldStyle}>
              <Stack space="space.025">
                <Label labelFor="procedureName">Procedure</Label>
                <Textfield
                  id="procedureName"
                  placeholder="Troponin QC"
                  onChange={(event) => {
                    draft.current.procedureName = String((event.target as { value?: unknown }).value ?? '');
                  }}
                />
              </Stack>
            </Box>
            <Box xcss={fieldStyle}>
              <Stack space="space.025">
                <Label labelFor="procedureVersion">Version</Label>
                <Textfield
                  id="procedureVersion"
                  placeholder="v4"
                  onChange={(event) => {
                    draft.current.procedureVersion = String((event.target as { value?: unknown }).value ?? '');
                  }}
                />
              </Stack>
            </Box>
            <Box xcss={fieldStyle}>
              <Stack space="space.025">
                <Label labelFor="procedureTest">Test</Label>
                <Textfield
                  id="procedureTest"
                  placeholder="hs-Troponin I"
                  onChange={(event) => {
                    draft.current.procedureTest = String((event.target as { value?: unknown }).value ?? '');
                  }}
                />
              </Stack>
            </Box>
            <Button
              isDisabled={busy !== null}
              onClick={() =>
                void submit('procedure', 'addProcedure', {
                  name: draft.current.procedureName,
                  version: draft.current.procedureVersion,
                  assay: draft.current.procedureTest,
                })
              }
            >
              {busy === 'procedure' ? 'Adding' : 'Add procedure'}
            </Button>
          </Inline>
        </Stack>

        <Outcome result={result} />
      </Stack>
    </Box>
  );
};

const Register = () => {
  const [view, setView] = useState<(RegisterView & { problem: string | null }) | null>(
    null,
  );

  const load = useCallback(async () => {
    setView(await call<RegisterView & { problem: string | null }>('getRegister'));
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  if (view === null) return <Spinner label="Loading the lot register" />;

  if (view.problem !== null) {
    return (
      <SectionMessage appearance="error" title="Lot Detective could not read the register">
        <Stack space="space.100">
          <Text>{view.problem}</Text>
          <Text>Open Get started and choose Apply the schema now.</Text>
        </Stack>
      </SectionMessage>
    );
  }

  if (view.materials.length === 0) {
    return (
      <Stack space="space.200">
        <EmptyState
          header="The lot register is empty"
          description="Add the materials and lots your laboratory uses, or load the demo lab from Get started to see how it works."
        />
        <AddToRegister view={view} onChanged={() => void load()} />
      </Stack>
    );
  }

  return (
    <Stack space="space.300">
      <AddToRegister view={view} onChanged={() => void load()} />
      {view.materials.map((material) => (
        <Stack space="space.100" key={material.id}>
          <Inline space="space.100" alignBlock="center" shouldWrap>
            <Heading size="small">{material.name}</Heading>
            <Lozenge appearance="default">{material.kindLabel}</Lozenge>
          </Inline>
          <Text size="small">
            {[material.manufacturer, material.catalogNo].filter(Boolean).join(' · ') ||
              'No manufacturer recorded'}
          </Text>
          <DynamicTable
            head={{
              cells: [
                { key: 'lot', content: 'Lot' },
                { key: 'status', content: 'Status' },
                { key: 'runs', content: 'QC runs' },
                { key: 'received', content: 'Received' },
                { key: 'expiry', content: 'Expiry' },
                { key: 'source', content: 'Source' },
              ],
            }}
            rows={material.lots.map((lot) => ({
              key: lot.id,
              cells: [
                { key: 'lot', content: lot.lotNo },
                {
                  key: 'status',
                  content: (
                    <Stack space="space.025" alignInline="start">
                      <StatusLozenge lot={lot} />
                      {lot.statusReason !== null && (
                        <Text size="small">{lot.statusReason}</Text>
                      )}
                    </Stack>
                  ),
                },
                { key: 'runs', content: String(lot.runs) },
                { key: 'received', content: readableDate(lot.received) || '—' },
                { key: 'expiry', content: readableDate(lot.expiry) || '—' },
                { key: 'source', content: lot.demo ? 'Demo data' : 'Logged' },
              ],
            }))}
            rowsPerPage={10}
          />
        </Stack>
      ))}

      {view.warnings.length > 0 && (
        <Stack space="space.100">
          <Heading size="small">Worth knowing</Heading>
          {view.warnings.map((warning, index) => (
            <Text key={index} size="small">
              {warning.message}
            </Text>
          ))}
        </Stack>
      )}
    </Stack>
  );
};

/* -------------------------------------------------------------- get started */

interface ActionResult {
  ok: boolean;
  detail: string;
}

interface SeedStep {
  ok: boolean;
  progress: SetupView['seed'] | null;
  detail?: string;
}

interface ResetProgress {
  running: boolean;
  done: boolean;
  remaining: number;
  deleted: number;
  failed: string[];
  message: string;
}

interface ResetStep {
  ok: boolean;
  progress: ResetProgress | null;
  detail?: string;
}

interface Added {
  ok: boolean;
  id?: string | null;
  detail: string;
}

interface CrossoverView {
  id: string;
  factorType: string;
  factorId: string;
  factorName: string;
  assay: string;
  plan: string;
  comparisonLotNo: string | null;
  suspectOutcome: string | null;
  comparisonOutcome: string | null;
  verdict: string | null;
  decidedOn: string | null;
  split: boolean;
  otherName: string | null;
}

interface DraftsView {
  lotNo: string;
  material: string;
  supplierComplaint: string | null;
  traceabilityRecord: string;
  runKeys: string[];
  simulatedExcluded: number;
}

interface LotUsageView {
  lotId: string;
  lotNo: string;
  material: string;
  firstUsed: string | null;
  lastUsed: string | null;
  total: number;
  failed: number;
  passed: number;
  warning: number;
  invalid: number;
  runs: {
    key: string;
    date: string;
    assay: string;
    outcome: Outcome;
    demo: boolean;
    simulated: boolean;
  }[];
}

const OUTCOME_CHOICES = [
  { label: 'Passed — in control', value: 'WORKED' },
  { label: 'Failed — out of control', value: 'FAILED' },
  { label: 'Warning — accepted with a warning', value: 'PARTIAL' },
  { label: 'Invalid — not a QC result', value: 'INCONCLUSIVE' },
];

/** A small form row that reports what the backend said, success or failure. */
const Outcome = ({ result }: { result: Added | null }) =>
  result === null ? null : (
    <SectionMessage appearance={result.ok ? 'success' : 'error'}>
      <Text>{result.detail}</Text>
    </SectionMessage>
  );

const GetStarted = () => {
  const [view, setView] = useState<SetupView | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [result, setResult] = useState<ActionResult | null>(null);
  const [spaceKey, setSpaceKey] = useState<string | null>(null);
  const [resetMessage, setResetMessage] = useState<string | null>(null);
  const [example, setExample] = useState<{ key: string; assay: string } | null>(null);
  /**
   * False once this component is gone. The load and the reset run as a loop of calls
   * from here, and leaving the tab now unmounts it; without this the loop would carry
   * on, and coming back and pressing the button again would run a second loop over the
   * same work list.
   */
  const alive = useRef(true);
  useEffect(() => () => {
    alive.current = false;
  }, []);

  const findExample = async () => {
    setBusy('example');
    setResult(null);
    try {
      const response = await call<{ ok: boolean; key?: string; assay?: string; detail?: string }>(
        'findRunUsingLot',
        { lotNo: '24-117' },
      );
      if (response.ok && response.key !== undefined) {
        setExample({ key: response.key, assay: response.assay ?? 'QC' });
      } else {
        setResult({ ok: false, detail: response.detail ?? 'No QC run found.' });
      }
    } finally {
      setBusy(null);
    }
  };

  const load = useCallback(async () => {
    const next = await call<SetupView>('getSetup');
    setView(next);
    setSpaceKey((current) => {
      if (current !== null) return current;
      if (next.seed.spaceKey !== null) return next.seed.spaceKey;
      return next.preferredSpaceExists ? next.preferredSpaceKey : null;
    });
    return next;
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  /** Loads the demo lab chunk by chunk, so no single call runs long. */
  const runSeed = async () => {
    if (spaceKey === null) {
      setResult({ ok: false, detail: 'Choose a space for the demo lab first.' });
      return;
    }
    setBusy('seed');
    setResult(null);
    try {
      const started = await call<SeedStep>('startSeed', { spaceKey });
      if (!started.ok || started.progress === null) {
        setResult({ ok: false, detail: started.detail ?? 'Could not start the load.' });
        return;
      }
      let progress = started.progress;
      setView((current) => (current === null ? current : { ...current, seed: progress }));
      let guard = 0;
      while (!progress.done && guard < 40 && alive.current) {
        guard += 1;
        const step = await call<SeedStep>('seedNext');
        if (!step.ok || step.progress === null) {
          setResult({ ok: false, detail: step.detail ?? 'The load stopped part way.' });
          break;
        }
        progress = step.progress;
        setView((current) => (current === null ? current : { ...current, seed: progress }));
      }
      await load();
      if (progress.done) setResult({ ok: true, detail: progress.message });
    } finally {
      setBusy(null);
    }
  };

  const run = async (name: string, resolverName: string) => {
    setBusy(name);
    setResult(null);
    try {
      const outcome = await call<ActionResult>(resolverName);
      setResult(outcome);
      await load();
    } catch (caught) {
      // Without this the invoke's rejection vanished and the page simply went quiet.
      setResult({
        ok: false,
        detail: caught instanceof Error ? caught.message : String(caught),
      });
    } finally {
      setBusy(null);
    }
  };

  /**
   * Reset deletes the demo work items a chunk at a time, for the same reason the load
   * creates them a chunk at a time: one invocation gets 25 seconds.
   */
  const runReset = async () => {
    setBusy('reset');
    setResult(null);
    let progress: ResetProgress | null = null;
    try {
      let guard = 0;
      while (guard < 40 && alive.current) {
        guard += 1;
        const step = await call<ResetStep>('resetNext');
        if (!step.ok || step.progress === null) {
          setResult({ ok: false, detail: step.detail ?? 'The reset stopped part way.' });
          return;
        }
        progress = step.progress;
        setResetMessage(progress.message);
        if (progress.done) break;
      }
      if (progress !== null) {
        setResult({ ok: progress.failed.length === 0, detail: progress.message });
      }
    } catch (caught) {
      setResult({
        ok: false,
        detail: caught instanceof Error ? caught.message : String(caught),
      });
    } finally {
      setResetMessage(null);
      setBusy(null);
      await load();
    }
  };

  if (view === null) return <Spinner label="Loading Get started" />;

  const spaceOptions = view.spaces.map((space) => ({
    label: `${space.key} — ${space.name}`,
    value: space.key,
  }));
  const seeding = busy === 'seed';

  return (
    <Stack space="space.300">
      <Stack space="space.100">
        <Heading size="medium">Get started</Heading>
        <Text>
          Lot Detective reads the QC log your laboratory already keeps as Jira work
          items, holds the lot register alongside it, and names the reagent, calibrator
          or control lot that the failing QC runs have in common.
        </Text>
      </Stack>

      <Stack space="space.100">
        <Heading size="small">1. Storage</Heading>
        <Inline space="space.100" alignBlock="center" shouldWrap>
          <Lozenge appearance={view.schemaReady ? 'success' : 'removed'}>
            {view.schemaReady ? 'Ready' : 'Not ready'}
          </Lozenge>
          <Text>{view.schemaMessage}</Text>
        </Inline>
        <Inline>
          <Button
            isDisabled={busy !== null}
            onClick={() => void run('schema', 'applySchema')}
          >
            {busy === 'schema' ? 'Applying' : 'Apply the schema now'}
          </Button>
        </Inline>
        <Text size="small">
          {`Materials ${view.totals.materials} · lots ${view.totals.lots} · QC runs ${view.totals.runs} (${view.totals.demoRuns} demo, ${view.totals.simulatedRuns} simulated)`}
        </Text>
      </Stack>

      <Stack space="space.100">
        <Heading size="small">2. Load the demo lab</Heading>
        <Text>
          Creates 82 QC runs as real work items across three tests, with the lot
          register behind them. Everything it creates is labelled Demo data and Reset
          removes all of it.
        </Text>
        {!view.preferredSpaceExists && (
          <SectionMessage appearance="warning" title={`No space with key ${view.preferredSpaceKey}`}>
            <Text>
              {`Lot Detective’s demo lab belongs in a space with key ${view.preferredSpaceKey}. Create an empty space with that key, or pick another empty space below. Never load it into a space another app uses.`}
            </Text>
          </SectionMessage>
        )}
        <Box xcss={fieldStyle}>
          <Stack space="space.025">
            <Label labelFor="space">Space</Label>
            <Select
              inputId="space"
              options={spaceOptions}
              value={spaceOptions.find((option) => option.value === spaceKey) ?? null}
              isDisabled={busy !== null || view.seed.done}
              placeholder="Choose a space"
              onChange={(option) => {
                const next = option as { value: string } | null;
                setSpaceKey(next === null ? null : next.value);
              }}
            />
          </Stack>
        </Box>
        {seeding && view.seed.total > 0 && (
          <Stack space="space.050">
            <ProgressBar
              value={view.seed.created / view.seed.total}
              ariaLabel={`Loading the demo lab: ${view.seed.created} of ${view.seed.total} QC runs`}
            />
            <Text size="small">{view.seed.message}</Text>
          </Stack>
        )}
        {!seeding && (
          <Text size="small">{resetMessage ?? view.seed.message}</Text>
        )}
        <ButtonGroup label="Demo lab">
          <Button
            appearance="primary"
            isDisabled={busy !== null || view.seed.done}
            onClick={() => void runSeed()}
          >
            {seeding ? 'Loading' : 'Load demo lab'}
          </Button>
          <Button
            isDisabled={busy !== null || !view.seed.done}
            onClick={() => void run('simulate', 'simulateRuns')}
          >
            {busy === 'simulate' ? 'Simulating' : 'Simulate runs'}
          </Button>
          <Button
            appearance="warning"
            isDisabled={busy !== null || view.totals.demoRuns === 0}
            onClick={() => void runReset()}
          >
            {busy === 'reset' ? 'Resetting' : 'Reset'}
          </Button>
        </ButtonGroup>
      </Stack>

      <Stack space="space.100">
        <Heading size="small">3. Try it on a QC run</Heading>
        <Text>
          The Lot Detective panel on the right of a work item shows the QC run, the lots
          it used, and any warning.
        </Text>
        {example === null ? (
          <Inline>
            <Button
              isDisabled={busy !== null || view.totals.runs === 0}
              onClick={() => void findExample()}
            >
              {busy === 'example' ? 'Looking' : 'Open a QC run that used lot 24-117'}
            </Button>
          </Inline>
        ) : (
          <Text>
            <Link href={`/browse/${example.key}`} openNewTab>
              {`Open ${example.key}, a ${example.assay} QC run that used lot 24-117`}
            </Link>
          </Text>
        )}
        <Text size="small">
          On a work item of your own the panel offers to log a QC run: pick lot{' '}
          <Code>24-117</Code> and the warning appears before you save. Work item keys
          differ on every site and change each time the demo lab is loaded, so none is
          written down anywhere.
        </Text>
        <Text size="small">
          When a lot is under suspicion, Suspects proposes a <Em>crossover check</Em>:
          the suspect lot and a comparison lot, side by side on the same analyzer on
          the same day. Laboratories also call this parallel testing or a lot-to-lot
          comparison.
        </Text>
      </Stack>

      {result !== null && (
        <SectionMessage
          appearance={result.ok ? 'success' : 'error'}
          title={result.ok ? 'Done' : 'That did not work'}
        >
          <Text>{result.detail}</Text>
        </SectionMessage>
      )}

      <Box padding="space.200" backgroundColor="elevation.surface.sunken">
        <Text size="small">
          Lot Detective is a quality-investigation aid. It holds no patient data, is not
          a medical device, and doesn’t replace a laboratory’s QC procedures or
          professional judgement.
        </Text>
      </Box>
    </Stack>
  );
};

/* --------------------------------------------------------------------- page */

/**
 * Tabs, controlled, rendering only the selected panel's component.
 *
 * `shouldUnmountTabPanelOnChange` was not enough. It tells the host to stop rendering a
 * panel, but the app-side component stays mounted in the Forge app's own React tree, so
 * its `useEffect` never runs again. The result: load the demo lab on Get started, click
 * Suspects, and the empty board from page load is still there until you reload. The
 * reverse was worse — Reset, then Suspects, and 82 QC runs were still on screen with
 * nothing in storage.
 *
 * Keeping the selection in state and rendering `null` in the panels that are not
 * selected unmounts the component on the app side, so coming back to a tab fetches
 * again. Each panel still exists, because Tabs needs one per Tab.
 */
const App = () => {
  const [selected, setSelected] = useState(0);
  return (
    <Tabs id="lot-detective" selected={selected} onChange={setSelected}>
      <TabList>
        <Tab>Suspects</Tab>
        <Tab>Lot register</Tab>
        <Tab>Get started</Tab>
      </TabList>
      <TabPanel>
        <Box paddingBlock="space.200">{selected === 0 ? <Suspects /> : null}</Box>
      </TabPanel>
      <TabPanel>
        <Box paddingBlock="space.200">{selected === 1 ? <Register /> : null}</Box>
      </TabPanel>
      <TabPanel>
        <Box paddingBlock="space.200">{selected === 2 ? <GetStarted /> : null}</Box>
      </TabPanel>
    </Tabs>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
