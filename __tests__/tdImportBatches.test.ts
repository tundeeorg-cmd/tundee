/**
 * The batched master-sheet import: client batching and response handling
 * (lib/tdScholarships/importBatches.ts), the column check shared by the preview and
 * the route, and the route itself against a mocked database.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  makeBatches, readApiResponse, runImportBatches, mergeRetry, importOutcome,
  MAX_BATCH_BYTES, type PostBatch,
} from '../lib/tdScholarships/importBatches';
import { checkImportColumns, EXPECTED_COLUMNS } from '../lib/tdScholarships/importEngine';
import type { TdImportRow } from '../lib/tdScholarships/types';

const ALL_HEADERS = EXPECTED_COLUMNS.map(([, label]) => label);

function row(i: number, extra: Partial<TdImportRow> = {}): TdImportRow {
  return {
    rowNum: i + 2, scholarship_id: `TD-${String(i).padStart(4, '0')}`,
    scholarship_name_en: `Scholarship ${i}`, scholarship_name_th: null, funder_en: 'Funder', funder_th: null,
    source_language: null, scholarship_name: `Scholarship ${i}`, funder: 'Funder', funder_type: null, level: null,
    field_of_study: null, award_value_tier: null, award_amount_thb_numeric: null, award_type: null, award_amount_thb: null,
    renewable: null, bond_obligation: null, region_eligibility: null, targets_low_income: false, welfare_card_priority: null,
    income_cap_thb: null, num_recipients: null, min_gpa: null, english_requirement: null, open_date: null,
    deadline_raw: '15-Jan-2027', deadline_date: '2027-01-15', deadline_is_rolling: false, deadline_note: null,
    date_confidence: null, status: 'Open', status_effective: 'Open', application_url: 'https://example.org/a',
    source_url: null, application_link: 'https://example.org/a', source: null, verification_status: null,
    last_verified: null, notes: null, action: 'insert', skipReason: '', isDuplicate: false, ...extra,
  };
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

// ── columns ──────────────────────────────────────────────────────────────────

describe('checkImportColumns', () => {
  it('accepts the 30 expected headers, in any case and spacing', () => {
    expect(EXPECTED_COLUMNS).toHaveLength(30);
    expect(checkImportColumns(ALL_HEADERS.map(h => ` ${h.toUpperCase()} `))).toEqual({ missing: [], unknown: [] });
  });

  it('reports a missing column by its sheet label', () => {
    expect(checkImportColumns(ALL_HEADERS.filter(h => h !== 'Notes' && h !== 'Min GPA')).missing)
      .toEqual(['Min GPA', 'Notes']);
  });

  it('lets the legacy single-language columns stand in for the EN/TH pair', () => {
    const headers = ALL_HEADERS.filter(h => !/^(Scholarship Name|Funder) \(/.test(h)).concat('Scholarship Name', 'Funder');
    expect(checkImportColumns(headers).missing).toEqual([]);
  });

  it('lists unknown headers without blocking', () => {
    expect(checkImportColumns([...ALL_HEADERS, 'Helper col', '__EMPTY_3'])).toEqual({ missing: [], unknown: ['Helper col'] });
  });
});

// ── batching ─────────────────────────────────────────────────────────────────

describe('makeBatches', () => {
  it('splits by row count and numbers batches from 1', () => {
    const b = makeBatches(Array.from({ length: 650 }, (_, i) => row(i)), 300);
    expect(b.map(x => [x.index, x.rows.length])).toEqual([[1, 300], [2, 300], [3, 50]]);
  });

  it('splits by size, so long rows never build a body near the 4.5 MB limit', () => {
    const rows = Array.from({ length: 400 }, (_, i) => row(i, { notes: 'ข'.repeat(5000) })); // ~15 kB each
    const batches = makeBatches(rows);
    for (const b of batches) {
      const bytes = new TextEncoder().encode(JSON.stringify({ rows: b.rows, columns: ALL_HEADERS })).length;
      expect(bytes).toBeLessThan(MAX_BATCH_BYTES + 10_000);
      expect(bytes).toBeLessThan(4_500_000);
    }
    expect(batches.flatMap(b => b.rows)).toHaveLength(400);
  });
});

// ── responses ────────────────────────────────────────────────────────────────

describe('readApiResponse', () => {
  it('turns Vercel\'s plain-text 413 into a message instead of a JSON SyntaxError', async () => {
    const r = await readApiResponse(new Response('Request Entity Too Large', { status: 413, headers: { 'content-type': 'text/plain' } }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message).toMatch(/too large \(413\)/i);
  });

  it('shows the server text for other non-JSON errors', async () => {
    const r = await readApiResponse(new Response('<html>Bad gateway</html>', { status: 502, headers: { 'content-type': 'text/html' } }));
    if (!r.ok) expect(r.message).toContain('502');
  });

  it('reads { error, details } from the route', async () => {
    const r = await readApiResponse(json({ error: 'Missing columns', details: 'The sheet has no Notes column.' }, 400));
    if (!r.ok) expect(r.message).toBe('Missing columns: The sheet has no Notes column.');
  });
});

// ── running batches ──────────────────────────────────────────────────────────

describe('runImportBatches', () => {
  const batches = makeBatches(Array.from({ length: 9 }, (_, i) => row(i)), 3);

  it('totals the batches and reports progress', async () => {
    const seen: string[] = [];
    const post: PostBatch = async ({ rows, batch }) => {
      expect(batch.total).toBe(3);
      return json({ inserted: rows.length, updated: 0, skipped: 0, protected: 0, errors: [] });
    };
    const t = await runImportBatches(batches, ALL_HEADERS, post, (d, n, i) => seen.push(`${d}/${n}@${i}`));
    expect(t).toMatchObject({ inserted: 9, failedBatches: [] });
    expect(importOutcome(t)).toBe('complete');
    expect(seen).toEqual(['0/3@1', '1/3@2', '2/3@3', '3/3@3']);
  });

  it('keeps going past a failed batch, then a retry clears it', async () => {
    let call = 0;
    const post: PostBatch = async ({ rows }) => (++call === 2
      ? new Response('Request Entity Too Large', { status: 413, headers: { 'content-type': 'text/plain' } })
      : json({ inserted: rows.length, updated: 0, skipped: 0, protected: 0, errors: [] }));
    const first = await runImportBatches(batches, ALL_HEADERS, post);
    expect(first.inserted).toBe(6);
    expect(first.failedBatches.map(f => [f.index, f.status])).toEqual([[2, 413]]);
    expect(importOutcome(first)).toBe('partial');

    const retry = await runImportBatches(first.failedBatches, ALL_HEADERS, post, undefined, first.totalBatches);
    const merged = mergeRetry(first, retry);
    expect(merged).toMatchObject({ inserted: 9, failedBatches: [], totalBatches: 3 });
    expect(importOutcome(merged)).toBe('complete');
  });

  it('does not show ✅ when a row failed, and keeps the Scholarship ID', async () => {
    const post: PostBatch = async ({ rows }) => json({
      inserted: rows.length - 1, updated: 0, skipped: 0, protected: 0,
      errors: [{ rowNum: rows[0].rowNum, scholarship_id: rows[0].scholarship_id, reason: 'invalid input syntax for type integer' }],
    });
    const t = await runImportBatches(batches.slice(0, 1), ALL_HEADERS, post);
    expect(importOutcome(t)).toBe('partial');
    expect(t.errors[0]).toEqual({ rowNum: 2, scholarship_id: 'TD-0000', reason: 'invalid input syntax for type integer' });
  });

  it('stops sending after a 400/401: the rest would fail the same way', async () => {
    const post = vi.fn<PostBatch>(async () => json({ error: 'Unauthorized' }, 401));
    const t = await runImportBatches(batches, ALL_HEADERS, post);
    expect(post).toHaveBeenCalledTimes(1);
    expect(t.failedBatches).toHaveLength(3);
    expect(importOutcome(t)).toBe('failed');
  });

  it('records a network error as a failed batch', async () => {
    const t = await runImportBatches(batches.slice(0, 1), ALL_HEADERS, async () => { throw new TypeError('Failed to fetch'); });
    expect(t.failedBatches[0].message).toMatch(/Network error: Failed to fetch/);
  });
});

// ── the route ────────────────────────────────────────────────────────────────

const db = vi.hoisted(() => ({
  existing: [] as { scholarship_id: string }[],
  rejectIds: new Set<string>(),
  upsertCalls: [] as unknown[][],
  lookupError: null as null | { message: string },
}));

vi.mock('next/cache', () => ({ revalidateTag: vi.fn(), revalidatePath: vi.fn(), unstable_cache: (f: unknown) => f }));
vi.mock('@/lib/supabase/server', () => ({
  createServerSupabaseClient: async () => ({
    auth: { getSession: async () => ({ data: { session: { user: { email: 'admin@example.test' } } } }) },
  }),
}));
vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    from: () => ({
      select: () => ({
        in: async (_col: string, ids: string[]) => db.lookupError
          ? { data: null, error: db.lookupError }
          : { data: db.existing.filter(r => ids.includes(r.scholarship_id)), error: null },
      }),
      upsert: async (payloads: { scholarship_id: string }[]) => {
        db.upsertCalls.push(payloads);
        const bad = payloads.find(p => db.rejectIds.has(p.scholarship_id));
        return bad ? { error: { message: `invalid value in ${bad.scholarship_id}` } } : { error: null };
      },
    }),
  }),
}));

describe('POST /api/admin/td-import', () => {
  beforeEach(() => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://db.test';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-key';
    process.env.NEXT_PUBLIC_ADMIN_EMAIL = 'admin@example.test';
    db.existing = []; db.rejectIds = new Set(); db.upsertCalls = []; db.lookupError = null;
  });

  async function call(body: unknown, raw?: string) {
    const { POST } = await import('../app/api/admin/td-import/route');
    const req = new Request('http://localhost/api/admin/td-import', { method: 'POST', body: raw ?? JSON.stringify(body) });
    const res = await POST(req as never);
    expect(res.headers.get('content-type')).toContain('application/json');
    return { status: res.status, body: await res.json() };
  }

  it('upserts a batch and counts inserts vs updates', async () => {
    db.existing = [{ scholarship_id: 'TD-0001' }];
    const r = await call({ rows: [row(0), row(1)], columns: ALL_HEADERS });
    expect(r).toMatchObject({ status: 200, body: { inserted: 1, updated: 1, errors: [] } });
    expect(db.upsertCalls).toHaveLength(1);
  });

  it('refuses a sheet with missing columns before writing anything', async () => {
    const r = await call({ rows: [row(0)], columns: ALL_HEADERS.filter(h => h !== 'Deadline') });
    expect(r.status).toBe(400);
    expect(r.body).toMatchObject({ error: 'Missing columns', missingColumns: ['Deadline'] });
    expect(db.upsertCalls).toHaveLength(0);
  });

  it('requires the column list', async () => {
    expect((await call({ rows: [row(0)] })).body.error).toBe('Missing column list');
  });

  it('answers bad JSON with a JSON 400', async () => {
    const r = await call(null, '{"rows": [');
    expect(r.status).toBe(400);
    expect(r.body.error).toBe('Invalid JSON');
  });

  it('answers an oversized batch with a JSON 413', async () => {
    const r = await call({ rows: Array.from({ length: 1001 }, (_, i) => row(i)), columns: ALL_HEADERS });
    expect(r.status).toBe(413);
    expect(r.body.error).toMatch(/Too many rows/);
  });

  it('isolates a bad row: the rest of the batch is written and the error names the row', async () => {
    db.rejectIds = new Set(['TD-0001']);
    const r = await call({ rows: [row(0), row(1), row(2)], columns: ALL_HEADERS });
    expect(r.status).toBe(200);
    expect(r.body.inserted).toBe(2);
    expect(r.body.errors).toEqual([{ rowNum: 3, scholarship_id: 'TD-0001', reason: 'invalid value in TD-0001' }]);
  });

  it('reports a batch the database rejects entirely as a 502, not as success', async () => {
    db.rejectIds = new Set(['TD-0000', 'TD-0001', 'TD-0002', 'TD-0003']);
    const r = await call({ rows: [row(0), row(1), row(2), row(3)], columns: ALL_HEADERS });
    expect(r.status).toBe(502);
    expect(r.body.error).toMatch(/nothing in it was written/);
  });

  it('aborts the batch when the existing-row lookup fails (verified-row protection depends on it)', async () => {
    db.lookupError = { message: 'fetch failed' };
    const r = await call({ rows: [row(0)], columns: ALL_HEADERS });
    expect(r).toMatchObject({ status: 502, body: { details: 'fetch failed' } });
    expect(db.upsertCalls).toHaveLength(0);
  });

  it('reports a row with no Scholarship ID instead of throwing', async () => {
    const r = await call({ rows: [row(0, { scholarship_id: '  ' }), row(1)], columns: ALL_HEADERS });
    expect(r.body.inserted).toBe(1);
    expect(r.body.errors).toEqual([{ rowNum: 2, scholarship_id: null, reason: 'Missing Scholarship ID' }]);
  });
});
