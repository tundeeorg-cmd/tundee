'use client';

/**
 * Preview result cards for /start.
 *
 * The matches render as real, complete cards — name, funder, award, deadline and
 * the recommender's own Thai "why you match" sentence. Nothing is blurred, covered
 * or withheld: the rest of the list is one tap away, with no account. What an
 * account adds (LINE reminders before a deadline, a saved list) is what the ask at
 * the end offers, because that is the only part that genuinely needs one.
 *
 * Thai-only by design: /start serves cold Thai ad traffic and has no language
 * toggle (unlike the main app, which is bilingual).
 */

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Link from 'next/link';
import { formatUserDate } from '@/lib/formatDate';
import AutoExtractedNote from '@/components/scholarships/AutoExtractedNote';
import { getDeadlineInfo } from '@/lib/deadline';
import { trackMatcherCompleted, trackPreviewResults } from '@/lib/adTracking';
import { WhyFreeCondensed } from '@/components/trust/WhyTunDeeIsFree';
import TrustStrip from '@/components/trust/TrustStrip';
import { logFunnelEvent } from '@/lib/research/funnel';
import type { PreviewMatchCard, PreviewResponse } from '@/lib/preview/types';
import LineQuickStart from '@/components/start/LineQuickStart';
import SignInSheet from '@/components/auth/SignInSheet';
import TrackButton from '@/components/TrackButton';
import { createClient } from '@/lib/supabase/client';

/** What a signed-in student sees instead of the sign-up prompts. */
export const SIGNED_IN_COPY = {
  sticky: 'ดูทุนที่บันทึกไว้ →',
  note:   'คุณเข้าสู่ระบบแล้ว กด 🔖 บันทึก บนทุนที่สนใจ แล้วเราจะเตือนก่อนปิดรับ',
} as const;

/** The sticky phone button and the sheet it opens. */
export const STICKY_SHEET_COPY = {
  title: 'สมัครเพื่อรับแจ้งเตือนก่อนปิดรับ',
  sub:   'ฟรี 100% · ไม่มีโฆษณา · ใช้เวลา 10 วินาที',
  email: 'สมัครด้วยอีเมล',
} as const;

const th = { fontFamily: "'Sarabun', system-ui, sans-serif" } as const;

const AWARD_TIER_TH: Record<string, string> = {
  full_ride:    'ทุนเต็มจำนวน (ค่าเรียน+ค่าครองชีพ)',
  full_tuition: 'ค่าเล่าเรียนเต็มจำนวน',
  large:        'ทุนขนาดใหญ่ (≥100,000 บาท)',
  medium:       'ทุนขนาดกลาง (20,000–100,000 บาท)',
  small:        'ทุนขนาดเล็ก (ต่ำกว่า 20,000 บาท)',
  stipend_only: 'ค่าครองชีพ/เบี้ยเลี้ยง',
};

function awardLabel(card: PreviewMatchCard): string {
  if (card.award_tier && AWARD_TIER_TH[card.award_tier]) return AWARD_TIER_TH[card.award_tier];
  if (card.award_amount) {
    const n = Number(card.award_amount);
    if (Number.isFinite(n) && n > 0) return `${n.toLocaleString('th-TH')} บาท`;
  }
  return 'ดูรายละเอียดในประกาศ';
}

function deadlineLabel(card: PreviewMatchCard): string {
  if (card.deadline_is_rolling) return 'รับสมัครต่อเนื่อง';
  if (!card.deadline_date) return 'ตรวจสอบเว็บไซต์';
  const info = getDeadlineInfo(card.deadline_date);
  return `${formatUserDate(card.deadline_date, 'th')} · ${info.label}`;
}

// ── One real card ─────────────────────────────────────────────────────────────

function MatchCard({ card, onApply }: { card: PreviewMatchCard; onApply: (c: PreviewMatchCard) => void }) {
  return (
    <div className="h-full flex flex-col bg-white dark:bg-[#0A1628] border border-[#E8ECF2] dark:border-[#1A2E4A] rounded-2xl p-5 text-left">
      <p className="font-bold text-[#0A2342] dark:text-[#E8EDF5] leading-snug" style={{ ...th, fontSize: '1rem' }}>
        {card.name}
      </p>
      {card.funder && (
        <p className="text-muted text-sm mt-1" style={th}>
          {card.funder}
        </p>
      )}

      <div className="mt-3 flex flex-col gap-1.5">
        <div className="flex items-baseline gap-2">
          <span className="text-xs text-subtle shrink-0" style={th}>มูลค่าทุน</span>
          <span className="text-sm font-semibold text-[#0A2342] dark:text-[#E8EDF5]" style={th}>
            {awardLabel(card)}
          </span>
        </div>
        <div className="flex items-baseline gap-2">
          <span className="text-xs text-subtle shrink-0" style={th}>ปิดรับสมัคร</span>
          <span className="text-sm font-semibold text-[#0A2342] dark:text-[#E8EDF5]" style={th}>
            {deadlineLabel(card)}
          </span>
        </div>
      </div>

      {card.auto_extracted && <AutoExtractedNote lang="th" className="mt-3" />}

      {/* mt-auto: in the two-column grid the why-box and buttons line up at the bottom. */}
      <div className="mt-auto pt-3" />
      <div className="bg-[#EBF2FF] dark:bg-[#0D1F35] rounded-xl px-4 py-3">
        <p className="text-xs font-semibold text-[#1B3A6B] dark:text-[#8FB4FF] mb-1" style={th}>
          ทำไมคุณถึงเหมาะกับทุนนี้
        </p>
        <p className="text-sm text-[#1B3A6B] dark:text-[#8FB4FF] leading-relaxed" style={th}>
          {card.explanation}
        </p>
      </div>

      {/* The card is only a real card if it can be acted on. Anonymous visitors get the
          working link — the proof that these scholarships exist is the point of the
          whole preview, and a dead card proves nothing. */}
      {/* Save next to the funder link: the results are a student's best matches, and
          saving one is the most natural reason to sign up. A guest's tap opens the
          sign-in sheet and the scholarship is saved after sign-in (TrackButton). */}
      <div className="mt-3 flex items-stretch gap-2">
        <TrackButton scholarshipId={card.scholarship_id} scholarshipName={card.name} size="md" className="min-h-[48px]" />
        {card.apply_url && (
          <a
            href={card.apply_url}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => onApply(card)}
            style={th}
            className="flex-[1.4] flex items-center justify-center gap-1.5 min-h-[48px] rounded-xl border-2 border-[#1B3A6B] dark:border-[#8FB4FF] text-[#1B3A6B] dark:text-[#8FB4FF] font-bold text-sm active:opacity-90"
          >
            ไปที่เว็บไซต์ทุน
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5}
                    d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14" />
            </svg>
          </a>
        )}
      </div>
    </div>
  );
}

// ── Results block ─────────────────────────────────────────────────────────────

/** The in-place pager. Loads the next page of the SAME arm-ranked list. */
export const LOAD_MORE_LABEL = 'ดูเพิ่มอีก 10 ทุน';

export default function PreviewResults({
  results,
  signupHref,
  onReset,
  registeredCount,
  scholarshipCount,
  funderCount,
  onLoadMore,
  loadingMore = false,
  loadMoreFailed = false,
  onApplyClick,
}: {
  results: PreviewResponse;
  signupHref: string;
  onReset: () => void;
  /** Appends the next ten of the same ranked list. Absent = no pager. */
  onLoadMore?: () => void;
  loadingMore?: boolean;
  loadMoreFailed?: boolean;
  /**
   * Records the click as an outcome (POST /api/apply-click, keepalive). The server
   * binds it to the visitor's anonymous assignment, if any; the page sends only the
   * scholarship id. Called synchronously in the click handler, before the funder's
   * page opens.
   */
  onApplyClick?: (scholarshipId: string) => void;
  /** Rounded signup count for the social-proof line; null hides it entirely. */
  registeredCount: number | null;
  /** Live catalogue counts for the trust strip. Null drops that segment. */
  scholarshipCount: number | null;
  funderCount: number | null;
}) {
  const tracked = useRef(false);

  // Ad-pixel conversion signal: the visitor reached real value before signup.
  // content_ids are the scholarships actually shown, so Meta can build
  // audiences around the specific opportunities that convert.
  useEffect(() => {
    if (tracked.current) return;
    tracked.current = true;
    trackPreviewResults(results.total, results.preview.map(c => c.scholarship_id));
    // Personalized + Lead (once per session) — the visitor answered the
    // matcher's questions and is now looking at real matched scholarships.
    // The sessionStorage guards in lib/adTracking.ts decide "once per session";
    // this ref only stops a same-mount re-render from calling it twice.
    trackMatcherCompleted(results.total, results.preview.map(c => c.scholarship_id));

    // results_viewed — the funnel step where the visitor has actually SEEN
    // value. total and locked_count are recorded so the gate can be evaluated
    // against what was really on screen, not what we assume was.
    logFunnelEvent({
      eventType: 'results_viewed',
      context: {
        total:        results.total,
        shown:        results.preview.length,
        locked_count: results.lockedCount,
        broadened:    results.broadened,
      },
    });
  }, [results]);

  // The broadened list is everything there is; otherwise more of the same ranked list.
  const hasMore = results.lockedCount > 0 && !results.broadened;

  // The results replace the form, but the scroll position stayed where the submit
  // button was: on a phone the visitor landed partway down the first card. Bring the
  // heading to the top and give it focus, so screen readers announce the results too.
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  useEffect(() => {
    const h = headingRef.current;
    if (!h) return;
    h.scrollIntoView({ block: 'start', behavior: 'smooth' });
    h.focus({ preventScroll: true });
  }, []);

  // The portal below needs document.body, which does not exist during SSR.
  const [mounted, setMounted] = useState(false);
  useEffect(() => { setMounted(true); }, []);
  const [sheetOpen, setSheetOpen] = useState(false);

  // A signed-in student was still asked to sign up here (seen on a phone, 15 Nov
  // 2026) and signed in a second time. Asked once; until the answer arrives the
  // guest prompts show, because nearly everyone on these results is a guest.
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  // "ดูทุนที่บันทึกไว้ →" leads to an empty tracker when nothing is saved: only shown from 1.
  const [savedCount, setSavedCount] = useState(0);
  useEffect(() => {
    let cancelled = false;
    const supabase = createClient();
    supabase.auth.getUser()
      .then(async ({ data }) => {
        if (cancelled) return;
        setSignedIn(!!data.user);
        if (!data.user) return;
        const { count } = await supabase
          .from('tracked_scholarship')
          .select('scholarship_id', { count: 'exact', head: true })
          .eq('user_id', data.user.id);
        if (!cancelled) setSavedCount(count ?? 0);
      })
      .catch(() => { if (!cancelled) setSignedIn(false); });
    return () => { cancelled = true; };
  }, []);

  // The phone bar: the sign-up ask for a guest; for a signed-in student, a way to the
  // saved list only once there is something in it. Never for an unknown state.
  const showStickyBar = signedIn === false || (signedIn === true && savedCount > 0);

  /** A visitor clicking through to a funder. Recorded as the outcome, logged, never blocked. */
  function handleApply(card: PreviewMatchCard) {
    // The primary outcome first (PREREG §6.1): keepalive fetch, fired before the new tab opens.
    onApplyClick?.(card.scholarship_id);
    logFunnelEvent({
      eventType:     'click_apply',
      scholarshipId: card.scholarship_id,
      context:       { source: 'preview_card', logged_in: false },
    });
  }

  // What an account actually adds. Looking at scholarships needs none.
  const GATE_BULLETS = [
    'แจ้งเตือนทาง LINE ก่อนทุนปิดรับ ไม่พลาดแน่นอน',
    'บันทึกทุนที่สนใจไว้ดูทีหลัง',
    'ติดตามสถานะการสมัครของแต่ละทุน',
  ];

  return (
    <div className="text-left">
      <div className="text-center mb-5">
        <h2
          id="start-results-heading"
          ref={headingRef}
          tabIndex={-1}
          className="font-bold text-[#0A2342] dark:text-[#E8EDF5] scroll-mt-4 focus:outline-none"
          style={{ ...th, fontSize: 'clamp(1.15rem, 5vw, 1.4rem)' }}
        >
          {/* The broadened branch keeps its own wording: these are near-misses, and
              claiming "you are eligible for N" over them would be false. */}
          {results.broadened
            ? 'ยังไม่มีทุนที่ตรงเป๊ะ แต่เรามีทุนที่น่าสนใจให้คุณ'
            : `เจอ ${results.total} ทุนที่คุณมีสิทธิ์สมัคร 🎓`}
        </h2>
        <p className="text-sm text-muted mt-1.5" style={th}>
          {results.broadened
            ? 'ลองดูทุนเหล่านี้ก่อน — หลายทุนผ่อนปรนเรื่องเกรด และมีทุนใหม่เพิ่มเข้ามาทุกสัปดาห์'
            : 'รวบรวมจากหลายแหล่ง โปรดตรวจสอบรายละเอียดกับผู้ให้ทุนก่อนสมัคร'}
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 items-stretch">
        {results.preview.map((card) => (
          <MatchCard key={card.scholarship_id} card={card} onApply={handleApply} />
        ))}
      </div>

      {/* More of the SAME ranked list, in place. It used to link to /scholarships,
          which is not the arm-ranked list: clicks there had no rank and no arm. The
          link stays, once, at the very bottom. */}
      {hasMore && onLoadMore && (
        <div className="mt-4 text-center">
          <p className="mb-2 text-sm text-[#0A2342] dark:text-[#E8EDF5]" style={th}>
            ยังมีอีก {results.lockedCount.toLocaleString('th-TH')} ทุนที่คุณมีสิทธิ์
          </p>
          <button
            type="button"
            onClick={onLoadMore}
            disabled={loadingMore}
            style={th}
            className="w-full min-h-[52px] rounded-xl border-2 border-[#1B3A6B] dark:border-[#8FB4FF] text-[#1B3A6B] dark:text-[#8FB4FF] font-bold text-sm active:opacity-90 disabled:opacity-60"
          >
            {loadingMore ? 'กำลังโหลด…' : LOAD_MORE_LABEL}
          </button>
          {loadMoreFailed && (
            <p className="mt-2 text-xs text-red-600 dark:text-red-400" style={th} role="alert">
              โหลดไม่สำเร็จ กรุณาลองอีกครั้ง
            </p>
          )}
        </div>
      )}

      {/* Sticky CTA, phones only.
          Ten full cards put the inline CTA several screens down on a
          375px viewport, and this traffic is almost entirely small-phone; the brief
          requires the primary action stay reachable without pinch-zoom.

          Portalled to <body> deliberately. /start's root wrapper computes a
          `transform: matrix(1,0,0,1,0,0)` — an identity transform, but any transform
          other than `none` makes an element the containing block for its `fixed`
          descendants, so an in-tree bar positioned itself against the page instead of
          the viewport and landed 4,700px down, further away than the button it was
          meant to replace. The portal is immune to whatever the wrapper does next. */}
      {mounted && showStickyBar && createPortal(
        <div className="sm:hidden fixed inset-x-0 bottom-0 z-40 px-4 pb-[max(12px,env(safe-area-inset-bottom))] pt-3 bg-gradient-to-t from-[#F5F7FA] via-[#F5F7FA] to-transparent dark:from-[#07111F] dark:via-[#07111F]">
          {/* Opens the sign-in sheet rather than navigating to /auth: until 15 Nov
              2026 this button left the page while the box below signed in on it, so
              the same screen asked two different ways. */}
          {signedIn ? (
            <Link
              href="/tracker"
              style={th}
              className="block w-full text-center bg-[#1B3A6B] text-white py-3.5 px-6 rounded-2xl font-bold text-base active:opacity-90 shadow-lg shadow-[#0A2342]/15"
            >
              {SIGNED_IN_COPY.sticky}
            </Link>
          ) : (
            <button
              type="button"
              onClick={() => setSheetOpen(true)}
              style={th}
              className="block w-full text-center bg-[#1B3A6B] text-white py-3.5 px-6 rounded-2xl font-bold text-base active:opacity-90 shadow-lg shadow-[#0A2342]/15"
            >
              {STICKY_SHEET_COPY.title}
            </button>
          )}
        </div>,
        document.body,
      )}
      {sheetOpen && (
        <SignInSheet
          title={STICKY_SHEET_COPY.title}
          sub={STICKY_SHEET_COPY.sub}
          signupHref={signupHref}
          surface="start_sticky"
          emailLabel={STICKY_SHEET_COPY.email}
          onClose={() => setSheetOpen(false)}
        />
      )}

      {/* Clears the sticky bar: its spacer is now at the very end of the results
          (it used to stand here, leaving an 80 px gap above the sign-up box). */}
      <div className="mt-4">
        {/* With three or fewer matches there is nothing behind the gate, so the ask is
            reframed around the reminder rather than around locked cards. This block used
            to be hidden entirely when nothing was locked, so those visitors reached the
            end of their results and were never asked to sign up at all. */}
        {/* Waits for the answer: mounting the guest block logs login_method_shown, so
            showing it to a signed-in student for a moment counted them as a sign-in
            prompt view. It is ten cards down, so nobody waits on it. */}
        {signedIn === true ? (
          <div className="rounded-2xl border border-[#E8ECF2] dark:border-[#1A2E4A] bg-white dark:bg-[#0A1628] p-4 text-center">
            <p className="text-sm text-[#0A2342] dark:text-[#E8EDF5]" style={{ ...th, lineHeight: 1.8 }}>
              {SIGNED_IN_COPY.note}
            </p>
            <Link href="/tracker" className="mt-2 inline-block font-bold text-sm text-[#1B3A6B] dark:text-[#8FB4FF] underline" style={th}>
              {SIGNED_IN_COPY.sticky}
            </Link>
          </div>
        ) : signedIn === false ? (
          <>
          <p className="text-center font-bold text-[#0A2342] dark:text-[#E8EDF5] mb-3" style={{ ...th, fontSize: '1rem' }}>
            รับแจ้งเตือนก่อนวันปิดรับ — ฟรี
          </p>

          <ul className="flex flex-col gap-2 mb-4">
            {GATE_BULLETS.map((bullet) => (
              <li key={bullet} className="flex items-start gap-2.5 text-sm text-[#0A2342] dark:text-[#E8EDF5]" style={th}>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                     className="mt-0.5 shrink-0 text-[#1B3A6B] dark:text-[#8FB4FF]" aria-hidden="true">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
                </svg>
                {bullet}
              </li>
            ))}
          </ul>

          {/* LINE first, right here: no /auth page load in between, which inside
              a webview is a step people drop at. Email stays one tap below.
              Inside Facebook / Instagram the order flips and the email code is typed
              on this page (LineQuickStart renders it and drops the link below). */}
          <LineQuickStart
            signupHref={signupHref}
            fallback={
              <>
                <p className="text-center text-xs text-subtle mb-3" style={th}>
                  หรือสมัครด้วยอีเมล
                </p>

                <Link
                  href={signupHref}
                  style={th}
                  className="block w-full text-center bg-[#1B3A6B] hover:bg-[#2E5FA3] text-white py-4 px-8 rounded-2xl font-bold text-base transition-colors active:opacity-90"
                >
                  สมัครเพื่อรับแจ้งเตือนก่อนปิดรับ
                </Link>
              </>
            }
          />
          <p className="mt-3 text-center text-xs text-subtle" style={th}>
            ใช้เวลา 10 วินาที · ฟรี 100% · ไม่มีโฆษณา
          </p>
          {registeredCount !== null && (
            <p className="mt-2 text-center text-xs text-muted" style={th}>
              นักเรียน {registeredCount.toLocaleString('th-TH')}+ คนใช้ TunDee หาทุนแล้ว
            </p>
          )}
          </>
        ) : null}
        {/* The scam question, answered where it is actually being asked.
            A visitor at this point has seen real matched scholarships and is deciding
            whether to hand over their details; "free" is the part that reads as a
            warning sign in this market, so the three lines that say what TunDee takes
            sit directly under the button rather than on a page nobody clicks through to.
            Note this space is usually empty: the social-proof line above renders only
            above lib/social/userCount MIN_DISPLAYABLE, which the real count is far
            below. */}
        {/* Scale first, then what it costs them: the two halves of "is this real". */}
        <TrustStrip
          scholarships={scholarshipCount}
          funders={funderCount}
          lang="th"
          className="mt-3 text-center"
        />

        <WhyFreeCondensed className="mt-4 pt-4 border-t border-[#E8ECF2] dark:border-[#1A2E4A]" />

        <button
          type="button"
          onClick={onReset}
          data-testid="results-reset"
          className="mt-3 w-full text-center text-xs text-subtle hover:text-[#1B3A6B] dark:hover:text-[#8FB4FF] transition-colors underline"
          style={th}
        >
          แก้ไขข้อมูลของฉัน
        </button>

        {/* The one secondary way out to the full catalogue. Nothing is withheld. */}
        <p className="mt-2 text-center text-xs" style={th}>
          <Link href="/scholarships?from=preview" data-testid="results-all-link" className="text-subtle underline">
            ดูทุนทั้งหมดในเว็บไซต์
          </Link>
        </p>
      </div>

      {/* At the very end (it used to sit between the pager and the sign-up box, an
          80 px hole on phones): clears the fixed bar and the iPhone home indicator so
          the last link is never under it. */}
      {showStickyBar && <div className="sm:hidden h-[calc(6rem+env(safe-area-inset-bottom))]" aria-hidden="true" />}
    </div>
  );
}
