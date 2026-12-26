/**
 * The list behind /scholarships and the /start search: one page of displayed
 * scholarships at a time, searched, filtered and sorted BY THE DATABASE.
 *
 * It used to send the whole catalogue to the browser. That was right at 240 rows; at
 * 4,673 the single query was cut to 1,000 by Supabase's response cap, so most of the
 * catalogue could not be found by browsing or searching. See browseQuery.ts.
 *
 * The first, unfiltered page is still fetched on the server and cached, so the first
 * paint has cards. Refreshed on change: the nightly status cron and the admin
 * edit/import routes call revalidateBrowseList().
 */

import { unstable_cache, revalidatePath, revalidateTag } from 'next/cache';
import { createClient } from '@supabase/supabase-js';
import type { TdScholarship } from './types';
import { PUBLIC_STATUSES } from '@/lib/scholarships/publicRule';
import { SCHOLARSHIP_STATS_TAG } from '@/lib/scholarships/counts';
import { FEATURED_CACHE_TAG } from '@/lib/scholarships/featured';
import { START_BROWSE_TAG } from '@/lib/scholarships/startBrowse';
import { bangkokToday, CLOSING_SOON_DAYS } from '@/lib/scholarships/startFilter';
import { BROWSE_PAGE_SIZE, DEFAULT_BROWSE_QUERY, searchFilter, type BrowseQuery } from './browseQuery';

// The column list and the browser timeout live in browseColumns.ts, which has no
// server imports, so the client half can use them without pulling next/cache in.
export { TD_BROWSE_COLUMNS, BROWSE_FETCH_TIMEOUT_MS } from './browseColumns';
import { TD_BROWSE_COLUMNS } from './browseColumns';

export const BROWSE_LIST_TAG = 'browse-scholarships';
export const BROWSE_REVALIDATE_SECONDS = 30 * 60;

export interface BrowsePage {
  items: TdScholarship[];
  /** Every scholarship matching the query, not just this page. */
  total: number;
}

export async function fetchBrowsePage(query: BrowseQuery): Promise<BrowsePage> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) throw new Error('browse list: Supabase env missing');
  // The anon key, not the service role: this is the public list, read through
  // the same row-level policy a visitor reads it through.
  const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const today = bangkokToday();

  let q = db
    .from('td_scholarships')
    .select(TD_BROWSE_COLUMNS.join(', '), { count: 'exact' })
    .in('status_effective', query.openOnly ? ['Open', 'Closing Soon'] : [...PUBLIC_STATUSES]);

  const search = searchFilter(query.q);
  if (search)              q = q.or(search);
  if (query.status)        q = q.eq('status_effective', query.status);
  if (query.levels.length) q = q.in('level', query.levels);
  if (query.funder)        q = q.eq('funder_type', query.funder);
  if (query.tier)          q = q.eq('award_value_tier', query.tier);
  if (query.lowIncome)     q = q.eq('targets_low_income', true);
  if (query.welfare)       q = q.eq('welfare_card_priority', true);
  if (query.renewable)     q = q.eq('renewable', true);
  if (query.bond)          q = q.eq('bond_obligation', true);
  // Rolling scholarships have no date to pass, so a missing date stays in.
  if (query.openOnly)      q = q.or(`deadline_date.gte.${today},deadline_date.is.null`);
  if (query.closingSoon) {
    const limit = new Date(Date.parse(`${today}T00:00:00Z`) + CLOSING_SOON_DAYS * 86_400_000).toISOString().slice(0, 10);
    q = q.gte('deadline_date', today).lte('deadline_date', limit);
  }

  // Closing Soon, then Open, then Opening Soon, whatever the sort: alphabetical order
  // happens to be exactly that. The award tiers are alphabetical by value too
  // (full_ride … stipend_only). __tests__/browsePaging.test.ts pins both.
  q = q.order('status_effective');
  if (query.sort === 'deadline') q = q.order('deadline_date', { ascending: true, nullsFirst: false });
  if (query.sort === 'tier')     q = q.order('award_value_tier', { ascending: true, nullsFirst: false });
  if (query.sort === 'name') {
    q = q.order(query.lang === 'th' ? 'scholarship_name_th' : 'scholarship_name_en', { ascending: true, nullsFirst: false });
  }
  // A unique last key: without one, rows could repeat or vanish between pages.
  const { data, count, error } = await q
    .order('scholarship_id')
    .range(query.offset, query.offset + BROWSE_PAGE_SIZE - 1);

  // Throwing keeps a failed fetch OUT of the cache, so the next request retries
  // instead of serving an empty list.
  if (error) throw new Error(`browse list: ${error.message}`);
  return { items: (data ?? []) as unknown as TdScholarship[], total: count ?? 0 };
}

const cachedFirstPage = unstable_cache(
  () => fetchBrowsePage(DEFAULT_BROWSE_QUERY),
  ['browse-scholarships-v2'],
  { tags: [BROWSE_LIST_TAG], revalidate: BROWSE_REVALIDATE_SECONDS },
);

/**
 * For the server page. Never throws: on failure it returns null and the page's
 * client half asks the API itself (with a timeout and a retry button).
 */
export async function getFirstBrowsePage(): Promise<BrowsePage | null> {
  try {
    return await cachedFirstPage();
  } catch (e) {
    console.error('[scholarships] server fetch failed, client will retry:', e instanceof Error ? e.message : e);
    return null;
  }
}

/**
 * Call after anything changes which scholarships are displayed, or what they say:
 * the importer, the nightly status recompute and the admin edit/bulk routes.
 *
 * Clears every cached copy of the public catalogue and its counts:
 *   - the /scholarships list (BROWSE_LIST_TAG);
 *   - the counts (SCHOLARSHIP_STATS_TAG) behind the hero, stats bar, /about and /start;
 *   - the homepage featured cards (FEATURED_CACHE_TAG) and the /start cards
 *     (START_BROWSE_TAG), so a scholarship closed by an import leaves them now;
 *   - every ISR page under the root layout. The layout's generateMetadata puts the
 *     count in each page's meta description, so all of them carry it, not just `/`.
 *     Before this, the v18 import (2026-11-28) left the homepage at 233 while the
 *     database and Admin said 404.
 */
export function revalidateBrowseList(): void {
  try {
    revalidateTag(BROWSE_LIST_TAG);
    revalidateTag(SCHOLARSHIP_STATS_TAG);
    revalidateTag(FEATURED_CACHE_TAG);
    revalidateTag(START_BROWSE_TAG);
    revalidatePath('/', 'layout');
  } catch {
    // Outside a request (a script, a test): nothing cached to clear.
  }
}
