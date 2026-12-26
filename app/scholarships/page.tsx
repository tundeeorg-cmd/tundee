/**
 * /scholarships — the server half.
 *
 * Fetches the first page of displayed scholarships here, cached
 * (lib/tdScholarships/browseList), and hands it to ScholarshipsClient, so the HTML a
 * visitor receives already contains the first cards. Later pages, searches and filters
 * come from /api/scholarships/browse. Nothing here reads cookies or the session: the
 * page is the same for everyone and is served from Vercel's cache; who is signed in is
 * worked out in the browser afterwards, only to switch on the matches tab.
 */

import ScholarshipsClient from './ScholarshipsClient';
import { getFirstBrowsePage } from '@/lib/tdScholarships/browseList';

// Same 30 min as BROWSE_REVALIDATE_SECONDS. A literal, because Next reads route
// segment config statically and will not follow an import.
export const revalidate = 1800;

export default async function ScholarshipsPage() {
  return <ScholarshipsClient initialPage={await getFirstBrowsePage()} />;
}
