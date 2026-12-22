/**
 * Bring your own QC runs: the CSV a laboratory can paste, parsed and checked.
 *
 * A laboratory's QC results live in its analyzers and its lab system, and both can
 * export a table. This turns one of those tables into the same QC runs the rest of
 * the app works on, so the statistics run on data the app has never seen.
 *
 * Nothing here guesses. A value that isn't one of the four outcomes, or a date that
 * isn't a date, is a problem with a row number and a fix, not a default.
 *
 * No patient data: the format has no column for one, and the help text says so.
 *
 * Pure: no Forge imports.
 */
import { addDays } from './dates';
import { makeId } from './ids';
import { OUTCOME_LABELS } from './labrun';
import { Catalog, Instrument, Lot, MaterialKind, Outcome, Protocol, Reagent, Run } from './types';

/** The columns, in the order the help text prints them. Order in the file doesn't matter. */
export const IMPORT_COLUMNS = ['date', 'test', 'outcome', 'analyzer', 'procedure', 'lots', 'note'] as const;

export const IMPORT_HEADER = IMPORT_COLUMNS.join(',');

export const REQUIRED_COLUMNS = ['date', 'test', 'outcome', 'lots'] as const;

/** One paste at a time. Large enough for a quarter of one test, small enough to finish. */
export const MAX_IMPORT_ROWS = 300;

/** How far back a run may be dated. Older runs are accepted but fall outside the 90-day window. */
const MAX_AGE_DAYS = 3650;

export interface ImportLot {
  material: string;
  lotNo: string;
}

export interface ImportRow {
  /** Line number in the pasted text, counting the header as line 1. */
  rowNo: number;
  date: string;
  assay: string;
  outcome: Outcome;
  analyzer: string;
  procedure: string;
  lots: ImportLot[];
  note: string;
}

export interface ImportProblem {
  rowNo: number;
  message: string;
}

export interface ImportParse {
  rows: ImportRow[];
  problems: ImportProblem[];
  /** Columns in the file that Lot Detective does not read, named so nothing looks lost. */
  ignoredColumns: string[];
  /** Data lines found, including the ones that had a problem. */
  seen: number;
}

/**
 * Splits delimited text into cells: quoted fields, commas and newlines inside quotes,
 * doubled quotes, CRLF, a leading byte-order mark, and trailing blank lines.
 *
 * Tabs are accepted as the separator too, because pasting a column range out of a
 * spreadsheet gives tabs and nobody should have to know that.
 */
export const parseDelimited = (text: string): string[][] => {
  const body = text.replace(/^﻿/, '');
  const firstLine = body.split(/\r?\n/, 1)[0] ?? '';
  const sep = firstLine.includes('\t') && !firstLine.includes(',') ? '\t' : ',';
  const rows: string[][] = [];
  let cells: string[] = [];
  let cell = '';
  let quoted = false;
  let i = 0;
  const endCell = () => {
    cells.push(cell);
    cell = '';
  };
  const endRow = () => {
    endCell();
    rows.push(cells);
    cells = [];
  };
  while (i < body.length) {
    const ch = body[i] as string;
    if (quoted) {
      if (ch === '"') {
        if (body[i + 1] === '"') {
          cell += '"';
          i += 2;
          continue;
        }
        quoted = false;
        i += 1;
        continue;
      }
      cell += ch;
      i += 1;
      continue;
    }
    if (ch === '"' && cell.trim() === '') {
      cell = '';
      quoted = true;
      i += 1;
      continue;
    }
    if (ch === sep) {
      endCell();
      i += 1;
      continue;
    }
    if (ch === '\r') {
      i += 1;
      continue;
    }
    if (ch === '\n') {
      endRow();
      i += 1;
      continue;
    }
    cell += ch;
    i += 1;
  }
  if (cell !== '' || cells.length > 0) endRow();
  return rows.filter((row) => row.some((value) => value.trim() !== ''));
};

const OUTCOME_BY_WORD: Record<string, Outcome> = {
  passed: 'WORKED',
  pass: 'WORKED',
  'in control': 'WORKED',
  failed: 'FAILED',
  fail: 'FAILED',
  'out of control': 'FAILED',
  warning: 'PARTIAL',
  warn: 'PARTIAL',
  invalid: 'INCONCLUSIVE',
};

const OUTCOME_WORDS = (['WORKED', 'FAILED', 'PARTIAL', 'INCONCLUSIVE'] as const)
  .map((outcome) => OUTCOME_LABELS[outcome])
  .join(', ');

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** True for a real calendar date, so 2026-02-30 is refused rather than rolled forward. */
const isCalendarDate = (value: string): boolean => {
  if (!ISO_DATE.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number) as [number, number, number];
  const date = new Date(Date.UTC(y, m - 1, d));
  return (
    date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d
  );
};

/** `material=lot; material=lot`. Also accepts a colon, because exports use both. */
export const parseLotCell = (
  raw: string,
): { lots: ImportLot[]; bad: string[] } => {
  const lots: ImportLot[] = [];
  const bad: string[] = [];
  for (const part of raw.split(/[;|]/)) {
    const piece = part.trim();
    if (piece === '') continue;
    const at = piece.search(/[=:]/);
    if (at < 0) {
      bad.push(piece);
      continue;
    }
    const material = piece.slice(0, at).trim();
    const lotNo = piece.slice(at + 1).trim();
    if (material === '' || lotNo === '') {
      bad.push(piece);
      continue;
    }
    lots.push({ material, lotNo });
  }
  return { lots, bad };
};

/**
 * Reads the pasted text. Every row that can be read is returned; every row that can't
 * becomes a problem that names the row and what to write instead.
 */
export const parseImport = (text: string, asOf: string): ImportParse => {
  const problems: ImportProblem[] = [];
  const grid = parseDelimited(text);
  if (grid.length === 0) {
    return { rows: [], problems: [{ rowNo: 0, message: 'There is nothing to read. Paste the rows, or press Use the sample.' }], ignoredColumns: [], seen: 0 };
  }
  const header = (grid[0] as string[]).map((value) => value.trim().toLowerCase());
  const known = new Set<string>(IMPORT_COLUMNS);
  const index = new Map<string, number>();
  const ignoredColumns: string[] = [];
  header.forEach((name, at) => {
    if (name === '') return;
    if (known.has(name)) {
      if (!index.has(name)) index.set(name, at);
      return;
    }
    ignoredColumns.push((grid[0] as string[])[at]?.trim() ?? name);
  });
  const missing = REQUIRED_COLUMNS.filter((name) => !index.has(name));
  if (missing.length > 0) {
    problems.push({
      rowNo: 1,
      message: `The header is missing ${missing.length === 1 ? 'the column' : 'the columns'} ${missing.map((name) => `“${name}”`).join(', ')}. Write the header as: ${IMPORT_HEADER}`,
    });
    return { rows: [], problems, ignoredColumns, seen: Math.max(grid.length - 1, 0) };
  }

  const cell = (row: string[], name: string): string => {
    const at = index.get(name);
    return at === undefined ? '' : (row[at] ?? '').trim();
  };

  const oldest = addDays(asOf, -MAX_AGE_DAYS);
  const rows: ImportRow[] = [];
  const seen = grid.length - 1;

  for (let line = 1; line < grid.length; line += 1) {
    const rowNo = line + 1;
    const row = grid[line] as string[];
    if (rows.length >= MAX_IMPORT_ROWS) {
      problems.push({
        rowNo,
        message: `Only the first ${MAX_IMPORT_ROWS} QC runs can be imported at once. Import these, then paste the rest.`,
      });
      break;
    }
    const before = problems.length;
    const date = cell(row, 'date');
    const assay = cell(row, 'test');
    const outcomeRaw = cell(row, 'outcome');
    const lotsRaw = cell(row, 'lots');

    if (date === '') {
      problems.push({ rowNo, message: 'Row has no date. Write it as 2026-12-01.' });
    } else if (!isCalendarDate(date)) {
      problems.push({ rowNo, message: `Date “${date}” isn’t a date. Write it as 2026-12-01.` });
    } else if (date > asOf) {
      problems.push({ rowNo, message: `Date “${date}” is in the future. A QC run is logged after it is performed.` });
    } else if (date < oldest) {
      problems.push({ rowNo, message: `Date “${date}” is too far in the past to be a QC run.` });
    }

    if (assay === '') {
      problems.push({ rowNo, message: 'Row has no test. Every QC run is a run of one test, for example HbA1c.' });
    }

    const outcome = OUTCOME_BY_WORD[outcomeRaw.toLowerCase()];
    if (outcomeRaw === '') {
      problems.push({ rowNo, message: `Row has no outcome. Write one of ${OUTCOME_WORDS}.` });
    } else if (outcome === undefined) {
      problems.push({ rowNo, message: `Outcome “${outcomeRaw}” isn’t one of ${OUTCOME_WORDS}.` });
    }

    const { lots, bad } = parseLotCell(lotsRaw);
    for (const piece of bad) {
      problems.push({
        rowNo,
        message: `“${piece}” isn’t a material and a lot. Write each one as material=lot, and separate them with a semicolon.`,
      });
    }
    if (lots.length === 0 && bad.length === 0) {
      problems.push({
        rowNo,
        message: 'Row lists no materials. Write at least one as material=lot, for example hs-Troponin I reagent=24-117.',
      });
    }

    if (problems.length !== before) continue;
    rows.push({
      rowNo,
      date,
      assay,
      outcome: outcome as Outcome,
      analyzer: cell(row, 'analyzer'),
      procedure: cell(row, 'procedure'),
      lots,
      note: cell(row, 'note'),
    });
  }

  return { rows, problems, ignoredColumns, seen };
};

/** A material's kind, read off its name. Said plainly in the help text, never guessed silently. */
export const materialKind = (name: string): MaterialKind => {
  const lower = name.toLowerCase();
  if (lower.includes('calibrator')) return 'CALIBRATOR';
  if (lower.includes('control')) return 'CONTROL';
  if (lower.includes('reagent')) return 'REAGENT';
  return 'OTHER';
};

/** `Column maintenance v4` → name and version. Without one, the version is 1. */
export const splitProcedure = (raw: string): { name: string; version: string } => {
  const match = /^(.*?)[\s,]+v(?:ersion)?\s*([0-9][0-9.]*)$/i.exec(raw.trim());
  if (match === null) return { name: raw.trim(), version: '1' };
  return { name: (match[1] ?? '').trim(), version: match[2] ?? '1' };
};

export interface ImportPlan {
  /** Materials, lots, analyzers and procedures the rows introduce. */
  catalog: Catalog;
  /** One QC run per row, without a work item key: the key is set as each is created. */
  runs: Array<Run & { title: string; note: string; rowNo: number }>;
}

/** Turns checked rows into the catalog they imply and the QC runs to create. */
export const buildImportPlan = (rows: readonly ImportRow[]): ImportPlan => {
  const reagents = new Map<string, Reagent>();
  const lots = new Map<string, Lot>();
  const instruments = new Map<string, Instrument>();
  const protocols = new Map<string, Protocol>();
  const runs: ImportPlan['runs'] = [];

  for (const row of rows) {
    const lotIds: string[] = [];
    for (const entry of row.lots) {
      const reagentId = makeId('mat', entry.material);
      if (!reagents.has(reagentId)) {
        reagents.set(reagentId, {
          id: reagentId,
          name: entry.material,
          kind: materialKind(entry.material),
          vendor: '',
          catalogNo: '',
        });
      }
      const lotId = makeId('lot', entry.material, entry.lotNo);
      if (!lots.has(lotId)) {
        lots.set(lotId, { id: lotId, reagentId, lotNo: entry.lotNo, status: 'IN_USE' });
      }
      lotIds.push(lotId);
    }

    let instrumentId: string | undefined;
    if (row.analyzer !== '') {
      instrumentId = makeId('inst', row.analyzer);
      if (!instruments.has(instrumentId)) {
        instruments.set(instrumentId, { id: instrumentId, name: row.analyzer });
      }
    }

    let protocolId: string | undefined;
    if (row.procedure !== '') {
      const { name, version } = splitProcedure(row.procedure);
      protocolId = makeId('proc', name, version);
      if (!protocols.has(protocolId)) {
        protocols.set(protocolId, { id: protocolId, name, version, assay: row.assay });
      }
    }

    runs.push({
      key: '',
      assay: row.assay,
      date: row.date,
      lotIds,
      instrumentId,
      protocolId,
      outcome: row.outcome,
      title: `QC run: ${row.assay}`,
      note: row.note,
      rowNo: row.rowNo,
    });
  }

  return {
    catalog: {
      reagents: [...reagents.values()],
      lots: [...lots.values()],
      instruments: [...instruments.values()],
      protocols: [...protocols.values()],
    },
    runs,
  };
};
