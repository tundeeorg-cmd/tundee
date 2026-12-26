/**
 * GET /api/matches: the signed-in student's ranked matches for /scholarships.
 *
 * The same recommender, profile defaults and limit the page used to run in the
 * browser, moved here because the browser only ever held the first 1,000
 * scholarships. What changed is the candidate set (now the full catalogue), not the rule.
 *
 * The arm is READ from profiles.ranking_variant, never assigned and never taken from
 * the request (PREREG §4).
 */

import { NextResponse } from 'next/server';
import { createServerSupabaseClient } from '@/lib/supabase/server';
import { getMatchCatalogue } from '@/lib/tdScholarships/matchCatalogue';
import { recommend } from '@/lib/recommender';
import type { FairnessMode, RecommenderProfile } from '@/lib/recommender';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const NO_STORE = { headers: { 'Cache-Control': 'private, no-store' } };

export async function GET() {
  const supabase = await createServerSupabaseClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { data: profile, error } = await supabase
    .from('profiles').select('*').eq('id', user.id).maybeSingle();
  if (error) {
    console.error('[matches] profile read failed:', error.message);
    return NextResponse.json({ error: 'profile_read_failed' }, { status: 503 });
  }
  if (!profile) return NextResponse.json({ error: 'no_profile' }, { status: 404 });

  const rankingVariant = (profile.ranking_variant ?? null) as 'baseline' | 'fairness_adjusted' | null;
  const fairnessEligible = profile.fairness_eligible === true;

  const recProfile: RecommenderProfile = {
    user_id:               user.id,
    province_id:           profile.province ?? '',
    income_bracket:        profile.income_bracket ?? 4,
    gpa:                   parseFloat(profile.gpa ?? '3.0'),
    grade_level:           profile.grade_level ?? '',
    fields_of_interest:    profile.fields_of_interest ?? ['any'],
    welfare_card:          profile.welfare_card ?? false,
    region:                null, area_type: null,
    household_income_band: null, intended_level: null, intended_field: null,
  };
  // PREREG §5.5. Eligibility is a property of the person; treatment is an
  // assignment. The adjustment fires only where BOTH hold: an eligible user in the
  // baseline arm receives an unmodified ranking, which keeps the arms comparable.
  const fairnessMode: FairnessMode =
    rankingVariant === 'fairness_adjusted' && fairnessEligible ? 'on' : 'off';

  try {
    const result = recommend(await getMatchCatalogue(), recProfile, {
      fairness_mode: fairnessMode, variant: rankingVariant ?? 'baseline', limit: 50,
    });
    const items = result.items.map(item => ({
      ...item.scholarship,
      rawScore:       Math.round(item.raw_score      * 1000) / 1000,
      fairnessScore:  Math.round(item.fairness_score * 1000) / 1000,
      boosted:        item.fairness_boosted,
      reasons:        item.reasons,
      reasons_en:     item.reasons_en,
      explanation:    item.explanation,
      explanation_en: item.explanation_en,
    }));
    return NextResponse.json({ items, rankingVariant, fairnessEligible }, NO_STORE);
  } catch (e) {
    console.error('[matches] ranking failed:', e instanceof Error ? e.message : e);
    return NextResponse.json({ error: 'query_failed' }, { status: 503 });
  }
}
