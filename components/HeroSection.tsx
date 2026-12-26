'use client';

import Link from 'next/link';
import { scholarshipCountLabel } from '@/lib/scholarships/publicRule';
import { useLang } from '@/lib/LanguageContext';

interface Props {
  /** Live count of browsable scholarships, or null when the query failed. */
  scholarshipCount: number | null;
}

export default function HeroSection({ scholarshipCount }: Props) {
  const { lang } = useLang();
  const th = lang === 'th';

  return (
    <section className="bg-raised pt-16 pb-12 md:pt-24 md:pb-16">
      <div className="max-w-[1200px] mx-auto px-4 sm:px-6">
        <div className="max-w-[720px]">
          {/* Eyebrow. Letter-spacing is Latin-only: it pulls Thai vowel and tone marks off their consonants. */}
          <p
            className={`text-sm font-semibold uppercase text-label-accent mb-5 ${th ? '' : 'tracking-[0.08em]'}`}
            style={{ fontFamily: 'var(--font-lato), Lato, sans-serif' }}
          >
            {th ? 'ทุนสำหรับนักเรียนไทย' : 'Scholarships for Thai students'}
          </p>

          {/* Heading */}
          <h1
            className="text-ink break-words"
            style={{
              fontFamily: th ? "'Sarabun', system-ui, sans-serif" : "var(--font-lato), Lato, system-ui, sans-serif",
              fontWeight: th ? 600 : 700,
              fontSize: 'clamp(2.75rem, 6vw, 4.5rem)',
              lineHeight: th ? 1.3 : 1.1,
              letterSpacing: th ? '-0.01em' : '-0.03em',
            }}
          >
            {th ? (
              <>
                ค้นหาทุนที่ใช่<br />
                <span className="text-label-accent">สำหรับคุณ</span>
              </>
            ) : (
              <>
                Find the right<br />
                <span className="text-label-accent">scholarship for you</span>
              </>
            )}
          </h1>

          {/* Sub */}
          <p
            className="mt-5 text-[17px] text-muted leading-relaxed max-w-[520px]"
            style={{ fontFamily: th ? "'Sarabun', sans-serif" : "var(--font-lato), Lato, sans-serif" }}
          >
            {/* Live count (lib/scholarships/counts.ts). When it is unavailable the
                label falls back to the floor ("กว่า 200"), never 0 or an old figure. */}
            {th
              ? `รวมทุนสำหรับนักเรียนไทย ${scholarshipCountLabel(scholarshipCount, 'th')} ทุน จับคู่ตรงตามโปรไฟล์ของคุณ ฟรีตลอด`
              : `${scholarshipCountLabel(scholarshipCount, 'en')} scholarships for Thai students, matched to your profile. Always free.`}
          </p>

          {/* CTAs */}
          <div className="mt-8 flex flex-col sm:flex-row sm:flex-wrap gap-3">
            <Link
              href="/scholarships"
              className="inline-flex items-center justify-center gap-2 min-h-[48px] px-6 py-3 rounded-full text-[15px] font-semibold text-white bg-action hover:bg-action-hover transition-colors"
              style={{ fontFamily: 'var(--font-lato), Lato, sans-serif' }}
            >
              {th ? 'ค้นหาทุนของคุณ' : 'Find My Scholarships'}
              <span aria-hidden="true">→</span>
            </Link>
            <Link
              href="/scholarships"
              className="inline-flex items-center justify-center min-h-[48px] px-6 py-3 rounded-full text-[15px] font-semibold bg-transparent text-ink border border-line-strong hover:bg-tint hover:border-label-accent transition-colors"
              style={{ fontFamily: 'var(--font-lato), Lato, sans-serif' }}
            >
              {th ? 'ดูทุนทั้งหมด' : 'Browse All'}
            </Link>
          </div>
        </div>
      </div>
    </section>
  );
}
