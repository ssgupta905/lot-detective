/**
 * The run panel on a work item: the QC run it records, the lots it used, and any
 * warning about them.
 *
 * The panel appears on every work item on the site, so where nobody logs QC it must
 * look quiet, not like an alarm.
 *
 * Text inputs are uncontrolled: UI Kit drops keystrokes on a controlled Textfield, so
 * each one takes a defaultValue and mirrors into a ref-like draft on change.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import ForgeReconciler, {
  Box,
  Button,
  ButtonGroup,
  Inline,
  Label,
  Lozenge,
  SectionMessage,
  Select,
  Spinner,
  Stack,
  Text,
  TextArea,
  Textfield,
  xcss,
} from '@forge/react';
import { invoke, rovo } from '@forge/bridge';
import {
  NOTE_HELP,
  OUTCOME_APPEARANCE,
  OUTCOME_HELP,
  OUTCOME_LABELS,
  OUTCOMES,
} from '../core/labrun';
import { warningsForLots } from '../core/warnings';
import { readableDate } from '../core/dates';
import { AGENT_KEY, AGENT_NAME, askAboutRunPrompt } from '../core/ask';
import type { Lot, Outcome } from '../core/types';
import type { LotView, PanelView, RunDraft, SaveRunResult } from '../view';

const call = async <T,>(name: string, payload?: Record<string, unknown>): Promise<T> =>
  (await invoke(name, payload)) as T;

const fieldStyle = xcss({ maxWidth: '280px' });

const OUTCOME_OPTIONS = OUTCOMES.map((outcome) => ({
  // OUTCOME_HELP is already a lower-case fragment. Re-casing it here turned
  // "not a QC result" into "not a qc result".
  label: `${OUTCOME_LABELS[outcome]} — ${OUTCOME_HELP[outcome]}`,
  value: outcome,
}));

const lotOptionLabel = (lot: LotView): string =>
  `${lot.material} — lot ${lot.lotNo}`;

const Warnings = ({ view }: { view: PanelView }) => {
  if (view.warnings.length === 0) return null;
  const danger = view.warnings.some((warning) => warning.level === 'danger');
  const warning = view.warnings.some((warning) => warning.level === 'warning');
  return (
    <SectionMessage
      appearance={danger ? 'error' : warning ? 'warning' : 'information'}
      title={
        danger || warning
          ? 'Check these lots before this QC run'
          : 'Worth knowing about this QC run'
      }
    >
      <Stack space="space.100">
        {view.warnings.map((item, index) => (
          <Stack space="space.025" key={index}>
            <Text>{item.message}</Text>
            {item.factor.type === 'lot' &&
              (view.alternatives[item.factor.id] ?? []).length > 0 && (
                <Stack space="space.025">
                  <Text size="small">Other lots of this material:</Text>
                  {(view.alternatives[item.factor.id] ?? []).map((alternative) => (
                    // The reason is a finished sentence from src/core. Never re-case
                    // it: lower-casing turned "QC runs" into "qc runs".
                    <Text size="small" key={alternative.lotId}>
                      {`Lot ${alternative.lotNo} — ${alternative.reason}`}
                    </Text>
                  ))}
                </Stack>
              )}
          </Stack>
        ))}
        <Text size="small">
          Lot Detective examines materials, analyzers and procedure versions. It never
          treats a person as the cause, and the laboratory’s own procedures decide what
          happens next.
        </Text>
      </Stack>
    </SectionMessage>
  );
};

/**
 * Whether Rovo is on for this site. Undefined until the answer arrives, so the button
 * stays hidden rather than appearing and vanishing.
 */
const useRovoEnabled = (): boolean | undefined => {
  const [enabled, setEnabled] = useState<boolean | undefined>(undefined);
  useEffect(() => {
    let current = true;
    void (async () => {
      try {
        const answer = await rovo.isEnabled();
        if (current) setEnabled(answer);
      } catch {
        if (current) setEnabled(false);
      }
    })();
    return () => {
      current = false;
    };
  }, []);
  return enabled;
};

const Summary = ({
  view,
  onEdit,
  onRemove,
  isRemoving,
}: {
  view: PanelView;
  onEdit: () => void;
  onRemove: () => void;
  isRemoving: boolean;
}) => {
  const rovoEnabled = useRovoEnabled();
  const lotsUsed = view.draft.lotIds
    .map((lotId) => view.lots.find((lot) => lot.id === lotId))
    .filter((lot): lot is LotView => lot !== undefined);
  const analyzer = view.analyzers.find(
    (option) => option.id === view.draft.instrumentId,
  );
  const procedure = view.procedures.find(
    (option) => option.id === view.draft.protocolId,
  );

  return (
    <Stack space="space.150">
      <Warnings view={view} />
      <Inline space="space.100" alignBlock="center" shouldWrap>
        <Text weight="bold">{view.draft.assay}</Text>
        <Lozenge appearance={OUTCOME_APPEARANCE[view.draft.outcome]}>
          {OUTCOME_LABELS[view.draft.outcome]}
        </Lozenge>
        {view.simulated && <Lozenge appearance="moved">Simulated</Lozenge>}
        {!view.simulated && view.demo && <Lozenge appearance="default">Demo data</Lozenge>}
      </Inline>

      <Stack space="space.050">
        {lotsUsed.map((lot) => (
          <Inline space="space.075" alignBlock="center" key={lot.id} shouldWrap>
            <Text>{lotOptionLabel(lot)}</Text>
            <Lozenge appearance={lot.statusLozenge.appearance} isBold={lot.statusLozenge.bold}>
              {lot.statusLozenge.label}
            </Lozenge>
          </Inline>
        ))}
      </Stack>

      <Text size="small">
        {[analyzer?.label, procedure?.label, readableDate(view.draft.date)]
          .filter((part) => part !== undefined && part !== '')
          .join(' · ')}
      </Text>

      {view.draft.notes !== '' && <Text size="small">{view.draft.notes}</Text>}

      <ButtonGroup label="This QC run">
        {/* Offered only where there is something to ask about: a run that failed, or
            one accepted with a warning. */}
        {rovoEnabled === true &&
          (view.draft.outcome === 'FAILED' || view.draft.outcome === 'PARTIAL') && (
            <Button
              onClick={() =>
                // Not awaited: the promise does not settle while the chat is open.
                void rovo
                  .open({
                    type: 'forge',
                    agentKey: AGENT_KEY,
                    agentName: AGENT_NAME,
                    prompt: askAboutRunPrompt({
                      issueKey: view.issueKey,
                      assay: view.draft.assay,
                      outcome: view.draft.outcome,
                      lotLabels: lotsUsed.map(
                        (lot) => `${lot.material} lot ${lot.lotNo}`,
                      ),
                    }),
                  })
                  .catch((error: unknown) => {
                    console.error('Could not open Rovo chat', error);
                  })
              }
            >
              Ask Lab Detective about this run
            </Button>
          )}
        <Button onClick={onEdit}>Edit this QC run</Button>
        <Button
          appearance="subtle"
          isDisabled={isRemoving}
          onClick={onRemove}
        >
          {isRemoving ? 'Removing' : 'Remove this QC run'}
        </Button>
      </ButtonGroup>
      <Text size="small">
        Removing forgets the QC run and takes it out of the statistics. The work item
        itself stays exactly as it is.
      </Text>
    </Stack>
  );
};

const Editor = ({
  view,
  problems,
  isSaving,
  onSave,
  onCancel,
}: {
  view: PanelView;
  problems: string[];
  isSaving: boolean;
  onSave: (draft: RunDraft) => void;
  onCancel: (() => void) | null;
}) => {
  // Uncontrolled inputs write through to this draft; Selects are controlled, which
  // UI Kit handles correctly.
  const draft = useRef<RunDraft>({ ...view.draft });
  const [lotIds, setLotIds] = useState<string[]>(view.draft.lotIds);
  const [outcome, setOutcome] = useState<Outcome>(view.draft.outcome);
  const [analyzerId, setAnalyzerId] = useState<string | null>(view.draft.instrumentId);
  const [procedureId, setProcedureId] = useState<string | null>(view.draft.protocolId);

  const lotOptions = view.lots.map((lot) => ({
    label: lotOptionLabel(lot),
    value: lot.id,
  }));
  const analyzerOptions = view.analyzers.map((option) => ({
    label: option.label,
    value: option.id,
  }));
  const procedureOptions = view.procedures.map((option) => ({
    label: option.label,
    value: option.id,
  }));

  // The lot warnings are the point of the panel, so they must appear as soon as a lot
  // is picked, not after a save. warningsForLots is pure core, so the frontend runs the
  // very same rules the backend does rather than a lookalike.
  const pickedLots: Lot[] = view.lots.map((lot) => ({
    id: lot.id,
    reagentId: lot.materialId,
    lotNo: lot.lotNo,
    ...(lot.received !== null ? { received: lot.received } : {}),
    ...(lot.expiry !== null ? { expiry: lot.expiry } : {}),
    status: lot.status,
  }));
  const liveWarnings = warningsForLots(lotIds, pickedLots, view.asOf);
  const alternativesFor = (lotId: string) =>
    view.lots
      .filter((candidate) => {
        const target = view.lots.find((l) => l.id === lotId);
        return (
          target !== undefined &&
          candidate.materialId === target.materialId &&
          candidate.id !== lotId &&
          warningsForLots([candidate.id], pickedLots, view.asOf).length === 0
        );
      })
      .slice(0, 3);

  const submit = () => {
    onSave({
      ...draft.current,
      lotIds,
      outcome,
      instrumentId: analyzerId,
      protocolId: procedureId,
    });
  };

  return (
    <Stack space="space.150">
      {liveWarnings.length > 0 ? (
        <SectionMessage
          appearance={
            liveWarnings.some((warning) => warning.level === 'danger')
              ? 'error'
              : liveWarnings.some((warning) => warning.level === 'warning')
                ? 'warning'
                : 'information'
          }
          title="Check these lots before this QC run"
        >
          <Stack space="space.100">
            {liveWarnings.map((warning, index) => (
              <Stack space="space.025" key={index}>
                <Text>{warning.message}</Text>
                {alternativesFor(warning.lotId).length > 0 && (
                  <Text size="small">
                    {`Other lots of this material: ${alternativesFor(warning.lotId)
                      .map((alternative) => `lot ${alternative.lotNo}`)
                      .join(', ')}`}
                  </Text>
                )}
              </Stack>
            ))}
            <Text size="small">
              Lot Detective examines materials, analyzers and procedure versions. It
              never treats a person as the cause, and the laboratory’s own procedures
              decide what happens next.
            </Text>
          </Stack>
        </SectionMessage>
      ) : (
        <Warnings view={view} />
      )}

      {problems.length > 0 && (
        <SectionMessage appearance="warning" title="Before this QC run can be logged">
          <Stack space="space.050">
            {problems.map((problem) => (
              <Text key={problem}>{problem}</Text>
            ))}
          </Stack>
        </SectionMessage>
      )}

      <Box xcss={fieldStyle}>
        <Stack space="space.025">
          <Label labelFor="assay">Test</Label>
          <Textfield
            id="assay"
            defaultValue={view.draft.assay}
            placeholder="hs-Troponin I"
            onChange={(event) => {
              draft.current.assay = (event.target as { value: string }).value;
            }}
          />
          {view.tests.length > 0 && (
            <Text size="small">{`Already logged here: ${view.tests.join(', ')}`}</Text>
          )}
        </Stack>
      </Box>

      <Stack space="space.025">
        <Label labelFor="lots">Lots used</Label>
        <Select
          inputId="lots"
          isMulti
          options={lotOptions}
          value={lotOptions.filter((option) => lotIds.includes(option.value))}
          placeholder="Pick the lots from the register"
          onChange={(options) => {
            const chosen = (options ?? []) as { value: string }[];
            setLotIds(chosen.map((option) => option.value));
          }}
        />
      </Stack>

      <Box xcss={fieldStyle}>
        <Stack space="space.025">
          <Label labelFor="analyzer">Analyzer</Label>
          <Select
            inputId="analyzer"
            options={analyzerOptions}
            value={analyzerOptions.find((option) => option.value === analyzerId) ?? null}
            placeholder="Choose an analyzer"
            isClearable
            onChange={(option) => {
              const next = option as { value: string } | null;
              setAnalyzerId(next === null ? null : next.value);
            }}
          />
        </Stack>
      </Box>

      <Box xcss={fieldStyle}>
        <Stack space="space.025">
          <Label labelFor="procedure">Procedure</Label>
          <Select
            inputId="procedure"
            options={procedureOptions}
            value={procedureOptions.find((option) => option.value === procedureId) ?? null}
            placeholder="Choose a procedure"
            isClearable
            onChange={(option) => {
              const next = option as { value: string } | null;
              setProcedureId(next === null ? null : next.value);
            }}
          />
        </Stack>
      </Box>

      <Box xcss={fieldStyle}>
        <Stack space="space.025">
          <Label labelFor="date">Run date</Label>
          <Textfield
            id="date"
            defaultValue={view.draft.date}
            placeholder="2026-12-21"
            onChange={(event) => {
              draft.current.date = (event.target as { value: string }).value;
            }}
          />
        </Stack>
      </Box>

      <Box xcss={fieldStyle}>
        <Stack space="space.025">
          <Label labelFor="outcome">Outcome</Label>
          <Select
            inputId="outcome"
            options={OUTCOME_OPTIONS}
            value={OUTCOME_OPTIONS.find((option) => option.value === outcome)}
            onChange={(option) => {
              const next = option as { value: Outcome } | null;
              if (next !== null) setOutcome(next.value);
            }}
          />
        </Stack>
      </Box>

      <Stack space="space.025">
        <Label labelFor="notes">Note</Label>
        <TextArea
          id="notes"
          defaultValue={view.draft.notes}
          placeholder="What was done about it, for example repeated and passed."
          onChange={(event) => {
            draft.current.notes = (event.target as { value: string }).value;
          }}
        />
        <Text size="small">{NOTE_HELP}</Text>
      </Stack>

      <ButtonGroup label="Save this QC run">
        <Button appearance="primary" isDisabled={isSaving} onClick={submit}>
          {isSaving ? 'Saving' : 'Save QC run'}
        </Button>
        {onCancel !== null && (
          <Button appearance="subtle" isDisabled={isSaving} onClick={onCancel}>
            Cancel
          </Button>
        )}
      </ButtonGroup>
    </Stack>
  );
};

const App = () => {
  const [view, setView] = useState<PanelView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [problems, setProblems] = useState<string[]>([]);
  const [isSaving, setIsSaving] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [isRemoving, setIsRemoving] = useState(false);

  const load = useCallback(async () => {
    try {
      const next = await call<PanelView>('getPanel');
      setView(next);
      setError(null);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const save = async (draft: RunDraft) => {
    setIsSaving(true);
    setProblems([]);
    try {
      const result = await call<SaveRunResult>('saveRun', { draft });
      if (result.problems.length > 0) {
        setProblems(result.problems);
        return;
      }
      if (result.view !== null) {
        setView(result.view);
        setIsEditing(false);
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setIsSaving(false);
    }
  };

  const remove = async () => {
    setIsRemoving(true);
    try {
      const result = await call<SaveRunResult>('removeRun');
      if (result.view !== null) {
        setView(result.view);
        setIsEditing(false);
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setIsRemoving(false);
    }
  };

  if (error !== null) {
    return (
      <SectionMessage appearance="error" title="Lot Detective could not load this QC run">
        <Stack space="space.100">
          <Text>{error}</Text>
          <Text size="small">
            If the app was just installed, open Apps, then Lot Detective, then Get
            started, and choose Apply the schema now.
          </Text>
          <Inline>
            <Button onClick={() => void load()}>Try again</Button>
          </Inline>
        </Stack>
      </SectionMessage>
    );
  }

  if (view === null) return <Spinner label="Loading this QC run" />;

  if (!view.logged && !isEditing) {
    // Quiet by default: this panel is on every work item on the site.
    return (
      <Stack space="space.100">
        <Text size="small">No QC run logged.</Text>
        {view.registerEmpty ? (
          <Text size="small">
            The lot register is empty. Open Apps, then Lot Detective, then Get started.
          </Text>
        ) : (
          <Inline>
            <Button onClick={() => setIsEditing(true)}>Log a QC run</Button>
          </Inline>
        )}
      </Stack>
    );
  }

  if (isEditing) {
    return (
      <Editor
        view={view}
        problems={problems}
        isSaving={isSaving}
        onSave={(draft) => void save(draft)}
        onCancel={
          view.logged
            ? () => {
                setProblems([]);
                setIsEditing(false);
              }
            : null
        }
      />
    );
  }

  return (
    <Summary
      view={view}
      onEdit={() => setIsEditing(true)}
      onRemove={() => void remove()}
      isRemoving={isRemoving}
    />
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
