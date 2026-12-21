'use client';

import { useLang } from '@/lib/LanguageContext';
import { scholarshipCountLabel } from '@/lib/scholarships/publicRule';
import type { ScholarshipStats } from '@/lib/scholarships/counts';

interface Props {
  stats: ScholarshipStats;
}

/**
 * The three-up stat band under the hero.
 *
 * Every number here is a live count over the same rows the public search page shows,
 * so a visitor can reproduce each one by counting results. No `+` suffix: the database
 * knows the exact figure, and "518+" claims something more than 518 that nothing
 * substantiates.
 *
 * The middle tile used to read "77 / จังหวัดทั่วไทย". `td_scholarships` has no province
 * column at all — eligibility is free text in `region_eligibility`, whose values are
 * mostly countries — so no province count, covered or otherwise, can be derived. It was
 * a coverage claim with nothing behind it. Distinct funders is a real count of a real
 * column and answers a similar question: how much of the field this covers.
 */
export default function StatsBar({ stats }: Props) {
  const { lang } = useLang();
  const th = lang === 'th';

  // A failed query shows the floor ("กว่า 200" / "200+") and drops the funder tile.
  // Never zeros, which would read as "no scholarships".
  const tiles = [
    {
      value:   scholarshipCountLabel(stats.ok ? stats.scholarships : null, th ? 'th' : 'en'),
      thLabel: 'ทุนการศึกษา',
      enLabel: 'Scholarships',
    },
    ...(stats.ok && stats.funders > 0 ? [{
      value:   stats.funders.toLocaleString(th ? 'th-TH' : 'en-US'),
      thLabel: 'ผู้ให้ทุน',
      enLabel: 'Funders',
    }] : []),
    {
      value:   th ? 'ฟรี' : 'Free',
      thLabel: 'ตลอด',
      enLabel: 'Always',
    },
  ];

  return (
    <div className="bg-raised border-t border-b border-line">
      <div className="max-w-[1200px] mx-auto px-4 sm:px-6">
        <div className={`grid ${tiles.length === 3 ? 'grid-cols-3' : 'grid-cols-2'} divide-x divide-line`}>
          {tiles.map((tile, i) => (
            <div key={i} className="py-5 px-2 sm:px-4 text-center min-w-0">
              <div
                className="text-2xl font-bold text-label-accent leading-none mb-1"
                style={{ fontFamily: 'var(--font-lato), Lato, sans-serif' }}
              >
                {tile.value}
              </div>
              <div
                className="text-[13px] text-muted leading-tight"
                style={{ fontFamily: th ? "'Sarabun', sans-serif" : 'var(--font-lato), Lato, sans-serif' }}
              >
                {th ? tile.thLabel : tile.enLabel}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
