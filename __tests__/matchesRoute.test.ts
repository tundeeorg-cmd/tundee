/** GET /api/matches: the study arm comes from the profile, and the whole catalogue is ranked. */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const world = vi.hoisted(() => ({
  user: null as { id: string } | null,
  profile: null as Record<string, unknown> | null,
  recommend: vi.fn(),
}));

vi.mock('@/lib/supabase/server', () => ({
  createServerSupabaseClient: async () => {
    const q: Record<string, unknown> = {};
    for (const m of ['select', 'eq']) q[m] = () => q;
    q.maybeSingle = async () => ({ data: world.profile, error: null });
    return { auth: { getUser: async () => ({ data: { user: world.user } }) }, from: () => q };
  },
}));
vi.mock('@/lib/tdScholarships/matchCatalogue', () => ({
  getMatchCatalogue: async () => Array.from({ length: 4673 }, (_, i) => ({ scholarship_id: `TD-${i}` })),
}));
vi.mock('@/lib/recommender', () => ({ recommend: world.recommend }));

import { GET } from '@/app/api/matches/route';

beforeEach(() => {
  world.user = { id: 'u1' };
  world.profile = { ranking_variant: 'fairness_adjusted', fairness_eligible: true, gpa: '3.2', income_bracket: null };
  world.recommend.mockReset().mockReturnValue({ items: [] });
});
const options = () => world.recommend.mock.calls[0][2];

describe('GET /api/matches', () => {
  it('needs a signed-in user', async () => {
    world.user = null;
    expect((await GET()).status).toBe(401);
    expect(world.recommend).not.toHaveBeenCalled();
  });

  it('ranks every scholarship, with the limit the page always used', async () => {
    const res = await GET();
    expect(world.recommend.mock.calls[0][0]).toHaveLength(4673);
    expect(options().limit).toBe(50);
    expect(res.headers.get('cache-control')).toContain('no-store');
  });

  it('adjusts only for an eligible student in the adjusted arm', async () => {
    await GET();
    expect(options()).toMatchObject({ fairness_mode: 'on', variant: 'fairness_adjusted' });
    for (const over of [{ ranking_variant: 'baseline' }, { fairness_eligible: false }, { ranking_variant: null }]) {
      world.recommend.mockClear();
      world.profile = { ...world.profile, ranking_variant: 'fairness_adjusted', fairness_eligible: true, ...over };
      await GET();
      expect(options().fairness_mode).toBe('off');
    }
  });

  it('keeps the defaults the browser applied to missing answers', async () => {
    world.profile = {};
    await GET();
    expect(world.recommend.mock.calls[0][1]).toMatchObject({ income_bracket: 4, gpa: 3, fields_of_interest: ['any'] });
  });
});
