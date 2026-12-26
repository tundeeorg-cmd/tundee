/**
 * The question the browse list asks the server: search, filters, sort, offset.
 * Pure and import-free, so the browser half and the API route share one definition.
 *
 * WHY: the page used to receive every scholarship and filter in the browser. The
 * catalogue passed 1,000 rows, Supabase returns at most 1,000 per response, and the
 * rest silently became unfindable (4,673 advertised, 1,000 listed; 26 Dec 2026).
 */

export const BROWSE_PAGE_SIZE = 24;
const MAX_QUERY_LENGTH = 100;
const MAX_OFFSET = 100_000;

export type BrowseSort = 'deadline' | 'name' | 'tier';

export interface BrowseQuery {
  q: string;
  status: string;
  /** Any of these levels; empty means every level. */
  levels: string[];
  funder: string;
  tier: string;
  lowIncome: boolean;
  welfare: boolean;
  renewable: boolean;
  bond: boolean;
  /** Only scholarships a student can still apply to today (the /start list). */
  openOnly: boolean;
  /** Only a deadline within the next 30 days. */
  closingSoon: boolean;
  sort: BrowseSort;
  lang: 'th' | 'en';
  offset: number;
}

export const DEFAULT_BROWSE_QUERY: BrowseQuery = {
  q: '', status: '', levels: [], funder: '', tier: '',
  lowIncome: false, welfare: false, renewable: false, bond: false,
  openOnly: false, closingSoon: false,
  sort: 'deadline', lang: 'th', offset: 0,
};

const STATUSES = ['Opening Soon', 'Open', 'Closing Soon'];
const LEVELS   = ['High school', 'Undergraduate', "Master's", 'PhD', 'Multiple'];
const FUNDERS  = ['Thai University', 'Thai Government / Royal', 'Corporate / Bank / Foundation', 'International (open to Thais)'];
const TIERS    = ['full_ride', 'full_tuition', 'large', 'medium', 'small', 'stipend_only'];
const FLAGS    = ['lowIncome', 'welfare', 'renewable', 'bond', 'openOnly', 'closingSoon'] as const;

export function toSearchParams(query: BrowseQuery): URLSearchParams {
  const p = new URLSearchParams();
  if (query.q.trim()) p.set('q', query.q.trim().slice(0, MAX_QUERY_LENGTH));
  if (query.status) p.set('status', query.status);
  query.levels.forEach(l => p.append('level', l));
  if (query.funder) p.set('funder', query.funder);
  if (query.tier) p.set('tier', query.tier);
  FLAGS.forEach(f => { if (query[f]) p.set(f, '1'); });
  p.set('sort', query.sort);
  // Only a name sort depends on the language; leaving it out otherwise shares the cache.
  if (query.sort === 'name') p.set('lang', query.lang);
  if (query.offset) p.set('offset', String(query.offset));
  return p;
}

/** Untrusted input: anything not on the lists above is dropped, never passed on. */
export function parseBrowseQuery(p: URLSearchParams): BrowseQuery {
  const oneOf = (key: string, allowed: string[]) => {
    const v = p.get(key) ?? '';
    return allowed.includes(v) ? v : '';
  };
  const offset = Number(p.get('offset') ?? 0);
  const sort = p.get('sort');
  const out: BrowseQuery = {
    ...DEFAULT_BROWSE_QUERY,
    q: (p.get('q') ?? '').trim().slice(0, MAX_QUERY_LENGTH),
    status: oneOf('status', STATUSES),
    levels: p.getAll('level').filter(l => LEVELS.includes(l)),
    funder: oneOf('funder', FUNDERS),
    tier: oneOf('tier', TIERS),
    sort: sort === 'name' || sort === 'tier' ? sort : 'deadline',
    lang: p.get('lang') === 'en' ? 'en' : 'th',
    offset: Number.isInteger(offset) && offset > 0 && offset <= MAX_OFFSET ? offset : 0,
  };
  FLAGS.forEach(f => { out[f] = p.get(f) === '1'; });
  return out;
}

/**
 * A PostgREST `or` filter matching the text in any name or funder column.
 *
 * The value is double-quoted, so commas and brackets are literal. Characters that
 * mean something inside the quotes or to LIKE (" \ % * _) become `_`, LIKE's "any one
 * character": "50%" still finds "50%", and nothing typed can alter the filter.
 */
export function searchFilter(q: string): string | null {
  const text = q.trim();
  if (!text) return null;
  const pattern = `"%${text.replace(/["\\%*_]/g, '_')}%"`;
  return ['scholarship_name_en', 'scholarship_name_th', 'scholarship_name', 'funder_en', 'funder_th', 'funder']
    .map(column => `${column}.ilike.${pattern}`)
    .join(',');
}
