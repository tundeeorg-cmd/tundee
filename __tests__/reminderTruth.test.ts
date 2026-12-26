/**
 * Reminders on /tracker say what will really happen, and an address the
 * sign-in already proved is not sent a verification email (15 Nov 2026).
 */

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { sessionProvedEmail } from '@/lib/auth/provedEmail';

const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8');

describe('sessionProvedEmail', () => {
  it('an emailed code or link proves the inbox', () => {
    expect(sessionProvedEmail([{ method: 'otp', timestamp: 1 }])).toBe(true);
    expect(sessionProvedEmail([{ method: 'magiclink', timestamp: 1 }])).toBe(true);
    expect(sessionProvedEmail(['otp'])).toBe(true);
  });

  it('password, OAuth (Google, LINE) and refreshes do not', () => {
    for (const m of ['password', 'oauth', 'token_refresh', 'sso/saml']) {
      expect(sessionProvedEmail([{ method: m, timestamp: 1 }]), m).toBe(false);
    }
  });

  it('anything malformed is "not proven"', () => {
    for (const bad of [undefined, null, 'otp', {}, [null], [{}], [{ method: 7 }]]) {
      expect(sessionProvedEmail(bad), JSON.stringify(bad)).toBe(false);
    }
  });
});

describe('POST /api/auth/verify-email', () => {
  const ROUTE = read('app/api/auth/verify-email/route.ts');
  const post = ROUTE.slice(ROUTE.indexOf('export async function POST'), ROUTE.indexOf('const CLAIM_MAX'));

  it('reads amr from verified claims, not from an unverified session', () => {
    expect(post).toContain('supabase.auth.getClaims()');
    expect(post).toContain('sessionProvedEmail(claimsData?.claims?.amr)');
  });

  it('marks the address verified and sends nothing, before any link is built', () => {
    const proved = post.indexOf('sessionProvedEmail(');
    expect(proved).toBeGreaterThan(-1);
    expect(proved).toBeLessThan(post.indexOf('createVerificationToken('));
    const branch = post.slice(proved, post.indexOf('createVerificationToken('));
    expect(branch).toContain('email_verified_at: now');
    expect(branch).toMatch(/verificationSent: false, verified: true/);
  });

  it('LINE accounts (no real address) never reach the shortcut', () => {
    expect(post.indexOf('return claimAddress(')).toBeLessThan(post.indexOf('sessionProvedEmail('));
  });
});

describe('/tracker reminder lines', () => {
  const TRACKER = read('app/tracker/page.tsx');

  it('the per-card LINE checkbox appears only when LINE is connected', () => {
    expect(TRACKER).toMatch(/\{reminders\.lineLinked && \(\s*<label[\s\S]*?ยินดีรับข้อความทาง LINE เกี่ยวกับทุนนี้/);
  });

  it('email is never promised: the page asks students to check the date themselves', () => {
    expect(TRACKER).toContain('โปรดตรวจสอบวันปิดรับสมัครด้วยตนเอง ระบบแจ้งเตือนทางอีเมลกำลังปรับปรุง');
    expect(TRACKER).toContain('Please check deadlines yourself. Email reminders are being improved.');
    expect(TRACKER).toContain('reminders={reminderChannels}');
  });

  it('a "verified" answer is recorded in the page, with no "check your inbox"', () => {
    const handler = TRACKER.slice(TRACKER.indexOf('const handleEmailReminders'), TRACKER.indexOf('const handleClaimEmail'));
    expect(handler.indexOf('body?.verified')).toBeLessThan(handler.indexOf('body?.verificationSent'));
    expect(handler).toContain('บันทึกแล้วว่าคุณสนใจรับอีเมลแจ้งเตือน');
  });
});

/** Every page and email a student can read. The tracker's LINE lines are covered above. */
const STUDENT_COPY = [
  'app/start/PreviewResults.tsx', 'app/auth/AuthForm.tsx', 'app/guide/content.ts', 'app/tracker/page.tsx',
  'app/scholarships/td/[id]/page.tsx', 'components/TdScholarshipCard.tsx', 'components/tracker/GuestSaveSheet.tsx',
  'components/tracker/PendingSaveResolver.tsx', 'lib/auth/authHeading.ts', 'lib/translations.ts', 'lib/email/authEmails.ts', 'lib/line/survey.ts',
];

describe('no reminder is promised until delivery is confirmed, by email or LINE', () => {
  it('in Thai or English', () => {
    for (const p of STUDENT_COPY) {
      // The roadmap in translations.ts is not shown on any page.
      const src = read(p).replace(/roadmap: \[[\s\S]*?\],/, '');
      expect(src, p).not.toMatch(/เราจะ(แจ้ง)?เตือน|รับ(การ)?แจ้งเตือนก่อน|เพื่อ(เริ่ม)?รับ(การ)?แจ้งเตือน|เตือนวันปิดรับ|ส่งอีเมลเตือน|จะเตือนล่วงหน้า|ส่งแจ้งเตือน 14|แจ้งเตือนทาง LINE ก่อน|ส่งการแจ้งเตือน/);
      expect(src, p).not.toMatch(/we('|\\')?(ll| will) (remind|email) you|get reminded|get a reminder|deadline reminders will|receiving reminders|reminders sent|you'll get a message|receive deadline reminders\./i);
    }
  });
});
