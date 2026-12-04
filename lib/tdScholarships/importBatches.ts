/**
 * Client side of the master-sheet import: split the parsed rows into batches, send
 * them one at a time to POST /api/admin/td-import, and add up what comes back.
 *
 * Why batches: the whole sheet used to go in one JSON body. Vercel refuses any
 * function request body over 4.5 MB with a plain-text "413 Request Entity Too
 * Large" before our route runs, so a large sheet could never be imported, and that
 * limit cannot be raised. Each batch here stays far below it (MAX_BATCH_BYTES).
 *
 * Every batch is independent: the route upserts its rows by Scholarship ID and
 * computes each row's status_effective / is_displayed from that row alone, so a
 * batch can be retried, or sent twice, with the same result.
 */

import type { TdImportRow } from './types';

/** Rows per request. */
export const MAX_BATCH_ROWS = 300;
/** Serialized size per request: well under Vercel's 4.5 MB body limit. */
export const MAX_BATCH_BYTES = 1_500_000;

export interface RowError {
  rowNum: number | null;
  scholarship_id: string | null;
  reason: string;
}

export interface BatchResult {
  inserted: number;
  updated: number;
  skipped: number;
  protected: number;
  errors: RowError[];
}

export interface ImportBatch {
  /** 1-based, for "Batch 3/12". */
  index: number;
  rows: TdImportRow[];
}

export interface FailedBatch {
  index: number;
  rows: TdImportRow[];
  status: number | null;
  message: string;
}

export interface ImportTotals extends BatchResult {
  totalBatches: number;
  failedBatches: FailedBatch[];
}

const utf8Length = (s: string) => new TextEncoder().encode(s).length;

/** Splits rows into batches of at most `maxRows` rows and about `maxBytes` of JSON. */
export function makeBatches(
  rows: TdImportRow[],
  maxRows = MAX_BATCH_ROWS,
  maxBytes = MAX_BATCH_BYTES,
): ImportBatch[] {
  const batches: ImportBatch[] = [];
  let current: TdImportRow[] = [];
  let bytes = 0;
  for (const row of rows) {
    const size = utf8Length(JSON.stringify(row)) + 1;
    if (current.length > 0 && (current.length >= maxRows || bytes + size > maxBytes)) {
      batches.push({ index: batches.length + 1, rows: current });
      current = [];
      bytes = 0;
    }
    current.push(row);
    bytes += size;
  }
  if (current.length > 0) batches.push({ index: batches.length + 1, rows: current });
  return batches;
}

export type ApiOutcome =
  | { ok: true; status: number; body: Record<string, unknown> }
  | { ok: false; status: number; message: string; body: Record<string, unknown> | null };

/**
 * Reads any response from the import route without assuming it is JSON.
 * A 413 from Vercel, or an HTML error page from a proxy, used to reach res.json()
 * and surface as "Unexpected token 'R'…".
 */
export async function readApiResponse(res: Response): Promise<ApiOutcome> {
  const type = res.headers.get('content-type') ?? '';
  let body: Record<string, unknown> | null = null;
  let text = '';
  if (type.includes('application/json')) {
    try { body = await res.json() as Record<string, unknown>; } catch { /* fall through */ }
  } else {
    try { text = (await res.text()).trim(); } catch { /* ignore */ }
  }
  if (res.ok && body) return { ok: true, status: res.status, body };

  let message: string;
  if (res.status === 413) {
    message = 'Batch too large (413). Try again; if it repeats, the batch size needs lowering.';
  } else if (body && typeof body.error === 'string') {
    message = body.error + (typeof body.details === 'string' && body.details ? `: ${body.details}` : '');
  } else if (res.ok) {
    message = `Unexpected response from the server (${res.status}${type ? `, ${type}` : ''})`;
  } else {
    message = `${res.status} ${res.statusText || 'error'}${text ? `: ${text.slice(0, 200)}` : ''}`;
  }
  return { ok: false, status: res.status, message, body };
}

function toRowErrors(v: unknown): RowError[] {
  if (!Array.isArray(v)) return [];
  return v.map((e) => {
    if (e && typeof e === 'object') {
      const o = e as Record<string, unknown>;
      return {
        rowNum: typeof o.rowNum === 'number' ? o.rowNum : null,
        scholarship_id: typeof o.scholarship_id === 'string' ? o.scholarship_id : null,
        reason: String(o.reason ?? o.message ?? 'Unknown error'),
      };
    }
    return { rowNum: null, scholarship_id: null, reason: String(e) };
  });
}

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

/** Statuses after which the remaining batches would fail the same way. */
const FATAL_STATUSES = new Set([400, 401, 403]);

export type PostBatch = (body: { rows: TdImportRow[]; columns: string[]; batch: { index: number; total: number } }) => Promise<Response>;

/**
 * Sends batches in order and totals the results. A failed batch is recorded (to be
 * retried) and the rest still run, unless the failure means every later batch would
 * fail too (bad columns, signed out): then the remaining ones are recorded as not sent.
 */
export async function runImportBatches(
  batches: ImportBatch[],
  columns: string[],
  post: PostBatch,
  onProgress?: (done: number, total: number, index: number) => void,
  totalBatches = batches.length,
): Promise<ImportTotals> {
  const totals: ImportTotals = { inserted: 0, updated: 0, skipped: 0, protected: 0, errors: [], totalBatches, failedBatches: [] };
  let fatal: { status: number | null; message: string } | null = null;

  for (let i = 0; i < batches.length; i++) {
    const b = batches[i];
    onProgress?.(i, batches.length, b.index);
    if (fatal) {
      totals.failedBatches.push({ index: b.index, rows: b.rows, status: fatal.status, message: `Not sent: ${fatal.message}` });
      continue;
    }
    let outcome: ApiOutcome | null = null;
    let networkError = '';
    try {
      outcome = await readApiResponse(await post({ rows: b.rows, columns, batch: { index: b.index, total: totalBatches } }));
    } catch (e) {
      networkError = e instanceof Error ? e.message : String(e);
    }
    if (outcome?.ok) {
      totals.inserted += num(outcome.body.inserted);
      totals.updated += num(outcome.body.updated);
      totals.skipped += num(outcome.body.skipped);
      totals.protected += num(outcome.body.protected);
      totals.errors.push(...toRowErrors(outcome.body.errors));
      continue;
    }
    const status = outcome ? outcome.status : null;
    const message = outcome && !outcome.ok ? outcome.message : `Network error: ${networkError || 'request failed'}`;
    totals.failedBatches.push({ index: b.index, rows: b.rows, status, message });
    // A batch the server partly processed before failing can still report row errors.
    if (outcome && !outcome.ok && outcome.body) totals.errors.push(...toRowErrors(outcome.body.errors));
    if (status !== null && FATAL_STATUSES.has(status)) fatal = { status, message };
  }
  onProgress?.(batches.length, batches.length, batches[batches.length - 1]?.index ?? 0);
  return totals;
}

/** Folds a retry's totals into the earlier run's, replacing the batches it retried. */
export function mergeRetry(previous: ImportTotals, retry: ImportTotals): ImportTotals {
  return {
    inserted: previous.inserted + retry.inserted,
    updated: previous.updated + retry.updated,
    skipped: previous.skipped + retry.skipped,
    protected: previous.protected + retry.protected,
    errors: [...previous.errors, ...retry.errors],
    totalBatches: previous.totalBatches,
    failedBatches: retry.failedBatches,
  };
}

export type ImportOutcomeKind = 'complete' | 'partial' | 'failed';

/** ✅ only when every batch went through and no row failed. */
export function importOutcome(t: ImportTotals): ImportOutcomeKind {
  const written = t.inserted + t.updated;
  if (t.failedBatches.length === 0 && t.errors.length === 0) return 'complete';
  if (written === 0) return 'failed';
  return 'partial';
}
