'use client';

import Link from 'next/link';
import HeroSection from '@/components/HeroSection';
import StatsBar from '@/components/StatsBar';
import TdScholarshipCard from '@/components/TdScholarshipCard';
import { useLang } from '@/lib/LanguageContext';
import { translations } from '@/lib/translations';
import type { ScholarshipStats } from '@/lib/scholarships/counts';
import type { TdScholarship } from '@/lib/tdScholarships/types';

const steps = [
  { num: '01', th_title: 'ค้นหา', en_title: 'Browse', th_desc: 'กรองทุนตามเกรด รายได้ จังหวัด และสาขาวิชา', en_desc: 'Filter by GPA, income, province and field of study' },
  { num: '02', th_title: 'จับคู่', en_title: 'Match', th_desc: 'AI จับคู่ทุนที่เหมาะสมพร้อมการปรับความเป็นธรรม', en_desc: 'AI matches scholarships with fairness correction' },
  { num: '03', th_title: 'สมัคร', en_title: 'Apply', th_desc: 'ทำตาม 7 ขั้นตอนและสมัครบนเว็บไซต์ทุน', en_desc: 'Follow 7 steps and apply on the official scholarship site' },
];

/**
 * Section eyebrow. Colors are theme tokens (app/globals.css): the old fixed #1B3A6B
 * was 1.6:1 on the dark sections. Tracking is Latin-only: letter-spacing pulls Thai
 * vowel and tone marks away from their consonants.
 */
const eyebrow = (th: boolean) =>
  `font-semibold uppercase text-label-accent ${th ? 'text-[13px]' : 'text-[11px] tracking-[3px]'}`;

interface Props {
  /** Live counts, resolved on the server. See lib/scholarships/counts.ts. */
  stats: ScholarshipStats;
  /** Verified, currently-open scholarships. See lib/scholarships/featured.ts. */
  featured: TdScholarship[];
}

export default function HomeContent({ stats, featured }: Props) {
  const { lang } = useLang();
  const th = lang === 'th';
  const f = translations.featured;

  return (
    <>
      <HeroSection scholarshipCount={stats.ok ? stats.scholarships : null} />
      <StatsBar stats={stats} />

      {/* How It Works */}
      <section className="section-pad bg-raised">
        <div className="max-w-[1200px] mx-auto px-6">
          <p className={`${eyebrow(th)} mb-12`}
            style={{ fontFamily: th ? 'Sarabun, system-ui, sans-serif' : 'Inter, system-ui, sans-serif' }}>
            {th ? 'วิธีการทำงาน' : 'HOW IT WORKS'}
          </p>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-12">
            {steps.map((step) => (
              <div key={step.num} className="flex flex-col gap-4">
                <span
                  className="text-[0.75rem] font-semibold text-subtle tracking-[1px]"
                  style={{ fontFamily: 'var(--font-lato), Lato, system-ui, sans-serif' }}
                >
                  {step.num}
                </span>
                <h3
                  className="text-[1.125rem] font-semibold text-ink"
                  style={{ fontFamily: th ? 'Sarabun, system-ui, sans-serif' : 'var(--font-lato), Lato, system-ui, sans-serif' }}
                >
                  {th ? step.th_title : step.en_title}
                </h3>
                <p className="text-[0.875rem] text-muted leading-relaxed"
                  style={{ fontFamily: th ? 'Sarabun, sans-serif' : 'Inter, system-ui, sans-serif' }}>
                  {th ? step.th_desc : step.en_desc}
                </p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Our Mission */}
      <section className="section-pad bg-page">
        <div className="max-w-[1200px] mx-auto px-6">
          <div className="max-w-[720px]">
            <p
              className={`${eyebrow(false)} mb-2`}
              style={{ fontFamily: 'Inter, Sarabun, system-ui, sans-serif' }}
            >
              OUR MISSION / <span className="tracking-normal text-[13px]">พันธกิจของเรา</span>
            </p>
            <h2
              className="text-2xl md:text-3xl text-ink mb-6 [text-wrap:balance]"
              style={{
                fontFamily: th ? 'Sarabun, system-ui, sans-serif' : 'var(--font-lato), Lato, system-ui, sans-serif',
                fontWeight: 700,
              }}
            >
              {th
                ? 'โอกาสเหล่านี้มีอยู่แล้ว ทุนดีจะทำให้คุณไม่พลาดมันอีกต่อไป'
                : 'The opportunities are already out there. TunDee makes sure you know about them.'}
            </h2>

            <div
              className="space-y-4 text-muted mb-6"
              style={{
                fontFamily: th ? 'Sarabun, system-ui, sans-serif' : 'Inter, system-ui, sans-serif',
                fontSize: '0.9375rem',
                lineHeight: th ? 1.85 : 1.7,
              }}
            >
              {th ? (
                <>
                  <p>
                    ทุกปี มีทุนการศึกษามูลค่ามหาศาลที่ไม่มีใครมารับ ไม่ใช่เพราะนักเรียนไม่มีคุณสมบัติ แต่เพราะพวกเขาไม่เคยรู้ว่าโอกาสนั้นมีอยู่จริง
                  </p>
                  <p>
                    TunDee เกิดขึ้นเพื่อให้นักเรียนทุกคน — ไม่ว่าจะอยู่จังหวัดไหน มีรายได้เท่าไหร่ หรือเป็นคนแรกในครอบครัวที่ได้เรียนต่อ — ได้เห็นโอกาสที่รอพวกเขาอยู่ และคว้ามันไว้
                  </p>
                </>
              ) : (
                <>
                  <p>
                    Every year, scholarships worth millions of baht go unclaimed — not because students aren't qualified, but because they never knew the opportunity existed. The students who miss out most are the ones who need it most: those in rural provinces, from low-income families, or the first in their family to reach for higher education.
                  </p>
                  <p>
                    TunDee was built to close that gap. We believe no student should lose their future simply because no one told them the door was open. Our job is to make sure every student — no matter their province, their income, or their connections — can see the opportunities that are already there waiting for them, and take their shot.
                  </p>
                </>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* Featured Scholarships */}
      <section className="section-pad bg-page">
        <div className="max-w-[1200px] mx-auto px-6">
          <div className="flex items-end justify-between gap-4 mb-10">
            <div>
              <p className={`${eyebrow(th)} mb-2`}
                style={{ fontFamily: th ? 'Sarabun, system-ui, sans-serif' : 'Inter, system-ui, sans-serif' }}>
                {th ? 'ทุนแนะนำ' : 'FEATURED'}
              </p>
              <h2
                className="text-2xl md:text-3xl text-ink"
                style={{
                  fontFamily: th ? 'Sarabun, system-ui, sans-serif' : 'var(--font-lato), Lato, system-ui, sans-serif',
                  fontWeight: th ? 600 : 300,
                }}
              >
                {f.title[lang]}
              </h2>
            </div>
            <Link href="/scholarships"
              className="text-sm text-label-accent font-medium hover:underline hidden md:inline-flex items-center min-h-[44px] shrink-0"
              style={{ fontFamily: th ? 'Sarabun, sans-serif' : 'Inter, system-ui, sans-serif' }}>
              {f.viewAll[lang]}
            </Link>
          </div>

          {/* Resolved on the server, so there is no loading state to render. An empty
              list hides the grid rather than showing skeletons that never resolve. */}
          {featured.length > 0 && (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              {featured.map((s) => (
                <TdScholarshipCard key={s.scholarship_id} scholarship={s} />
              ))}
            </div>
          )}

          <div className="mt-8 text-center md:hidden">
            <Link href="/scholarships"
              className="inline-flex items-center min-h-[44px] px-2 text-sm text-label-accent font-medium hover:underline">
              {f.viewAll[lang]}
            </Link>
          </div>
        </div>
      </section>

      {/* CTA band: brand navy in both themes, like the footer, so its text is fixed
          white-on-navy rather than theme tokens. */}
      <section className="bg-navy-900">
        <div className="max-w-[1200px] mx-auto px-6 py-20 text-center">
          <h2
            className="text-white mb-4"
            style={{
              fontFamily: th ? 'Sarabun, system-ui, sans-serif' : 'var(--font-lato), Lato, system-ui, sans-serif',
              fontSize: 'clamp(2rem, 4vw, 3.5rem)',
              fontWeight: th ? 600 : 300,
              lineHeight: th ? 1.3 : 1.1,
            }}
          >
            {th ? 'เริ่มต้นวันนี้' : 'Start today'}
          </h2>
          <p
            className="text-white/75 mb-10 max-w-md mx-auto"
            style={{
              fontFamily: th ? 'Sarabun, sans-serif' : 'Inter, system-ui, sans-serif',
              fontSize: '0.9375rem',
              lineHeight: th ? 1.8 : 1.6,
            }}
          >
            {th
              ? 'ฟรีตลอด ไม่ต้องลงทะเบียนก่อนก็ดูทุนได้'
              : 'Free forever. Browse scholarships without signing up.'}
          </p>
          <div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center justify-center gap-3 sm:gap-4 max-w-xs sm:max-w-none mx-auto">
            <Link
              href="/auth"
              className="inline-flex items-center justify-center min-h-[48px] px-7 py-3 rounded-full text-sm font-semibold bg-white text-navy-900 hover:bg-navy-100 hover:text-navy-600 transition-colors"
              style={{ fontFamily: th ? 'Sarabun, sans-serif' : 'Inter, system-ui, sans-serif' }}
            >
              {th ? 'สร้างบัญชีฟรี' : 'Create Free Account'}
            </Link>
            <Link
              href="/scholarships"
              className="inline-flex items-center justify-center min-h-[48px] px-7 py-3 rounded-full text-sm font-semibold bg-transparent border border-white/60 text-white hover:border-white hover:bg-white/10 transition-colors"
              style={{ fontFamily: th ? 'Sarabun, sans-serif' : 'Inter, system-ui, sans-serif' }}
            >
              {th ? 'ดูทุนทั้งหมด' : 'Browse All'}
            </Link>
          </div>
        </div>
      </section>
    </>
  );
}
