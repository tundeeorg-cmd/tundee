/**
 * Every displayed scholarship, for the signed-in matcher. Server-only.
 *
 * Read page by page: one query returns at most 1,000 rows, and a matcher that only
 * considers part of the catalogue looks exactly like a ranking change.
 *
 * Kept in memory for five minutes per server instance. Not unstable_cache: the full
 * list is several MB and that cache refuses entries over 2 MB.
 */

import { createClient } from '@supabase/supabase-js';
import type { TdScholarship } from './types';
import { TD_BROWSE_COLUMNS } from './browseColumns';
import { PUBLIC_STATUSES } from '@/lib/scholarships/publicRule';
import { fetchAllRows } from '@/lib/supabase/fetchAll';

const TTL_MS = 5 * 60 * 1000;
let cached: { at: number; rows: Promise<TdScholarship[]> } | null = null;

async function load(): Promise<TdScholarship[]> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) throw new Error('Supabase env missing');
  const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  // Name first, as the page always ordered it: ties in the ranking keep input order.
  const { data, error } = await fetchAllRows<TdScholarship>((from, to) =>
    db
      .from('td_scholarships')
      .select(TD_BROWSE_COLUMNS.join(', '))
      .in('status_effective', [...PUBLIC_STATUSES])
      .order('scholarship_name_en')
      .order('scholarship_id')
      .range(from, to));
  if (error) throw new Error(error.message);
  return data;
}

export function getMatchCatalogue(now: number = Date.now()): Promise<TdScholarship[]> {
  if (cached && now - cached.at < TTL_MS) return cached.rows;
  const entry = { at: now, rows: load() };
  cached = entry;
  // A failure is never kept: the next request tries again.
  entry.rows.catch(() => { if (cached === entry) cached = null; });
  return entry.rows;
}
