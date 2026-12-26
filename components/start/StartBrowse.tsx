'use client';

/**
 * /start: the matcher first, the catalogue one tap below it.
 *
 * Since 2026-11-22 the matcher is OPEN and above the fold for every visitor:
 * headline → age → questions → submit. Ad traffic used to land on a browse list
 * sorted by deadline (foreign ป.โท awards on top) and only met the questions after
 * tapping a small card; those who browsed were never randomized and produced no
 * data. The list is still here — search, chips, every open scholarship, no account
 * and nothing withheld — collapsed under "หรือดูทุนทั้งหมด" below the matcher.
 *
 * The default list is open scholarships by soonest deadline, identical for every
 * visitor. It is not personalized and not an experiment arm; the ranked list a
 * visitor gets after the matcher is a different, opt-in thing.
 */

import { CHOICE_IDLE, CHOICE_SELECTED } from '@/lib/ui/choice';
import { useCallback, useEffect, useRef, useState } from 'react';
import TdScholarshipCard from '@/components/TdScholarshipCard';
import TrustStrip from '@/components/trust/TrustStrip';
import { logFunnelEvent } from '@/lib/research/funnel';
import PreviewMatcher, { type StartAttribution } from '@/app/start/PreviewMatcher';
import type { TdScholarship } from '@/lib/tdScholarships/types';
import { DEFAULT_BROWSE_QUERY, toSearchParams } from '@/lib/tdScholarships/browseQuery';
import {
  LEVEL_CHIP, NO_FILTERS, hasActiveFilters,
  type LevelChip, type StartFilters,
} from '@/lib/scholarships/startFilter';

const th = { fontFamily: "'Sarabun', system-ui, sans-serif" } as const;

const PAGE = 12;
const SEARCH_TIMEOUT_MS = 12_000;
const SEARCH_DEBOUNCE_MS = 300;

/** The fold the catalogue sits behind, below the matcher. */
export const BROWSE_TOGGLE_LABEL = 'หรือดูทุนทั้งหมด';

const LEVEL_CHIPS: { key: LevelChip; label: string }[] = [
  { key: 'high_school',   label: 'มัธยม' },
  { key: 'undergraduate', label: 'ป.ตรี' },
  { key: 'postgraduate',  label: 'ป.โท/เอก' },
];

type SearchState = 'idle' | 'loading' | 'loading-more' | 'error';

/** The scholarship the visitor must scroll past for the page to count as "browsed". */
const BROWSED_AFTER_CARDS = 3;

/**
 * Logs a funnel step at most once per browser session (the session_id the event
 * carries is per tab). Fire-and-forget like every funnel write: a failure must
 * never reach the visitor.
 */
function logStepOnce(step: 'browsed' | 'personalize_shown', context: Record<string, unknown> = {}) {
  const key = `tundee_step_${step}`;
  try {
    if (sessionStorage.getItem(key)) return;
    sessionStorage.setItem(key, '1');
  } catch {
    // sessionStorage unavailable (private mode, some webviews): log once per mount.
  }
  logFunnelEvent({ eventType: step, context: { surface: 'start', ...context } });
}

/** Calls `onSeen` the first time the element is at least a quarter on screen. */
function useSeenOnce(ref: React.RefObject<Element | null>, onSeen: () => void) {
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) { onSeen(); io.disconnect(); }
    }, { threshold: 0.25 });
    io.observe(el);
    return () => io.disconnect();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ref]);
}

export default function StartBrowse({
  initialCards,
  listOk,
  researchConsentOffered = false,
  signedIn = false,
  attribution,
  signupHref,
  registeredCount,
  scholarshipCount,
  funderCount,
}: {
  initialCards: TdScholarship[];
  /** False when the server could not load the list: the fold then says so. */
  listOk: boolean;
  /** True only when ANON_RANDOMIZATION is on. */
  researchConsentOffered?: boolean;
  /** Had a session when /start rendered: the anonymous study is not offered. */
  signedIn?: boolean;
  /** UTMs and landing variant for the anonymous assignment's covariates. */
  attribution?: StartAttribution;
  signupHref: string;
  registeredCount: number | null;
  scholarshipCount: number | null;
  funderCount: number | null;
}) {
  const [filters, setFilters] = useState<StartFilters>(NO_FILTERS);
  /** Search and filter results so far. The server searches the whole catalogue, a page at a time. */
  const [found, setFound] = useState<{ items: TdScholarship[]; total: number }>({ items: [], total: 0 });
  const [searchState, setSearchState] = useState<SearchState>('idle');
  const searchRequest = useRef<AbortController | null>(null);
  const [shown, setShown] = useState(PAGE);
  // The matcher is always open now; the catalogue is what folds.
  const matcherOpen = true;
  const [browseOpen, setBrowseOpen] = useState(false);
  const matcherRef = useRef<HTMLDivElement | null>(null);
  const thirdCardRef = useRef<HTMLDivElement | null>(null);

  // The questions have been on screen (they are, on arrival, for nearly everyone).
  useSeenOnce(matcherRef, () => logStepOnce('personalize_shown', { placement: 'top' }));
  // Scrolled past the first three cards of the opened list.
  useSeenOnce(thirdCardRef, () => logStepOnce('browsed', { how: 'scroll' }));

  const filtering = hasActiveFilters(filters);

  /** One page of open scholarships matching the search, from offset. 0 starts a new list. */
  const search = useCallback(async (offset: number) => {
    searchRequest.current?.abort();
    const request = new AbortController();
    searchRequest.current = request;
    const timer = setTimeout(() => request.abort(), SEARCH_TIMEOUT_MS);
    setSearchState(offset ? 'loading-more' : 'loading');
    try {
      const params = toSearchParams({
        ...DEFAULT_BROWSE_QUERY,
        openOnly: true,
        q: filters.query,
        levels: filters.level ? [...LEVEL_CHIP[filters.level]] : [],
        closingSoon: filters.closingSoon,
        lowIncome: filters.lowIncome,
        offset,
      });
      const res = await fetch(`/api/scholarships/browse?${params}`, { signal: request.signal });
      if (!res.ok) throw new Error(`browse ${res.status}`);
      const page = await res.json() as { items: TdScholarship[]; total: number };
      if (searchRequest.current !== request) return;
      setFound((prev) => {
        if (!offset) return page;
        const seen = new Set(prev.items.map((s) => s.scholarship_id));
        return { items: [...prev.items, ...page.items.filter((s) => !seen.has(s.scholarship_id))], total: page.total };
      });
      setSearchState('idle');
    } catch (err) {
      if (searchRequest.current !== request) return;
      console.error('[start] search failed:', err);
      setSearchState('error');
    } finally {
      clearTimeout(timer);
    }
  }, [filters]);

  // The first paint carries one page; any filter or search asks the server.
  useEffect(() => {
    setShown(PAGE);
    searchRequest.current?.abort();
    searchRequest.current = null;
    if (!filtering) { setSearchState('idle'); return; }
    logStepOnce('browsed', { how: 'filter' });
    setSearchState('loading');
    const t = setTimeout(() => void search(0), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [filtering, search]);

  const visible = filtering ? found.items : initialCards;
  const page = visible.slice(0, shown);
  const hasMore = visible.length > shown || (filtering && found.items.length < found.total);

  function showMore() {
    if (filtering && visible.length <= shown + PAGE && found.items.length < found.total) void search(found.items.length);
    setShown((n) => n + PAGE);
  }

  /** Back up to the questions, and put focus on the first one. No modal, no focus trap. */
  function openMatcher() {
    const el = matcherRef.current;
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    el.querySelector<HTMLElement>('[data-testid="matcher-first-question"] button, button, select')?.focus({ preventScroll: true });
  }

  function toggleBrowse() {
    setBrowseOpen((open) => {
      if (!open) logStepOnce('browsed', { how: 'open_list' });
      return !open;
    });
  }

  const chip = (active: boolean) =>
    `shrink-0 min-h-[40px] px-4 rounded-full border-2 text-sm font-semibold transition-colors ${
      active
        ? CHOICE_SELECTED
        : CHOICE_IDLE
    }`;

  return (
    <div className="max-w-[560px] md:max-w-[640px] lg:max-w-[720px] mx-auto text-left">
      {/* The matcher, open, first. */}
      {matcherOpen && (
        <div ref={matcherRef} id="tundee-matcher-inline" className="scroll-mt-4">
          <PreviewMatcher
            signupHref={signupHref}
            registeredCount={registeredCount}
            scholarshipCount={scholarshipCount}
            funderCount={funderCount}
            researchConsentOffered={researchConsentOffered}
          signedIn={signedIn}
            attribution={attribution}
          />
        </div>
      )}

      {/* The catalogue, folded below. */}
      <div className="mt-8 border-t border-[#E8ECF2] dark:border-[#1A2E4A] pt-4">
        <button
          type="button"
          onClick={toggleBrowse}
          aria-expanded={browseOpen}
          aria-controls="start-browse"
          style={th}
          className="w-full min-h-[48px] flex items-center justify-center gap-2 text-sm font-semibold text-[#1B3A6B] dark:text-[#8FB4FF]"
        >
          {BROWSE_TOGGLE_LABEL}
          <svg className={`w-4 h-4 transition-transform ${browseOpen ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
          </svg>
        </button>
      </div>

      {browseOpen && (
      <div id="start-browse" className="mt-3">
      <TrustStrip scholarships={scholarshipCount} funders={funderCount} lang="th" className="mb-4 text-center" />

      {/* Search — 16px so iOS does not zoom the page on focus. */}
      <label htmlFor="start-search" className="sr-only">ค้นหาทุน</label>
      <input
        id="start-search"
        type="search"
        inputMode="search"
        value={filters.query}
        onChange={(e) => setFilters((f) => ({ ...f, query: e.target.value }))}
        placeholder="ค้นหาชื่อทุน หรือผู้ให้ทุน"
        style={{ ...th, fontSize: '16px' }}
        className="w-full min-h-[52px] border-2 border-[#E8ECF2] dark:border-[#1A2E4A] rounded-xl px-4 text-[#0A2342] dark:text-[#E8EDF5] bg-white dark:bg-[#0D1F35] placeholder-[#A8B2C0] focus:outline-none focus:border-[#1B3A6B] transition-colors"
      />

      {/* One-tap chips. The province question lives in the matcher, which knows
          which provinces a scholarship really accepts; a text chip would guess. */}
      {/* Phones: one scrolling row, no scrollbar track, a fade at the right edge to say
          there is more. md and up: the chips wrap, there is room. */}
      <div className="relative mt-3">
      <div className="flex gap-2 overflow-x-auto no-scrollbar pb-1 pr-6 md:pr-0 md:flex-wrap md:overflow-visible" role="group" aria-label="กรองทุน">
        {LEVEL_CHIPS.map((c) => (
          <button
            key={c.key}
            type="button"
            aria-pressed={filters.level === c.key}
            onClick={() => setFilters((f) => ({ ...f, level: f.level === c.key ? null : c.key }))}
            style={th}
            className={chip(filters.level === c.key)}
          >
            {c.label}
          </button>
        ))}
        <button
          type="button"
          aria-pressed={filters.closingSoon}
          onClick={() => setFilters((f) => ({ ...f, closingSoon: !f.closingSoon }))}
          style={th}
          className={chip(filters.closingSoon)}
        >
          ใกล้ปิดรับ
        </button>
        <button
          type="button"
          aria-pressed={filters.lowIncome}
          onClick={() => setFilters((f) => ({ ...f, lowIncome: !f.lowIncome }))}
          style={th}
          className={chip(filters.lowIncome)}
        >
          รายได้น้อย
        </button>
        <button type="button" onClick={openMatcher} style={th} className={chip(false)}>
          จังหวัดของฉัน
        </button>
      </div>
      <div aria-hidden="true" className="md:hidden pointer-events-none absolute right-0 top-0 bottom-1 w-8 bg-gradient-to-l from-[#F5F7FA] dark:from-[#07111F] to-transparent" />
      </div>

      {/* The list. */}
      <div className="mt-5">
        {!listOk && !filtering ? (
          <p className="text-sm text-center text-muted" style={th}>
            ยังโหลดรายการทุนไม่ได้ในตอนนี้ — ตอบ 4 ข้อด้านบนเพื่อดูทุนที่ตรงกับคุณได้เลย
          </p>
        ) : filtering && searchState === 'loading' ? (
          <p className="text-sm text-center text-muted py-6" style={th} role="status">
            กำลังค้นหา…
          </p>
        ) : filtering && searchState === 'error' ? (
          <div className="text-center py-6">
            <p className="text-sm text-muted mb-3" style={th} role="alert">
              ค้นหาไม่สำเร็จ กรุณาตรวจสอบอินเทอร์เน็ตแล้วลองใหม่
            </p>
            <button type="button" onClick={() => void search(0)}
                    style={th} className="min-h-[44px] px-6 rounded-xl bg-[#1B3A6B] text-white font-bold text-sm">
              ลองอีกครั้ง
            </button>
          </div>
        ) : page.length === 0 ? (
          <div className="text-center py-6">
            <p className="text-sm text-muted mb-3" style={th}>
              ไม่พบทุนที่ตรงกับคำค้นนี้
            </p>
            <button type="button" onClick={() => setFilters(NO_FILTERS)} style={th}
                    className="min-h-[44px] px-6 rounded-xl border-2 border-[#1B3A6B] text-[#1B3A6B] dark:text-[#8FB4FF] dark:border-[#8FB4FF] font-bold text-sm">
              ล้างตัวกรอง
            </button>
          </div>
        ) : (
          <>
            <p className="text-xs text-muted mb-3" style={th}>
              {filtering
                ? `พบ ${found.total.toLocaleString('th-TH')} ทุน`
                : 'ทุนที่เปิดรับอยู่ เรียงตามวันปิดรับที่ใกล้ที่สุด'}
            </p>
            <div className="flex flex-col gap-4">
              {page.map((s, i) => (
                <div key={s.scholarship_id} ref={i === BROWSED_AFTER_CARDS - 1 ? thirdCardRef : undefined}>
                  <TdScholarshipCard scholarship={s} userId={null} variant={null} />
                </div>
              ))}
            </div>
            {hasMore && (
              <button
                type="button"
                disabled={searchState === 'loading-more'}
                onClick={showMore}
                style={th}
                className="mt-4 w-full min-h-[52px] rounded-xl border-2 border-[#1B3A6B] dark:border-[#8FB4FF] text-[#1B3A6B] dark:text-[#8FB4FF] font-bold text-sm"
              >
                {searchState === 'loading-more' ? 'กำลังโหลด…' : 'ดูทุนเพิ่ม'}
              </button>
            )}
            {!filtering && initialCards.length <= shown && (
              <a href="/scholarships" style={th}
                 className="mt-4 block text-center text-sm font-semibold text-[#1B3A6B] dark:text-[#8FB4FF] underline">
                ดูทุนทั้งหมดที่เปิดรับ
              </a>
            )}
          </>
        )}
      </div>
      </div>
      )}
    </div>
  );
}
