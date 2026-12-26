/**
 * The catalogue is larger than one Supabase response (1,000 rows). Browsing asks for
 * one page at a time and matching reads every page. On 26 Dec 2026 the site advertised
 * 4,673 scholarships while /scholarships and the matches tab saw the first 1,000.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { PUBLIC_STATUSES } from '@/lib/scholarships/publicRule';
import { AUTO_EXTRACTED_LABEL, isAutoExtracted } from '@/lib/scholarships/autoExtracted';
import {
  BROWSE_PAGE_SIZE, DEFAULT_BROWSE_QUERY, parseBrowseQuery, searchFilter, toSearchParams,
} from '@/lib/tdScholarships/browseQuery';

type Call = { fn: string; args: unknown[] };
const calls: Call[] = [];
let catalogue: { scholarship_id: string }[] = [];
let failWith: { message: string } | null = null;

/** Caps every response at 1,000 rows, as the real API does. */
vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    from: () => {
      let range: [number, number] = [0, 999];
      const q: Record<string, unknown> = {};
      for (const fn of ['select', 'in', 'or', 'eq', 'gte', 'lte', 'order']) {
        q[fn] = (...args: unknown[]) => { calls.push({ fn, args }); return q; };
      }
      q.range = (a: number, b: number) => { calls.push({ fn: 'range', args: [a, b] }); range = [a, b]; return q; };
      q.then = (resolve: (v: unknown) => unknown) => Promise.resolve(failWith
        ? { data: null, count: null, error: failWith }
        : { data: catalogue.slice(range[0], Math.min(range[1] + 1, range[0] + 1000)), count: catalogue.length, error: null }).then(resolve);
      return q;
    },
  }),
}));

const { fetchBrowsePage } = await import('@/lib/tdScholarships/browseList');

beforeEach(() => {
  calls.length = 0; failWith = null;
  catalogue = Array.from({ length: 4673 }, (_, i) => ({ scholarship_id: `TD-${i}` }));
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://example.supabase.co');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'anon');
});
afterEach(() => { vi.unstubAllEnvs(); vi.resetModules(); });

const orders = () => calls.filter(c => c.fn === 'order').map(c => c.args[0]);

describe('browsing', () => {
  it('sends one page to the browser and reports the full total', async () => {
    const page = await fetchBrowsePage(DEFAULT_BROWSE_QUERY);
    expect(page.items).toHaveLength(BROWSE_PAGE_SIZE);
    expect(page.total).toBe(4673);
  });

  it('can reach the last scholarship, far beyond row 1,000', async () => {
    const page = await fetchBrowsePage({ ...DEFAULT_BROWSE_QUERY, offset: 4656 });
    expect(page.items.at(-1)?.scholarship_id).toBe('TD-4672');
  });

  it('always ends on a unique sort key, or pages could repeat or skip rows', async () => {
    for (const sort of ['deadline', 'name', 'tier'] as const) {
      calls.length = 0;
      await fetchBrowsePage({ ...DEFAULT_BROWSE_QUERY, sort });
      expect(orders()[0]).toBe('status_effective');
      expect(orders().at(-1)).toBe('scholarship_id');
    }
  });

  it('relies on two orders being alphabetical: status urgency and award size', () => {
    expect([...PUBLIC_STATUSES].sort()).toEqual(['Closing Soon', 'Open', 'Opening Soon']);
    const tiers = ['full_ride', 'full_tuition', 'large', 'medium', 'small', 'stipend_only'];
    expect([...tiers].sort()).toEqual(tiers);
  });

  it('throws on failure, so an error is never cached or shown as "no scholarships"', async () => {
    failWith = { message: 'down' };
    await expect(fetchBrowsePage(DEFAULT_BROWSE_QUERY)).rejects.toThrow('down');
  });
});

describe('the query from the browser', () => {
  it('survives the round trip', () => {
    const q = { ...DEFAULT_BROWSE_QUERY, q: 'กรุงไทย', status: 'Open', levels: ["Master's", 'PhD'], lowIncome: true, offset: 48 };
    expect(parseBrowseQuery(toSearchParams(q))).toEqual(q);
  });

  it('drops anything that is not a known value', () => {
    const q = parseBrowseQuery(new URLSearchParams('status=Closed&level=x&funder=y&tier=z&sort=evil&offset=-5'));
    expect(q).toEqual(DEFAULT_BROWSE_QUERY);
  });

  it('typed text cannot break out of the filter', () => {
    const f = searchFilter('a"),status.eq.(Closed\\%*')!;
    // One quoted pattern per column, and no quote or backslash from the visitor inside.
    expect(f.match(/"/g)).toHaveLength(12);
    expect(f).not.toContain('\\');
    expect(searchFilter('   ')).toBeNull();
  });
});

describe('matching', () => {
  it('ranks over the whole catalogue, not the first 1,000', async () => {
    const { getMatchCatalogue } = await import('@/lib/tdScholarships/matchCatalogue');
    expect(await getMatchCatalogue()).toHaveLength(4673);
  });

  it('retries after a failure instead of remembering it', async () => {
    const { getMatchCatalogue } = await import('@/lib/tdScholarships/matchCatalogue');
    failWith = { message: 'down' };
    await expect(getMatchCatalogue()).rejects.toThrow('down');
    failWith = null;
    expect(await getMatchCatalogue()).toHaveLength(4673);
  });
});

describe('auto-extracted label', () => {
  it('marks exactly the value the importer writes, in Thai', () => {
    expect(isAutoExtracted('Auto-extracted (confirm deadline + link)')).toBe(true);
    for (const v of ['verified', 'in progress', '', null, undefined]) expect(isAutoExtracted(v)).toBe(false);
    expect(AUTO_EXTRACTED_LABEL.th).toMatch(/อัตโนมัติ/);
  });
});
