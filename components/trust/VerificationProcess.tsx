'use client';

/**
 * "ข้อมูลทุนมาจากไหน" — where the listings come from, in three steps.
 *
 * It used to describe how every scholarship is checked before going live. Most listings
 * are collected automatically and not yet checked by the team, so that was not true of
 * most of the page. Each step below can be confirmed by looking at the site.
 *
 * Colour lives in className, not in the inline style: an inline colour would win over
 * the dark-mode class and leave the heading navy on navy.
 */

import { useLang } from '@/lib/LanguageContext';

interface Step {
  num: string;
  th: string;
  en: string;
}

export const VERIFICATION_STEPS: readonly Step[] = [
  {
    num: '01',
    th: 'รวบรวมจากหลายแหล่ง',
    en: 'Gathered from many sources.',
  },
  {
    num: '02',
    th: 'ทุนที่รวบรวมข้อมูลอัตโนมัติและยังไม่ได้ตรวจสอบโดยทีมงานจะมีป้ายกำกับไว้',
    en: 'Listings collected automatically and not yet checked by our team are labelled.',
  },
  {
    num: '03',
    th: 'ทุนที่ปิดรับแล้วจะไม่ถูกแสดง โปรดตรวจสอบรายละเอียดกับผู้ให้ทุนก่อนสมัคร',
    en: 'Scholarships that have closed are not shown. Please confirm the details with the funder before you apply.',
  },
] as const;

export default function VerificationProcess() {
  const { lang } = useLang();
  const th = lang === 'th';
  const face = th
    ? 'Sarabun, system-ui, sans-serif'
    : 'var(--font-lato), Lato, system-ui, sans-serif';

  return (
    <section className="bg-[#F5F7FA] dark:bg-[#0A1628] px-6 py-16 md:py-20">
      <div className="max-w-[900px] mx-auto">
        <p
          className="mb-6"
          style={{
            fontSize: '11px',
            textTransform: 'uppercase',
            letterSpacing: '2px',
            color: '#8A96A8',
            fontFamily: 'var(--font-lato), Lato, system-ui, sans-serif',
          }}
        >
          {th ? 'ที่มาของข้อมูล' : 'OUR DATA'}
        </p>
        <h2
          style={{ fontSize: '2rem', fontWeight: 300, fontFamily: face }}
          className="mb-10 text-[#0A2342] dark:text-[#E8EDF5]"
        >
          {th ? 'ข้อมูลทุนมาจากไหน' : 'Where our scholarship data comes from'}
        </h2>

        <ol className="divide-y divide-[#E8ECF2] dark:divide-[#1A2E4A]">
          {VERIFICATION_STEPS.map((step) => (
            <li key={step.num} className="py-6 flex gap-6 items-start">
              <span
                className="shrink-0 mt-0.5"
                style={{
                  fontSize: '11px',
                  color: '#DDE3EE',
                  fontFamily: 'var(--font-lato), Lato, system-ui, sans-serif',
                  letterSpacing: '1px',
                  minWidth: '24px',
                }}
              >
                {step.num}
              </span>
              <p
                style={{ fontSize: '15px', lineHeight: 1.75, fontFamily: face }}
                className="text-[#3C4A5C] dark:text-[#B6C4D6]"
              >
                {th ? step.th : step.en}
              </p>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
