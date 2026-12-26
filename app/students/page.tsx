/**
 * /students — Student recruitment landing page
 *
 * Opened from:
 *  - Teacher LINE forwards (showing a rich card from OG meta)
 *  - Printed QR codes (?src=school)
 *  - Social media links (?src=line | fb | tiktok)
 *
 * The page captures ?src= and stores it in localStorage so the signup
 * flow can write it to profiles.acquisition_source.
 */

import type { Metadata } from 'next'
import { SHARE_IMAGE } from '@/lib/social/shareImage'
import StudentsLanding from './StudentsLanding'

// ── Open Graph + Twitter metadata ─────────────────────────────────────────────
// A page that sets openGraph replaces the site-wide block, image included, so the
// main share image is named here.

const SITE_URL = 'https://tundee.org'

export const metadata: Metadata = {
  title: 'ทุนดี — ค้นพบทุนการศึกษาที่น้องมีสิทธิ์ | TunDee',
  description:
    'เช็กฟรีใน 2 นาที ว่าน้องมีสิทธิ์ทุนไหนบ้าง ระบบจับคู่ทุนการศึกษาส่วนตัวสำหรับนักเรียนไทย รวบรวมจากหลายแหล่ง โปรดตรวจสอบรายละเอียดกับผู้ให้ทุนก่อนสมัคร',
  metadataBase: new URL(SITE_URL),
  openGraph: {
    type:        'website',
    url:         `${SITE_URL}/students`,
    title:       'ทุนดี — ค้นพบทุนการศึกษาที่น้องมีสิทธิ์',
    description: 'เช็กฟรีใน 2 นาที ว่าน้องมีสิทธิ์ทุนไหนบ้าง • ฟรีสำหรับนักเรียนเสมอ • รวบรวมจากหลายแหล่ง โปรดตรวจสอบรายละเอียดกับผู้ให้ทุนก่อนสมัคร',
    siteName:    'TunDee ทุนดี',
    locale:      'th_TH',
    images:      [SHARE_IMAGE],
  },
  twitter: {
    card:        'summary_large_image',
    title:       'ทุนดี — ค้นพบทุนการศึกษาที่น้องมีสิทธิ์',
    description: 'เช็กฟรีใน 2 นาที ว่าน้องมีสิทธิ์ทุนไหนบ้าง',
    images:      [SHARE_IMAGE.url],
  },
  alternates: {
    canonical: `${SITE_URL}/students`,
  },
}

// ── Page ─────────────────────────────────────────────────────────────────────
// searchParams are passed to the client component which persists ?src
export default function StudentsPage({
  searchParams,
}: {
  searchParams: { src?: string }
}) {
  const src = typeof searchParams.src === 'string' ? searchParams.src : 'direct'
  return <StudentsLanding src={src} />
}
