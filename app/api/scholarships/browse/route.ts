/**
 * GET /api/scholarships/browse: one page of the public catalogue.
 *
 * Public and session-free, read with the anon key. Parameters are defined and
 * validated in lib/tdScholarships/browseQuery.ts.
 */

import { NextResponse, type NextRequest } from 'next/server';
import { fetchBrowsePage } from '@/lib/tdScholarships/browseList';
import { parseBrowseQuery } from '@/lib/tdScholarships/browseQuery';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  try {
    const page = await fetchBrowsePage(parseBrowseQuery(request.nextUrl.searchParams));
    // The same for every visitor, so a short shared cache is safe.
    return NextResponse.json(page, { headers: { 'Cache-Control': 'public, s-maxage=60, stale-while-revalidate=120' } });
  } catch (e) {
    console.error('[scholarships/browse]', e instanceof Error ? e.message : e);
    return NextResponse.json({ error: 'query_failed' }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
}
