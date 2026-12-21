'use client';

/**
 * /admin TunDee Admin Dashboard
 *
 * Tab 1 📋 Scholarships: manage active/inactive scholarships
 * Tab 2 ➕ Add New:     add a scholarship to the DB
 * Tab 3 📊 Analytics:   user stats, trend chart, province distribution
 *
 * Access guard: NEXT_PUBLIC_ADMIN_EMAIL env var.
 * Non-admins are redirected to / instantly.
 *
 * Analytics data requires admin_views.sql to be run in Supabase first.
 */

import { useEffect, useState, useCallback } from 'react';
import { isPubliclyDisplayed } from '@/lib/scholarships/publicRule';
import { useRouter } from 'next/navigation';
import {
  OUTCOME_STATUSES, STATUS_LABELS, SOURCE_LABELS, formatAwardRate,
  type AwardRow, type AwardStats, type OutcomeStatus,
} from '@/lib/admin/awards';
import { PROVINCES, regionLabel } from '@/lib/studentProfile';
import {
  LineChart, Line, XAxis, YAxis, CartesianGrid,
  Tooltip, ResponsiveContainer, Legend,
} from 'recharts';
import { createClient } from '@/lib/supabase/client';
import RecruitmentProgress from '@/components/admin/RecruitmentProgress';
import type { Scholarship, FunderType, AmountType } from '@/lib/types';
import { parseImportFile, type ImportParseResult, type ParsedRow, type ConflictResolution } from '@/lib/admin/importEngine';
import { executeImport, type ImportProgress } from '@/lib/admin/importActions';
import { checkDeleteSafe } from '@/lib/admin/deleteProtection';
import { parseTdImportFile } from '@/lib/tdScholarships/importEngine';
import { makeBatches, runImportBatches, mergeRetry, importOutcome, type ImportTotals } from '@/lib/tdScholarships/importBatches';
import type { TdImportReport, TdImportRow, TdScholarship } from '@/lib/tdScholarships/types';

// ── CHANGE THIS to match NEXT_PUBLIC_ADMIN_EMAIL in your .env.local ──────────
// If NEXT_PUBLIC_ADMIN_EMAIL is set as an env var this is used as fallback.
// The primary guard uses the env var. Add more emails if needed.
const ADMIN_EMAILS: string[] = [
  process.env.NEXT_PUBLIC_ADMIN_EMAIL ?? '',
  // 'second-admin@example.com',   // add more admin emails here
].filter(Boolean);

// ── Province names lookup ─────────────────────────────────────────────────────
const PROVINCE_NAMES: Record<string, string> = {
  กรุงเทพมหานคร: 'กรุงเทพฯ', เชียงใหม่: 'เชียงใหม่', ขอนแก่น: 'ขอนแก่น',
  นครราชสีมา: 'นครราชสีมา', สุราษฎร์ธานี: 'สุราษฎร์ฯ', สงขลา: 'สงขลา',
  อุดรธานี: 'อุดรธานี', สุรินทร์: 'สุรินทร์', ชลบุรี: 'ชลบุรี',
  ภูเก็ต: 'ภูเก็ต', เชียงราย: 'เชียงราย', อุบลราชธานี: 'อุบลราชธานี',
  นครศรีธรรมราช: 'นครศรีธรรมราช', สกลนคร: 'สกลนคร', บุรีรัมย์: 'บุรีรัมย์',
};

function provinceName(id: string): string {
  return PROVINCE_NAMES[id] ?? id;
}

// ── Types ─────────────────────────────────────────────────────────────────────

// Extensions and MIME types both: macOS pickers match on the file's type (UTI), and
// with extensions alone an .xlsx could show greyed out and unselectable.
const SPREADSHEET_ACCEPT = [
  '.xlsx', '.xls', '.csv',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-excel',
  'text/csv',
].join(',');

type Tab = 'list' | 'add' | 'analytics' | 'import' | 'td-list' | 'td-import' | 'awards' | 'recruitment';

const OUTCOME_PILL: Record<string, string> = {
  awarded:     'bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400',
  applied:     'bg-indigo-100 text-indigo-700 dark:bg-indigo-900/30 dark:text-indigo-400',
  waiting:     'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400',
  rejected:    'bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400',
  not_applied: 'bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-400',
  unknown:     'bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400',
};

const REGIONS = ['Bangkok', 'Central', 'North', 'Northeast', 'South', 'East', 'West'] as const;

const EMPTY_OUTCOME_FORM = {
  user_id: '', scholarship_id: '', status: 'awarded' as OutcomeStatus,
  amount_thb: '', note: '',
};
type ImportUIState = 'upload' | 'preview' | 'importing' | 'done';
type SortField = 'created_at' | 'amount_thb' | 'name_th';
type Range = '7' | '30' | '90' | '365';

interface SummaryStats {
  total_users:       number;
  new_users_7d:      number;
  new_users_30d:     number;
  active_today:      number;
  active_7d:         number;
  active_30d:        number;
  total_saves:       number;
  in_progress:       number;
  submitted:         number;
  won:               number;
  active_scholarships: number;
  profiles_complete: number;
  welfare_card_users: number;
}

interface TrendPoint {
  day: string;
  new_users: number;
  active_users: number;
}

interface TopScholarship {
  id: string;
  name_th: string;
  name_en: string | null;
  funder_name_th: string | null;
  amount_thb: number | null;
  is_active: boolean;
  total_saves: number;
  in_progress: number;
  submitted: number;
  won: number;
}

interface ProvinceRow {
  province: string;
  user_count: number;
  percentage: number;
}

interface RecentProfile {
  id: string;
  display_name: string | null;
  province: string | null;
  gpa: string | null;
  welfare_card: boolean | null;
  created_at: string;
}

// ── Helpers ───────────────────────────────────────────────────────────────────

const FUNDER_TYPES: FunderType[] = ['government', 'corporate', 'foundation', 'royal', 'university'];
const AMOUNT_TYPES: AmountType[] = ['annual', 'monthly', 'once', 'full'];

const EMPTY_FORM = {
  name_th: '',            name_en: '',
  funder_name_th: '',     funder_name_en: '',
  funder_type: 'government' as FunderType,
  amount_thb: '',         amount_type: 'annual' as AmountType,
  min_gpa: '',            max_income_thb: '',
  field_of_study: '',     province_restriction: '',
  welfare_card_priority: false,
  deadline_date: '',      application_url: '',
  documents_required: '', description_th: '',
  description_en: '',     historical_bias_score: '0.5',
  grade_levels: '',
};

const ZERO_STATS: SummaryStats = {
  total_users: 0, new_users_7d: 0, new_users_30d: 0,
  active_today: 0, active_7d: 0, active_30d: 0,
  total_saves: 0, in_progress: 0, submitted: 0, won: 0,
  active_scholarships: 0, profiles_complete: 0, welfare_card_users: 0,
};

function Spinner({ size = 5 }: { size?: number }) {
  return (
    <svg className={`animate-spin w-${size} h-${size} text-[#2E6BE6]`} fill="none" viewBox="0 0 24 24">
      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
      <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z" />
    </svg>
  );
}

function SectionHead({ children }: { children: React.ReactNode }) {
  return (
    <h2 className="text-base font-bold text-[#1D1D1F] dark:text-[#F5F5F7] mb-4"
        style={{ borderLeft: '3px solid #2E6BE6', paddingLeft: 12 }}>
      {children}
    </h2>
  );
}

function StatCard({ label, value, icon, accent = false }: {
  label: string; value: number | string; icon: string; accent?: boolean;
}) {
  return (
    <div className="bg-white dark:bg-[#1D1D1F] border border-[#E5E5EA] dark:border-[#3A3A3C] rounded-xl p-5">
      <div className="flex items-center gap-2 mb-2">
        <span className="text-xl">{icon}</span>
        <span className="text-xs text-[#6E6E73] dark:text-[#8E8E93]">{label}</span>
      </div>
      <div className={`text-3xl font-bold ${accent ? 'text-[#2E6BE6]' : 'text-[#1D1D1F] dark:text-white'}`}>
        {value}
      </div>
    </div>
  );
}

// ── Main Component ────────────────────────────────────────────────────────────

export default function AdminPage() {
  const router  = useRouter();
  const supabase = createClient();

  const [loading,    setLoading]    = useState(true);
  const [authorized, setAuthorized] = useState(false);
  const [tab,        setTab]        = useState<Tab>('td-list');

  // ── List tab ──────────────────────────────────────────────────────────────
  const [scholarships,  setScholarships]  = useState<Scholarship[]>([]);
  const [listLoading,   setListLoading]   = useState(false);
  const [sortField,     setSortField]     = useState<SortField>('created_at');
  const [filterActive,  setFilterActive]  = useState<'all' | 'active' | 'inactive'>('all');
  const [search,        setSearch]        = useState('');
  const [togglingId,    setTogglingId]    = useState<string | null>(null);
  const [deleteCheckId,  setDeleteCheckId]  = useState<string | null>(null);
  const [deleteCheckMsg, setDeleteCheckMsg] = useState('');
  const [deleteChecking, setDeleteChecking] = useState(false);

  // ── Add tab ───────────────────────────────────────────────────────────────
  const [form,      setForm]      = useState(EMPTY_FORM);
  const [saving,    setSaving]    = useState(false);
  const [saveMsg,   setSaveMsg]   = useState('');
  const [saveError, setSaveError] = useState('');

  // ── Analytics tab ─────────────────────────────────────────────────────────
  const [statsLoading,   setStatsLoading]   = useState(false);
  const [statsError,     setStatsError]     = useState('');
  const [summary,        setSummary]        = useState<SummaryStats>(ZERO_STATS);
  const [trend,          setTrend]          = useState<TrendPoint[]>([]);
  const [trendRange,     setTrendRange]     = useState<Range>('30');
  const [topScholarships, setTopScholarships] = useState<TopScholarship[]>([]);
  const [provinces,      setProvinces]      = useState<ProvinceRow[]>([]);
  const [recentProfiles,    setRecentProfiles]    = useState<RecentProfile[]>([]);
  const [mounted,           setMounted]           = useState(false);   // hydration guard for recharts
  // Research data
  const [eventCount,        setEventCount]        = useState(0);

  // ── Awards / ผลการได้ทุน tab ───────────────────────────────────────────────
  const [awards,        setAwards]        = useState<AwardRow[]>([]);
  const [awardsLoading, setAwardsLoading] = useState(false);
  const [awardsError,   setAwardsError]   = useState('');
  const [awardStats,    setAwardStats]    = useState<AwardStats | null>(null);

  // Filters
  const [fStatus,   setFStatus]   = useState('');
  const [fProvince, setFProvince] = useState('');
  const [fRegion,   setFRegion]   = useState('');
  const [fFrom,     setFFrom]     = useState('');
  const [fTo,       setFTo]       = useState('');
  const [fSearch,   setFSearch]   = useState('');

  // Manual "Add outcome" form
  const [outcomeForm,   setOutcomeForm]   = useState(EMPTY_OUTCOME_FORM);
  const [outcomeSaving, setOutcomeSaving] = useState(false);
  const [showAddForm,   setShowAddForm]   = useState(false);

  // LINE survey trigger
  const [surveyUserId,        setSurveyUserId]        = useState('');
  const [surveyScholarshipId, setSurveyScholarshipId] = useState('');
  const [surveyForce,         setSurveyForce]         = useState(false);
  const [surveySending,       setSurveySending]       = useState(false);

  // ── Import tab ──────────────────────────────────────────────────────────────
  const [importUIState,    setImportUIState]    = useState<ImportUIState>('upload');
  const [importFile,       setImportFile]       = useState<File | null>(null);
  const [importParsing,    setImportParsing]    = useState(false);
  const [importParseResult, setImportParseResult] = useState<ImportParseResult | null>(null);
  const [importProgress,   setImportProgress]   = useState<ImportProgress | null>(null);
  const [importError,      setImportError]      = useState('');
  const [outcomesTracked,   setOutcomesTracked]   = useState(0);
  const [priorKnowledgeCount, setPriorKnowledgeCount] = useState(0);
  const [recruitmentSources, setRecruitmentSources] = useState<{ source: string; count: number }[]>([]);

  // ── TD Scholarships state ─────────────────────────────────────────────────
  const [tdRows,           setTdRows]           = useState<TdScholarship[]>([]);
  const [tdLoading,        setTdLoading]        = useState(false);
  const [tdFilter,         setTdFilter]         = useState<'all' | 'displayed' | 'hidden'>('all');
  const [tdSearch,         setTdSearch]         = useState('');
  const [tdImportFile,     setTdImportFile]     = useState<File | null>(null);
  const [tdParsing,        setTdParsing]        = useState(false);
  const [tdReport,         setTdReport]         = useState<TdImportReport | null>(null);
  const [tdImporting,      setTdImporting]      = useState(false);
  const [tdImportResult,   setTdImportResult]   = useState<ImportTotals | null>(null);
  const [tdImportProgress, setTdImportProgress] = useState<{ done: number; total: number; index: number } | null>(null);
  const [tdImportError,    setTdImportError]    = useState('');

  // ── Verification workflow state ───────────────────────────────────────────
  const [selectedIds,  setSelectedIds]  = useState<Set<string>>(new Set());
  const [bulkConfirm,  setBulkConfirm]  = useState<{ action: string; status?: string; count: number } | null>(null);
  const [bulkWorking,  setBulkWorking]  = useState(false);
  const [toast,        setToast]        = useState('');
  const [editRow,      setEditRow]      = useState<TdScholarship | null>(null);
  const [editForm,     setEditForm]     = useState<{ open_date: string; date_confidence: string; deadline_raw: string; status: string; application_url: string; verification_status: string; notes: string } | null>(null);
  const [editSaving,   setEditSaving]   = useState(false);

  // ── Auth guard ────────────────────────────────────────────────────────────
  useEffect(() => {
    setMounted(true);
    const adminEmail = process.env.NEXT_PUBLIC_ADMIN_EMAIL;
    supabase.auth.getSession().then(({ data }) => {
      if (!data.session) { router.replace('/auth'); return; }
      const email = data.session.user.email ?? '';
      const isAdmin = adminEmail ? email === adminEmail : ADMIN_EMAILS.includes(email);
      if (!isAdmin) { router.replace('/'); return; }
      setAuthorized(true);
      setLoading(false);
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── Load scholarships list ────────────────────────────────────────────────
  const fetchScholarships = useCallback(async () => {
    setListLoading(true);
    const { data } = await supabase
      .from('scholarships')
      .select('*')
      .order(sortField, { ascending: sortField === 'name_th' });
    setScholarships((data as Scholarship[]) ?? []);
    setListLoading(false);
  }, [supabase, sortField]);

  // Old scholarships table fetch removed — td_scholarships is now the source of truth.
  // Uncomment to re-enable: useEffect(() => { if (authorized) fetchScholarships(); }, [authorized, fetchScholarships]);

  // ── Load analytics data ───────────────────────────────────────────────────
  const loadDashboardData = useCallback(async () => {
    setStatsLoading(true);
    setStatsError('');
    try {
      // Read on the server (see /api/admin/analytics): the admin_* views are service-role
      // only now, so they can no longer be read from the browser with the user's session.
      const res = await fetch('/api/admin/analytics', { cache: 'no-store' });
      if (!res.ok) throw new Error(`analytics ${res.status}`);
      const body = await res.json() as {
        summary: Record<string, number> | null; signups: Record<string, unknown>[]; active: Record<string, unknown>[];
        top: unknown[]; provinces: unknown[]; recent: unknown[];
        research: { events: number; outcomes: number; priorKnowledge: number; recruitmentSources: { source: string; count: number }[] };
        errors: string[];
      };
      const summaryRes = { data: body.summary };
      const trendRes   = { data: body.signups };
      const activeRes  = { data: body.active };
      const topRes     = { data: body.top };
      const provinceRes = { data: body.provinces };
      const recentRes  = { data: body.recent };
      if (body.errors.length > 0) setStatsError(`Some figures could not be read: ${body.errors.join(', ')}.`);

      // Summary stats
      if (summaryRes.data) {
        const d = summaryRes.data as Record<string, number>;
        setSummary({
          total_users:         d.total_users        ?? 0,
          new_users_7d:        d.new_users_7d       ?? 0,
          new_users_30d:       d.new_users_30d      ?? 0,
          active_today:        d.active_today       ?? 0,
          active_7d:           d.active_7d          ?? 0,
          active_30d:          d.active_30d         ?? 0,
          total_saves:         d.total_saves        ?? 0,
          in_progress:         d.in_progress        ?? 0,
          submitted:           d.submitted          ?? 0,
          won:                 d.won                ?? 0,
          active_scholarships: d.active_scholarships ?? 0,
          profiles_complete:   d.profiles_complete  ?? 0,
          welfare_card_users:  d.welfare_card_users ?? 0,
        });
      } else {
        // The summary could not be read (or the view does not exist yet): show zeros, and say so.
        setSummary(ZERO_STATS);
        setStatsError(prev => prev || 'Could not read the summary. If this is a new project, run scripts/admin_views.sql.');
      }

      // Trend data merge daily_signups + daily_active by day
      const signupMap = new Map<string, number>();
      const activeMap = new Map<string, number>();
      (trendRes.data ?? []).forEach((r: Record<string, unknown>) => {
        signupMap.set(String(r.day), Number(r.new_users) || 0);
      });
      (activeRes.data ?? []).forEach((r: Record<string, unknown>) => {
        activeMap.set(String(r.day), Number(r.active_users) || 0);
      });
      const allDays = new Set(Array.from(signupMap.keys()).concat(Array.from(activeMap.keys())));
      const merged: TrendPoint[] = Array.from(allDays)
        .sort()
        .map(day => ({
          day,
          new_users:    signupMap.get(day)  ?? 0,
          active_users: activeMap.get(day)  ?? 0,
        }));
      setTrend(merged);

      // Top scholarships
      setTopScholarships((topRes.data ?? []) as TopScholarship[]);

      // Province distribution
      setProvinces((provinceRes.data ?? []) as ProvinceRow[]);

      // Recent profiles
      setRecentProfiles((recentRes.data ?? []) as RecentProfile[]);

      // Research counts, computed on the server with the rest.
      setEventCount(body.research.events);
      setOutcomesTracked(body.research.outcomes);
      setPriorKnowledgeCount(body.research.priorKnowledge);
      setRecruitmentSources(body.research.recruitmentSources);
    } catch (err) {
      console.error('[TunDee] Admin analytics load error:', err);
      setStatsError('Could not load analytics data. Check console for details.');
    } finally {
      setStatsLoading(false);
    }
  }, [supabase]);

  useEffect(() => {
    if (authorized && tab === 'analytics') {
      loadDashboardData();
    }
  }, [authorized, tab, loadDashboardData]);

  // Auto-refresh analytics every 5 minutes
  useEffect(() => {
    if (!authorized || tab !== 'analytics') return;
    const interval = setInterval(loadDashboardData, 5 * 60 * 1000);
    return () => clearInterval(interval);
  }, [authorized, tab, loadDashboardData]);

  // ── Fetch td_scholarships (all rows, via service-role API route) ─────────
  const fetchTdScholarships = async (filter: 'all' | 'displayed' | 'hidden' = tdFilter) => {
    setTdLoading(true);
    const param = filter === 'displayed' ? '?displayed=true' : filter === 'hidden' ? '?displayed=false' : '';
    try {
      const res = await fetch(`/api/admin/td-scholarships${param}`);
      const json = await res.json();
      setTdRows(json.scholarships ?? []);
    } catch {
      setTdRows([]);
    } finally {
      setTdLoading(false);
    }
  };

  useEffect(() => {
    if (authorized && tab === 'td-list') fetchTdScholarships();
    if (authorized && tab === 'awards') { fetchAwards(); fetchAwardStats(); }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authorized, tab]);

  // ── Toggle scholarship active ─────────────────────────────────────────────
  async function toggleActive(s: Scholarship) {
    if (s.is_active) {
      setDeleteChecking(true);
      const check = await checkDeleteSafe(s.id);
      setDeleteChecking(false);
      if (!check.safe) {
        setDeleteCheckId(s.id);
        setDeleteCheckMsg(check.message);
        return;
      }
    }
    setTogglingId(s.id);
    await supabase
      .from('scholarships')
      .update({ is_active: !s.is_active })
      .eq('id', s.id);
    setScholarships(prev => prev.map(x => x.id === s.id ? { ...x, is_active: !x.is_active } : x));
    setTogglingId(null);
  }

  // ── Add scholarship ───────────────────────────────────────────────────────
  async function handleAdd(e: React.FormEvent) {
    e.preventDefault();
    setSaveError(''); setSaveMsg('');
    if (!form.name_th.trim()) { setSaveError('Name (Thai) is required.'); return; }
    setSaving(true);
    const parseArr = (s: string) => s.split(',').map(x => x.trim()).filter(Boolean);
    const parseNum = (s: string) => s === '' ? null : parseFloat(s);
    const payload = {
      name_th: form.name_th.trim(), name_en: form.name_en.trim() || null,
      funder_name_th: form.funder_name_th.trim() || null,
      funder_name_en: form.funder_name_en.trim() || null,
      funder_type: form.funder_type, amount_thb: parseNum(form.amount_thb),
      amount_type: form.amount_type, min_gpa: parseNum(form.min_gpa),
      max_income_thb: parseNum(form.max_income_thb),
      field_of_study: form.field_of_study ? parseArr(form.field_of_study) : null,
      province_restriction: form.province_restriction ? parseArr(form.province_restriction) : null,
      welfare_card_priority: form.welfare_card_priority,
      deadline_date: form.deadline_date || null,
      application_url: form.application_url.trim() || null,
      documents_required: form.documents_required ? parseArr(form.documents_required) : null,
      description_th: form.description_th.trim() || null,
      description_en: form.description_en.trim() || null,
      historical_bias_score: parseNum(form.historical_bias_score) ?? 0.5,
      grade_levels: form.grade_levels ? parseArr(form.grade_levels) : null,
      is_active: true,
    };
    const { error } = await supabase.from('scholarships').insert(payload);
    if (error) { setSaveError(error.message); }
    else { setSaveMsg(`✓ "${form.name_th}" added.`); setForm(EMPTY_FORM); fetchScholarships(); }
    setSaving(false);
  }

  // ── Import handlers ───────────────────────────────────────────────────────
  async function handleParseAndPreview() {
    if (!importFile) return;
    setImportParsing(true);
    setImportError('');
    try {
      const result = await parseImportFile(importFile, scholarships);
      console.log('[Import Preview]', {
        toImport: result.validCount,
        conflicts: result.conflictCount,
        skipped: result.skipCount,
        autoFixed: result.autoFixCount,
        firstValidRow: result.rows.find(r => r.action !== 'skip')?.name_th,
      });
      setImportParseResult(result);
      setImportUIState('preview');
    } catch (e) {
      setImportError(`Failed to parse file: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setImportParsing(false);
    }
  }

  async function handleImport() {
    if (!importParseResult) return;
    setImportUIState('importing');
    setImportProgress({ total: 0, done: 0, inserted: 0, updated: 0, errors: [] });
    const result = await executeImport(importParseResult.rows, p => {
      setImportProgress({ ...p });
    });
    setImportProgress(result);
    setImportUIState('done');
    fetchScholarships();
  }

  function handleConflictResolution(rowNum: number, resolution: ConflictResolution) {
    setImportParseResult(prev => {
      if (!prev) return prev;
      const rows = prev.rows.map(r =>
        r.rowNum === rowNum ? { ...r, conflictResolution: resolution } : r
      );
      return { ...prev, rows };
    });
  }

  // ── TD Import handlers ────────────────────────────────────────────────────
  async function handleTdParse() {
    if (!tdImportFile) return;
    setTdParsing(true);
    setTdImportError('');
    try {
      const report = await parseTdImportFile(tdImportFile);
      setTdReport(report);
    } catch (e) {
      setTdImportError(`Parse failed: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setTdParsing(false);
    }
  }

  // Rows go in batches (lib/tdScholarships/importBatches.ts): one request for the
  // whole sheet hit Vercel's 4.5 MB body limit and came back as a plain-text 413.
  const postTdBatch = (body: unknown) => fetch('/api/admin/td-import', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

  async function handleTdImport() {
    if (!tdReport || tdReport.missingColumns.length > 0) return;
    setTdImporting(true);
    setTdImportResult(null);
    try {
      // Rows the preview already skipped stay here; they are counted, not sent.
      const toSend = tdReport.rows.filter((r: TdImportRow) => r.action !== 'skip');
      const batches = makeBatches(toSend);
      setTdImportProgress({ done: 0, total: batches.length, index: 1 });
      const totals = await runImportBatches(batches, tdReport.headers, postTdBatch,
        (done, total, index) => setTdImportProgress({ done, total, index }));
      totals.skipped += tdReport.rows.length - toSend.length;
      setTdImportResult(totals);
    } finally {
      setTdImporting(false);
      setTdImportProgress(null);
    }
  }

  async function retryTdFailedBatches() {
    if (!tdReport || !tdImportResult || tdImportResult.failedBatches.length === 0) return;
    setTdImporting(true);
    try {
      const failed = tdImportResult.failedBatches.map(f => ({ index: f.index, rows: f.rows }));
      setTdImportProgress({ done: 0, total: failed.length, index: failed[0].index });
      const retry = await runImportBatches(failed, tdReport.headers, postTdBatch,
        (done, total, index) => setTdImportProgress({ done, total, index }), tdImportResult.totalBatches);
      setTdImportResult(mergeRetry(tdImportResult, retry));
    } finally {
      setTdImporting(false);
      setTdImportProgress(null);
    }
  }

  function resetTdImport() {
    setTdImportFile(null);
    setTdReport(null);
    setTdImportResult(null);
    setTdImportProgress(null);
    setTdImportError('');
  }

  // ── Awards / ผลการได้ทุน tab ───────────────────────────────────────────────

  /** Current filters as a query string — shared by the table and the CSV export. */
  const awardQuery = useCallback(() => {
    const p = new URLSearchParams();
    if (fStatus)   p.set('status', fStatus);
    if (fProvince) p.set('province', fProvince);
    if (fRegion)   p.set('region', fRegion);
    if (fFrom)     p.set('from', fFrom);
    if (fTo)       p.set('to', fTo);
    if (fSearch)   p.set('search', fSearch);
    return p.toString();
  }, [fStatus, fProvince, fRegion, fFrom, fTo, fSearch]);

  const fetchAwards = useCallback(async () => {
    setAwardsLoading(true);
    try {
      // Read via the admin API: outcomes is RLS-limited to own-row reads, so
      // the browser client would come back empty.
      const res  = await fetch(`/api/admin/outcomes?${awardQuery()}`);
      const json = await res.json();
      if (!res.ok) setAwardsError(json.error ?? res.statusText);
      else { setAwardsError(''); setAwards((json.rows ?? []) as AwardRow[]); }
    } catch (err) {
      setAwardsError(err instanceof Error ? err.message : String(err));
    } finally {
      setAwardsLoading(false);
    }
  }, [awardQuery]);

  const fetchAwardStats = useCallback(async () => {
    try {
      const res  = await fetch('/api/admin/outcomes/stats');
      const json = await res.json();
      if (res.ok) setAwardStats(json as AwardStats);
    } catch { /* tiles are best-effort — the table still works without them */ }
  }, []);

  /** Log an outcome the admin learned about offline (source='admin'). */
  async function handleAddOutcome(e: React.FormEvent) {
    e.preventDefault();
    if (!outcomeForm.user_id.trim() || !outcomeForm.scholarship_id.trim()) {
      showToast('Enter both a user ID and a scholarship ID');
      return;
    }
    setOutcomeSaving(true);
    try {
      const res = await fetch('/api/admin/outcomes', {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({
          user_id:        outcomeForm.user_id.trim(),
          scholarship_id: outcomeForm.scholarship_id.trim(),
          status:         outcomeForm.status,
          amount_thb:     outcomeForm.amount_thb === '' ? null : outcomeForm.amount_thb,
          note:           outcomeForm.note,
        }),
      });
      const json = await res.json();
      if (res.ok) {
        showToast('✅ บันทึกแล้ว / Outcome saved');
        setOutcomeForm(EMPTY_OUTCOME_FORM);
        setShowAddForm(false);
        fetchAwards(); fetchAwardStats();
      } else {
        showToast(`⚠️ ${json.error ?? res.statusText}`);
      }
    } catch (err) {
      showToast(`⚠️ ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setOutcomeSaving(false);
    }
  }

  /** Manually push the LINE outcome survey to one student. */
  async function handleSendSurvey() {
    if (!surveyUserId.trim() || !surveyScholarshipId.trim()) {
      showToast('Enter both a user ID and a scholarship ID');
      return;
    }
    setSurveySending(true);
    try {
      const res = await fetch('/api/admin/line-survey', {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({
          user_id:        surveyUserId.trim(),
          scholarship_id: surveyScholarshipId.trim(),
          force:          surveyForce,
        }),
      });
      const json = await res.json();
      if (res.ok && json.sent) {
        showToast('✅ Survey sent');
        setSurveyUserId(''); setSurveyScholarshipId('');
        fetchAwards();
      } else {
        showToast(`⚠️ Not sent: ${json.reason ?? json.error ?? res.statusText}`);
      }
    } catch (err) {
      showToast(`⚠️ ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setSurveySending(false);
    }
  }

  // ── Verification helpers ──────────────────────────────────────────────────
  function showToast(msg: string) {
    setToast(msg);
    setTimeout(() => setToast(''), 4000);
  }

  async function applyBulkAction() {
    if (!bulkConfirm) return;
    setBulkWorking(true);
    const ids = Array.from(selectedIds);
    try {
      const res = await fetch('/api/admin/td-scholarships/bulk', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids, action: bulkConfirm.action, status: bulkConfirm.status }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? 'Unknown error');
      setBulkConfirm(null);
      setSelectedIds(new Set());
      await fetchTdScholarships();
      const actionLabel = bulkConfirm.action === 'verify' ? 'verified'
        : bulkConfirm.action === 'unverify' ? 'unverified'
        : `set to ${bulkConfirm.status}`;
      showToast(`${json.updated} rows ${actionLabel} — ${json.displayedNow} now displayed`);
    } catch (e) {
      showToast(`Error: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBulkWorking(false);
    }
  }

  function openEdit(row: TdScholarship) {
    setEditRow(row);
    setEditForm({
      open_date:           row.open_date ?? '',
      date_confidence:     row.date_confidence ?? '',
      deadline_raw:        row.deadline_raw ?? '',
      status:              row.status ?? '',
      application_url:     row.application_url ?? row.application_link ?? '',
      verification_status: row.verification_status ?? '',
      notes:               row.notes ?? '',
    });
  }

  async function handleSaveEdit() {
    if (!editRow || !editForm) return;
    setEditSaving(true);
    try {
      const res = await fetch(`/api/admin/td-scholarships/${encodeURIComponent(editRow.scholarship_id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          open_date:           editForm.open_date || null,
          date_confidence:     editForm.date_confidence || null,
          deadline_raw:        editForm.deadline_raw || null,
          status:              editForm.status || null,
          application_url:     editForm.application_url || null,
          application_link:    editForm.application_url || null,
          verification_status: editForm.verification_status || null,
          notes:               editForm.notes || null,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? 'Unknown error');
      setTdRows(prev => prev.map(r => r.scholarship_id === editRow.scholarship_id ? json.scholarship : r));
      setEditRow(null);
      setEditForm(null);
      showToast(`Saved ${editRow.scholarship_id}`);
    } catch (e) {
      showToast(`Error: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setEditSaving(false);
    }
  }

  function handleExportCsv() {
    window.open('/api/admin/td-scholarships/export', '_blank');
  }

  function resetImport() {
    setImportUIState('upload');
    setImportFile(null);
    setImportParseResult(null);
    setImportProgress(null);
    setImportError('');
  }

  // ── Derived values ────────────────────────────────────────────────────────
  const filtered = scholarships.filter(s => {
    if (filterActive === 'active'   && !s.is_active) return false;
    if (filterActive === 'inactive' &&  s.is_active) return false;
    if (search) {
      const q = search.toLowerCase();
      return s.name_th.toLowerCase().includes(q) ||
        (s.name_en ?? '').toLowerCase().includes(q) ||
        (s.funder_name_th ?? '').toLowerCase().includes(q);
    }
    return true;
  });

  // Summary cards now reflect the TD table (the live source of truth)
  const tdTotalCount    = tdRows.length;
  // Same rule as the homepage and Browse (lib/scholarships/publicRule.ts).
  const tdDisplayedCount = tdRows.filter(r => isPubliclyDisplayed(r.status_effective)).length;
  const tdHiddenCount   = tdTotalCount - tdDisplayedCount;

  // Client-side filtered rows for TD list (used for selection + display)
  const visibleTdRows = tdRows.filter(r => {
    const q = tdSearch.toLowerCase();
    if (!q) return true;
    const nameEn = ((r as TdScholarship).scholarship_name_en ?? r.scholarship_name ?? '').toLowerCase();
    const nameTh = ((r as TdScholarship).scholarship_name_th ?? r.scholarship_name ?? '').toLowerCase();
    const funderEn = ((r as TdScholarship).funder_en ?? r.funder ?? '').toLowerCase();
    const funderTh = ((r as TdScholarship).funder_th ?? r.funder ?? '').toLowerCase();
    return nameEn.includes(q) || nameTh.includes(q) || funderEn.includes(q) || funderTh.includes(q) || r.scholarship_id.toLowerCase().includes(q);
  });
  const allVisibleSelected = visibleTdRows.length > 0 && visibleTdRows.every(r => selectedIds.has(r.scholarship_id));

  const trendFiltered = (() => {
    const days = parseInt(trendRange);
    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - days);
    return trend.filter(t => new Date(t.day) >= cutoff);
  })();

  // ── Loading / auth gate ───────────────────────────────────────────────────
  if (loading) {
    return (
      <main className="min-h-screen bg-[#F7F9FC] dark:bg-[#111111] flex items-center justify-center">
        <Spinner size={8} />
      </main>
    );
  }
  if (!authorized) return null;

  // ── Render ────────────────────────────────────────────────────────────────
  return (
    <main className="min-h-screen bg-[#F7F9FC] dark:bg-[#111111] pt-20 pb-16">
      <div className="max-w-5xl mx-auto px-4">

        {/* ── Header ─────────────────────────────────────────────────────── */}
        <div className="mb-8">
          <div className="flex items-center justify-between flex-wrap gap-3 mb-1">
            <div className="flex items-center gap-3">
              <span className="text-2xl">⚙️</span>
              <h1 className="text-2xl font-semibold text-[#1D1D1F] dark:text-white">
                TunDee Admin Dashboard
              </h1>
              <span className="text-xs font-bold bg-[#2E6BE6] text-white px-2.5 py-0.5 rounded-full">
                ADMIN
              </span>
            </div>
            <a href="/" className="text-sm text-[#6E6E73] hover:text-[#2E6BE6] transition-colors">
              ← Back to site
            </a>
          </div>
          <p className="text-sm text-[#6E6E73] dark:text-[#8E8E93] mb-4">
            Manage TunDee scholarship data and view platform analytics
          </p>

          {/* Scholarship counts — TD table is the source of truth */}
          <div className="flex gap-3 flex-wrap">
            {[
              { label: 'Total',     value: tdTotalCount,     color: 'bg-white dark:bg-[#1D1D1F] text-[#1D1D1F] dark:text-white' },
              { label: 'Displayed', value: tdDisplayedCount, color: 'bg-green-50 dark:bg-green-900/20 text-green-700 dark:text-green-400' },
              { label: 'Hidden',    value: tdHiddenCount,    color: 'bg-red-50 dark:bg-red-900/20 text-red-600 dark:text-red-400' },
            ].map(stat => (
              <div key={stat.label}
                className={`px-4 py-2 rounded-xl border border-[#E5E5EA] dark:border-[#3A3A3C] ${stat.color}`}>
                <div className="text-lg font-semibold">{stat.value}</div>
                <div className="text-xs">{stat.label}</div>
              </div>
            ))}
          </div>
        </div>

        {/* ── Tabs ───────────────────────────────────────────────────────── */}
        {/* Old tabs (list / add / analytics / import) are retired — data moved to td_scholarships */}
        <div className="flex rounded-xl bg-white dark:bg-[#1D1D1F] border border-[#E5E5EA] dark:border-[#3A3A3C] p-1 w-fit mb-6 overflow-x-auto">
          {([
            { key: 'td-list',   label: '🗂️ Scholarships' },
            { key: 'td-import', label: '📤 Import' },
            { key: 'awards',    label: '🎓 Awards / ผลการได้ทุน' },
            { key: 'recruitment', label: '📊 Recruitment' },
          ] as { key: Tab; label: string }[]).map(({ key, label }) => (
            <button
              key={key}
              onClick={() => setTab(key)}
              className={`px-5 py-2 rounded-lg text-sm font-medium whitespace-nowrap transition-all ${
                tab === key
                  ? 'bg-[#2E6BE6] text-white shadow-sm'
                  : 'text-[#6E6E73] dark:text-[#8E8E93] hover:text-[#1D1D1F] dark:hover:text-white'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {/* ════════════════════════════════════════════════════════════════
            TAB 1 SCHOLARSHIP LIST
        ════════════════════════════════════════════════════════════════ */}
        {tab === 'list' && (
          <div className="bg-white dark:bg-[#1D1D1F] rounded-2xl border border-[#E5E5EA] dark:border-[#3A3A3C] overflow-hidden">
            <div className="flex flex-wrap gap-3 p-4 border-b border-[#E5E5EA] dark:border-[#3A3A3C]">
              <input
                type="text" placeholder="Search by name or funder..."
                value={search} onChange={e => setSearch(e.target.value)}
                className="flex-1 min-w-[200px] px-3 py-2 rounded-lg border border-[#E5E5EA] dark:border-[#3A3A3C] text-sm bg-white dark:bg-[#232B3E] focus:outline-none focus:ring-2 focus:ring-[#2E6BE6] text-[#1D1D1F] dark:text-white"
              />
              <select value={filterActive}
                onChange={e => setFilterActive(e.target.value as typeof filterActive)}
                className="px-3 py-2 rounded-lg border border-[#E5E5EA] dark:border-[#3A3A3C] text-sm bg-white dark:bg-[#232B3E] text-[#1D1D1F] dark:text-white focus:outline-none">
                <option value="all">All status</option>
                <option value="active">Active only</option>
                <option value="inactive">Inactive only</option>
              </select>
              <select value={sortField}
                onChange={e => setSortField(e.target.value as SortField)}
                className="px-3 py-2 rounded-lg border border-[#E5E5EA] dark:border-[#3A3A3C] text-sm bg-white dark:bg-[#232B3E] text-[#1D1D1F] dark:text-white focus:outline-none">
                <option value="created_at">Sort: Newest</option>
                <option value="amount_thb">Sort: Amount</option>
                <option value="name_th">Sort: Name A–Z</option>
              </select>
              <button onClick={fetchScholarships}
                className="px-4 py-2 rounded-lg border border-[#E5E5EA] dark:border-[#3A3A3C] text-sm text-[#6E6E73] hover:border-[#2E6BE6] dark:hover:border-[#2E6BE6] transition-colors">
                ↻ Refresh
              </button>
            </div>

            {listLoading ? (
              <div className="flex justify-center py-16"><Spinner /></div>
            ) : filtered.length === 0 ? (
              <div className="text-center py-16 text-[#6E6E73] text-sm">No scholarships found.</div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-[#E5E5EA] dark:border-[#3A3A3C] bg-[#F7F9FC] dark:bg-[#232B3E]">
                      {['Name', 'Funder', 'Amount', 'Bias Score', 'Status', 'Toggle'].map(h => (
                        <th key={h} className={`px-4 py-3 font-medium text-[#6E6E73] dark:text-[#8E8E93] ${h === 'Amount' ? 'text-right' : h === 'Bias Score' || h === 'Status' || h === 'Toggle' ? 'text-center' : 'text-left'}`}>
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {filtered.map((s, i) => (
                      <tr key={s.id}
                        className={`border-b border-[#F5F5F7] dark:border-[#3A3A3C] hover:bg-[#FAFAFA] dark:hover:bg-[#2C2C2E] ${i % 2 !== 0 ? 'bg-[#FDFDFD] dark:bg-[#252525]' : ''}`}>
                        <td className="px-4 py-3">
                          <div className="font-medium text-[#1D1D1F] dark:text-white leading-tight">{s.name_th}</div>
                          {s.name_en && <div className="text-xs text-[#6E6E73] mt-0.5">{s.name_en}</div>}
                        </td>
                        <td className="px-4 py-3">
                          <div className="text-[#1D1D1F] dark:text-white">{s.funder_name_th ?? ' '}</div>
                          <div className="text-xs text-[#ADADB8] capitalize">{s.funder_type ?? ''}</div>
                        </td>
                        <td className="px-4 py-3 text-right">
                          {s.amount_thb != null
                            ? <span className="font-medium text-[#1D1D1F] dark:text-white">{s.amount_thb.toLocaleString()} ฿</span>
                            : <span className="text-[#ADADB8]"> </span>}
                          {s.amount_type && <div className="text-xs text-[#ADADB8]">{s.amount_type}</div>}
                        </td>
                        <td className="px-4 py-3 text-center">
                          {(s as Scholarship & { historical_bias_score?: number }).historical_bias_score != null ? (
                            <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${
                              ((s as Scholarship & { historical_bias_score?: number }).historical_bias_score ?? 0.5) <= 0.3
                                ? 'bg-green-50 text-green-700'
                                : ((s as Scholarship & { historical_bias_score?: number }).historical_bias_score ?? 0.5) >= 0.7
                                  ? 'bg-red-50 text-red-600'
                                  : 'bg-gray-100 text-gray-600'
                            }`}>
                              {((s as Scholarship & { historical_bias_score?: number }).historical_bias_score ?? 0.5).toFixed(1)}
                            </span>
                          ) : <span className="text-[#ADADB8]"> </span>}
                        </td>
                        <td className="px-4 py-3 text-center">
                          <span className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-medium ${s.is_active ? 'bg-green-50 text-green-700' : 'bg-[#F7F9FC] text-[#6E6E73]'}`}>
                            <span className={`w-1.5 h-1.5 rounded-full ${s.is_active ? 'bg-green-500' : 'bg-[#ADADB8]'}`} />
                            {s.is_active ? 'Active' : 'Inactive'}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-center">
                          <button onClick={() => toggleActive(s)} disabled={togglingId === s.id || deleteChecking}
                            className={`px-3 py-1 rounded-lg text-xs font-medium border transition-colors disabled:opacity-50 ${s.is_active ? 'border-red-200 text-red-600 hover:bg-red-50' : 'border-green-200 text-green-700 hover:bg-green-50'}`}>
                            {togglingId === s.id || deleteChecking ? <Spinner size={3} /> : s.is_active ? 'Deactivate' : 'Activate'}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <div className="px-4 py-2 border-t border-[#F5F5F7] dark:border-[#3A3A3C] text-xs text-[#ADADB8]">
              Showing {filtered.length} of {scholarships.length} scholarships
            </div>
          </div>
        )}

        {/* ════════════════════════════════════════════════════════════════
            TAB 2 ADD SCHOLARSHIP
        ════════════════════════════════════════════════════════════════ */}
        {tab === 'add' && (
          <form onSubmit={handleAdd}
            className="bg-white dark:bg-[#1D1D1F] rounded-2xl border border-[#E5E5EA] dark:border-[#3A3A3C] p-6 space-y-6">
            <h2 className="text-base font-semibold text-[#1D1D1F] dark:text-white">Add New Scholarship</h2>
            {saveMsg && <p className="text-sm text-green-700 bg-green-50 rounded-lg px-3 py-2">{saveMsg}</p>}
            {saveError && <p className="text-sm text-red-600 bg-red-50 rounded-lg px-3 py-2">{saveError}</p>}

            <fieldset className="space-y-3">
              <legend className="text-xs font-semibold text-[#6E6E73] uppercase tracking-wider mb-2">Names</legend>
              <Field label="Name (Thai) *" value={form.name_th} onChange={v => setForm(f => ({ ...f, name_th: v }))} placeholder="ทุน..." />
              <Field label="Name (English)" value={form.name_en} onChange={v => setForm(f => ({ ...f, name_en: v }))} placeholder="Scholarship..." />
            </fieldset>

            <fieldset className="space-y-3">
              <legend className="text-xs font-semibold text-[#6E6E73] uppercase tracking-wider mb-2">Funder</legend>
              <Field label="Funder Name (Thai)" value={form.funder_name_th} onChange={v => setForm(f => ({ ...f, funder_name_th: v }))} />
              <Field label="Funder Name (English)" value={form.funder_name_en} onChange={v => setForm(f => ({ ...f, funder_name_en: v }))} />
              <div>
                <label className="block text-sm font-medium text-[#1D1D1F] dark:text-white mb-1">Funder Type</label>
                <select value={form.funder_type} onChange={e => setForm(f => ({ ...f, funder_type: e.target.value as FunderType }))}
                  className="w-full px-3 py-2 rounded-lg border border-[#E5E5EA] dark:border-[#3A3A3C] text-sm bg-white dark:bg-[#232B3E] text-[#1D1D1F] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#2E6BE6]">
                  {FUNDER_TYPES.map(t => <option key={t} value={t}>{t}</option>)}
                </select>
              </div>
            </fieldset>

            <fieldset className="space-y-3">
              <legend className="text-xs font-semibold text-[#6E6E73] uppercase tracking-wider mb-2">Amount</legend>
              <Field label="Amount (THB)" value={form.amount_thb} onChange={v => setForm(f => ({ ...f, amount_thb: v }))} type="number" placeholder="50000" />
              <div>
                <label className="block text-sm font-medium text-[#1D1D1F] dark:text-white mb-1">Amount Type</label>
                <select value={form.amount_type} onChange={e => setForm(f => ({ ...f, amount_type: e.target.value as AmountType }))}
                  className="w-full px-3 py-2 rounded-lg border border-[#E5E5EA] dark:border-[#3A3A3C] text-sm bg-white dark:bg-[#232B3E] text-[#1D1D1F] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#2E6BE6]">
                  {AMOUNT_TYPES.map(t => <option key={t} value={t}>{t}</option>)}
                </select>
              </div>
            </fieldset>

            <fieldset className="space-y-3">
              <legend className="text-xs font-semibold text-[#6E6E73] uppercase tracking-wider mb-2">Eligibility</legend>
              <Field label="Min GPA" value={form.min_gpa} onChange={v => setForm(f => ({ ...f, min_gpa: v }))} type="number" placeholder="2.50" />
              <Field label="Max Income (THB/year)" value={form.max_income_thb} onChange={v => setForm(f => ({ ...f, max_income_thb: v }))} type="number" placeholder="360000" />
              <Field label="Grade Levels (comma-separated)" value={form.grade_levels} onChange={v => setForm(f => ({ ...f, grade_levels: v }))} placeholder="M4,M5,M6,uni,graduate" />
              <Field label="Field of Study (comma-separated)" value={form.field_of_study} onChange={v => setForm(f => ({ ...f, field_of_study: v }))} placeholder="วิศวกรรมศาสตร์,วิทยาศาสตร์" />
              <Field label="Province Restriction (comma-separated, blank = all)" value={form.province_restriction} onChange={v => setForm(f => ({ ...f, province_restriction: v }))} placeholder="ขอนแก่น,อุดรธานี" />
              <label className="flex items-center gap-2 cursor-pointer">
                <input type="checkbox" checked={form.welfare_card_priority}
                  onChange={e => setForm(f => ({ ...f, welfare_card_priority: e.target.checked }))}
                  className="accent-[#2E6BE6]" />
                <span className="text-sm text-[#1D1D1F] dark:text-white">Welfare card priority</span>
              </label>
            </fieldset>

            <fieldset className="space-y-3">
              <legend className="text-xs font-semibold text-[#6E6E73] uppercase tracking-wider mb-2">Details</legend>
              <Field label="Deadline Date" value={form.deadline_date} onChange={v => setForm(f => ({ ...f, deadline_date: v }))} type="date" />
              <Field label="Application URL" value={form.application_url} onChange={v => setForm(f => ({ ...f, application_url: v }))} placeholder="https://..." />
              <Field label="Documents Required (comma-separated)" value={form.documents_required} onChange={v => setForm(f => ({ ...f, documents_required: v }))} placeholder="สำเนาบัตรประชาชน,ใบแสดงผลการเรียน" />
              <TextareaField label="Description (Thai)" value={form.description_th} onChange={v => setForm(f => ({ ...f, description_th: v }))} />
              <TextareaField label="Description (English)" value={form.description_en} onChange={v => setForm(f => ({ ...f, description_en: v }))} />
            </fieldset>

            <fieldset className="space-y-3">
              <legend className="text-xs font-semibold text-[#6E6E73] uppercase tracking-wider mb-2">Fairness</legend>
              <Field label="Historical Bias Score (0.1 = rural-friendly · 0.5 = neutral · 0.9 = urban-biased)"
                value={form.historical_bias_score}
                onChange={v => setForm(f => ({ ...f, historical_bias_score: v }))}
                type="number" placeholder="0.5" />
            </fieldset>

            <button type="submit" disabled={saving}
              className="w-full bg-[#2E6BE6] hover:bg-[#1E57CC] text-white font-semibold py-3 rounded-xl text-sm transition-colors disabled:opacity-50 flex items-center justify-center gap-2">
              {saving && <Spinner />}
              Add Scholarship
            </button>
          </form>
        )}

        {/* ════════════════════════════════════════════════════════════════
            TAB 3 ANALYTICS DASHBOARD
        ════════════════════════════════════════════════════════════════ */}
        {tab === 'analytics' && (
          <div className="space-y-6">

            {/* Header + refresh */}
            <div className="flex items-center justify-between flex-wrap gap-3">
              <div>
                <h2 className="text-lg font-semibold text-[#1D1D1F] dark:text-white">Platform Analytics</h2>
                <p className="text-xs text-[#6E6E73] dark:text-[#8E8E93] mt-0.5">
                  Auto-refreshes every 5 minutes
                </p>
              </div>
              <button
                onClick={loadDashboardData}
                disabled={statsLoading}
                className="flex items-center gap-2 px-4 py-2 rounded-lg border border-[#E5E5EA] dark:border-[#3A3A3C] text-sm text-[#6E6E73] dark:text-[#8E8E93] hover:border-[#2E6BE6] hover:text-[#2E6BE6] transition-colors disabled:opacity-50"
              >
                {statsLoading ? <Spinner size={4} /> : '🔄'}
                รีเฟรช / Refresh
              </button>
            </div>

            {statsError && (
              <div className="bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 rounded-xl p-4 text-sm text-amber-700 dark:text-amber-400">
                ⚠️ {statsError}
              </div>
            )}

            {/* ── SECTION 1: User summary cards ──────────────────────────── */}
            <div className="bg-white dark:bg-[#1D1D1F] border border-[#E5E5EA] dark:border-[#3A3A3C] rounded-2xl p-6">
              <SectionHead>👥 Users</SectionHead>
              <div className="grid grid-cols-2 md:grid-cols-3 gap-4 mb-4">
                <StatCard label="Total Users"     value={summary.total_users}  icon="👥" accent />
                <StatCard label="New (7 days)"    value={summary.new_users_7d} icon="📈" />
                <StatCard label="New (30 days)"   value={summary.new_users_30d} icon="📅" />
                <StatCard label="Active Today"    value={summary.active_today} icon="🟢" />
                <StatCard label="Active (7 days)" value={summary.active_7d}   icon="📊" />
                <StatCard label="Active (30 days)" value={summary.active_30d} icon="📊" />
              </div>
              <div className="flex flex-wrap gap-4 pt-4 border-t border-[#F5F5F7] dark:border-[#3A3A3C] text-sm text-[#6E6E73] dark:text-[#8E8E93]">
                <span>✅ Profiles complete (has GPA): <strong className="text-[#1D1D1F] dark:text-white">{summary.profiles_complete}</strong></span>
                <span>🪪 Welfare card users: <strong className="text-[#1D1D1F] dark:text-white">{summary.welfare_card_users}</strong></span>
              </div>
            </div>

            {/* ── SECTION 2: Engagement stats ────────────────────────────── */}
            <div className="bg-white dark:bg-[#1D1D1F] border border-[#E5E5EA] dark:border-[#3A3A3C] rounded-2xl p-6">
              <SectionHead>♡ Scholarship Engagement</SectionHead>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-4">
                <StatCard label="Total Saves"   value={summary.total_saves}         icon="♡" />
                <StatCard label="In Progress"   value={summary.in_progress}         icon="📋" />
                <StatCard label="Submitted"     value={summary.submitted}           icon="✓" />
                <StatCard label="Won 🏆"        value={summary.won}                 icon="🎓" accent />
              </div>
              <div className="flex flex-wrap gap-4 pt-4 border-t border-[#F5F5F7] dark:border-[#3A3A3C] text-sm text-[#6E6E73] dark:text-[#8E8E93]">
                <span>📚 Active scholarships in DB: <strong className="text-[#1D1D1F] dark:text-white">{summary.active_scholarships}</strong></span>
                {summary.total_saves > 0 && (
                  <span>📊 Conversion rate (won / saved): <strong className="text-[#2E6BE6]">
                    {((summary.won / summary.total_saves) * 100).toFixed(1)}%
                  </strong></span>
                )}
              </div>
            </div>

            {/* ── SECTION 3: Signup trend chart ───────────────────────────── */}
            <div className="bg-white dark:bg-[#1D1D1F] border border-[#E5E5EA] dark:border-[#3A3A3C] rounded-2xl p-6">
              <div className="flex items-center justify-between flex-wrap gap-3 mb-4">
                <SectionHead>📈 Growth Trend</SectionHead>
                {/* Range selector */}
                <div className="flex gap-1">
                  {(['7', '30', '90', '365'] as Range[]).map(r => (
                    <button key={r} onClick={() => setTrendRange(r)}
                      className={`px-3 py-1 rounded-full text-xs font-medium transition-all ${
                        trendRange === r
                          ? 'bg-[#2E6BE6] text-white'
                          : 'bg-[#F7F9FC] dark:bg-[#232B3E] text-[#6E6E73] dark:text-[#8E8E93] hover:bg-[#E5E5EA]'
                      }`}>
                      {r === '365' ? '1 ปี' : `${r} วัน`}
                    </button>
                  ))}
                </div>
              </div>

              {statsLoading ? (
                <div className="flex justify-center py-16"><Spinner /></div>
              ) : !mounted ? null : trendFiltered.length === 0 ? (
                <div className="text-center py-16 text-[#6E6E73] text-sm">
                  No data yet run admin_views.sql in Supabase to enable trend tracking.
                </div>
              ) : (
                <ResponsiveContainer width="100%" height={280}>
                  <LineChart data={trendFiltered} margin={{ top: 4, right: 20, left: 0, bottom: 4 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#F5F5F7" />
                    <XAxis
                      dataKey="day"
                      tick={{ fontSize: 11, fill: '#6E6E73' }}
                      tickFormatter={day => {
                        const d = new Date(day);
                        return `${d.getDate()} ${d.toLocaleString('th-TH', { month: 'short' })}`;
                      }}
                      interval={trendRange === '7' ? 0 : 'preserveStartEnd'}
                    />
                    <YAxis tick={{ fontSize: 11, fill: '#6E6E73' }} allowDecimals={false} />
                    <Tooltip
                      contentStyle={{
                        background: '#1D1D1F',
                        border: '1px solid #38383A',
                        borderRadius: 8,
                        fontSize: 12,
                        color: '#F5F5F7',
                      }}
                      labelFormatter={label => {
                        const d = new Date(label as string);
                        return d.toLocaleDateString('th-TH', { day: 'numeric', month: 'long', year: 'numeric' });
                      }}
                    />
                    <Legend
                      formatter={value => value === 'new_users' ? 'ผู้ใช้ใหม่' : 'ผู้ใช้ active'}
                      wrapperStyle={{ fontSize: 12 }}
                    />
                    <Line
                      type="monotone" dataKey="new_users" name="new_users"
                      stroke="#2E6BE6" strokeWidth={2} dot={false} activeDot={{ r: 4 }}
                    />
                    <Line
                      type="monotone" dataKey="active_users" name="active_users"
                      stroke="#34C759" strokeWidth={2} dot={false} activeDot={{ r: 4 }}
                    />
                  </LineChart>
                </ResponsiveContainer>
              )}
            </div>

            {/* ── SECTION 4: Top scholarships ──────────────────────────────── */}
            <div className="bg-white dark:bg-[#1D1D1F] border border-[#E5E5EA] dark:border-[#3A3A3C] rounded-2xl p-6">
              <SectionHead>🏆 Top Scholarships by Saves</SectionHead>
              {statsLoading ? (
                <div className="flex justify-center py-8"><Spinner /></div>
              ) : topScholarships.length === 0 ? (
                <p className="text-sm text-[#6E6E73] py-4">No data yet. Run admin_views.sql to enable.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-[#E5E5EA] dark:border-[#3A3A3C]">
                        {['#', 'ชื่อทุน', 'จำนวนเงิน', 'บันทึก', 'กำลังสมัคร', 'ส่งแล้ว', 'ได้ทุน'].map(h => (
                          <th key={h} className={`pb-3 pt-1 font-medium text-[#6E6E73] dark:text-[#8E8E93] text-xs ${h === '#' ? 'text-left' : h === 'ชื่อทุน' ? 'text-left' : 'text-center'}`}>
                            {h}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {topScholarships.map((s, i) => (
                        <tr key={s.id}
                          className={`border-b border-[#F5F5F7] dark:border-[#3A3A3C] hover:bg-[#FAFAFA] dark:hover:bg-[#2C2C2E] ${i % 2 !== 0 ? 'bg-[#FDFDFD] dark:bg-[#252525]' : ''}`}>
                          <td className="py-3 pr-2 text-[#ADADB8] text-xs font-medium">{i + 1}</td>
                          <td className="py-3 pr-4 min-w-[160px]">
                            <div className="font-medium text-[#1D1D1F] dark:text-white leading-tight line-clamp-2">{s.name_th}</div>
                            {s.funder_name_th && <div className="text-xs text-[#6E6E73] mt-0.5">{s.funder_name_th}</div>}
                          </td>
                          <td className="py-3 text-center text-[#2E6BE6] font-medium">
                            {s.amount_thb != null ? `${s.amount_thb.toLocaleString()}฿` : ' '}
                          </td>
                          <td className="py-3 text-center font-semibold text-[#1D1D1F] dark:text-white">{s.total_saves}</td>
                          <td className="py-3 text-center text-[#6E6E73]">{s.in_progress}</td>
                          <td className="py-3 text-center text-[#6E6E73]">{s.submitted}</td>
                          <td className="py-3 text-center">
                            {s.won > 0
                              ? <span className="text-[#2E6BE6] font-bold">{s.won}</span>
                              : <span className="text-[#ADADB8]">0</span>}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* ── SECTION 5: Province distribution ────────────────────────── */}
            <div className="bg-white dark:bg-[#1D1D1F] border border-[#E5E5EA] dark:border-[#3A3A3C] rounded-2xl p-6">
              <SectionHead>🗺️ Province Distribution (Top 10)</SectionHead>
              {statsLoading ? (
                <div className="flex justify-center py-8"><Spinner /></div>
              ) : provinces.length === 0 ? (
                <p className="text-sm text-[#6E6E73] py-4">No province data yet.</p>
              ) : (
                <div className="space-y-2.5">
                  {provinces.slice(0, 10).map(p => (
                    <div key={p.province} className="flex items-center gap-3">
                      <span className="text-sm text-right truncate w-28 text-[#1D1D1F] dark:text-white shrink-0">
                        {provinceName(p.province)}
                      </span>
                      <div className="flex-1 bg-[#F7F9FC] dark:bg-[#232B3E] rounded-full h-5 overflow-hidden relative">
                        <div
                          className="h-5 bg-[#2E6BE6] rounded-full transition-all duration-500"
                          style={{ width: `${Math.min(100, p.percentage)}%` }}
                        />
                      </div>
                      <span className="text-xs text-[#6E6E73] dark:text-[#8E8E93] whitespace-nowrap w-28">
                        {p.user_count} คน ({p.percentage}%)
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* ── SECTION 6: Recent profiles ───────────────────────────────── */}
            <div className="bg-white dark:bg-[#1D1D1F] border border-[#E5E5EA] dark:border-[#3A3A3C] rounded-2xl p-6">
              <SectionHead>🕐 Recently Joined (last 20)</SectionHead>
              {statsLoading ? (
                <div className="flex justify-center py-8"><Spinner /></div>
              ) : recentProfiles.length === 0 ? (
                <p className="text-sm text-[#6E6E73] py-4">No profiles yet. Requires admin RLS policy (admin_views.sql).</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-[#E5E5EA] dark:border-[#3A3A3C]">
                        {['#', 'ผู้ใช้', 'จังหวัด', 'GPA', 'บัตรสวัสดิการ', 'สมัครเมื่อ'].map((h, i) => (
                          <th key={h} className={`pb-3 pt-1 text-xs font-medium text-[#6E6E73] dark:text-[#8E8E93] ${i === 0 || i === 1 ? 'text-left' : 'text-center'}`}>{h}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {recentProfiles.map((p, i) => {
                        const name = p.display_name ?? `User #${i + 1}`;
                        const date = new Date(p.created_at).toLocaleDateString('th-TH', {
                          day: 'numeric', month: 'short', year: '2-digit'
                        });
                        return (
                          <tr key={p.id}
                            className={`border-b border-[#F5F5F7] dark:border-[#3A3A3C] hover:bg-[#FAFAFA] dark:hover:bg-[#2C2C2E] ${i % 2 !== 0 ? 'bg-[#FDFDFD] dark:bg-[#252525]' : ''}`}>
                            <td className="py-2.5 pr-2 text-[#ADADB8] text-xs">{i + 1}</td>
                            <td className="py-2.5 pr-3">
                              <span className="font-medium text-[#1D1D1F] dark:text-white">{name}</span>
                            </td>
                            <td className="py-2.5 text-center text-[#6E6E73] dark:text-[#8E8E93] hidden sm:table-cell">
                              {p.province ? provinceName(p.province) : ' '}
                            </td>
                            <td className="py-2.5 text-center">
                              {p.gpa ? (
                                <span className="text-[#1D1D1F] dark:text-white font-medium">{p.gpa}</span>
                              ) : (
                                <span className="text-[#ADADB8]"> </span>
                              )}
                            </td>
                            <td className="py-2.5 text-center hidden sm:table-cell">
                              {p.welfare_card
                                ? <span className="text-green-600">✓</span>
                                : <span className="text-[#ADADB8]"> </span>}
                            </td>
                            <td className="py-2.5 text-center text-[#6E6E73] dark:text-[#8E8E93] text-xs">{date}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* ── SECTION 7: Research Data ─────────────────────────────────── */}
            <div className="bg-white dark:bg-[#1D1D1F] border border-[#E5E5EA] dark:border-[#3A3A3C] rounded-2xl p-6">
              <SectionHead>🔬 Research Data (Causal Inference)</SectionHead>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-5">
                <StatCard label="Total Events Logged" value={eventCount}                icon="📡" accent />
                <StatCard label="Outcomes Tracked"    value={outcomesTracked}           icon="📊" />
                <StatCard label="Prior Knowledge"     value={priorKnowledgeCount}       icon="📚" />
                <StatCard label="Recruitment Sources" value={recruitmentSources.length} icon="📣" />
              </div>

              {recruitmentSources.length > 0 && (
                <div className="pt-4 border-t border-[#F5F5F7] dark:border-[#3A3A3C]">
                  <p className="text-xs font-semibold text-[#6E6E73] dark:text-[#8E8E93] uppercase tracking-wider mb-3">
                    Recruitment Source Breakdown
                  </p>
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="border-b border-[#E5E5EA] dark:border-[#3A3A3C]">
                          {['Source', 'Count', '%'].map((h, i) => (
                            <th key={h} className={`pb-2 pt-1 text-xs font-medium text-[#6E6E73] dark:text-[#8E8E93] ${i === 0 ? 'text-left' : 'text-center'}`}>{h}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {(() => {
                          const total = recruitmentSources.reduce((s, r) => s + r.count, 0);
                          return recruitmentSources.map((r) => (
                            <tr key={r.source} className="border-b border-[#F5F5F7] dark:border-[#3A3A3C]">
                              <td className="py-2 text-[#1D1D1F] dark:text-white">{r.source}</td>
                              <td className="py-2 text-center font-semibold text-[#1D1D1F] dark:text-white">{r.count}</td>
                              <td className="py-2 text-center text-[#6E6E73] dark:text-[#8E8E93]">
                                {total > 0 ? `${((r.count / total) * 100).toFixed(1)}%` : '—'}
                              </td>
                            </tr>
                          ));
                        })()}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              <p className="text-xs text-[#ADADB8] mt-4">
                DID / PSM / IV / RD causal inference variables — see <code>user_events</code>, <code>recommendations</code>, and <code>profiles</code> tables.
              </p>
            </div>

          </div>
        )}

        {/* ════════════════════════════════════════════════════════════════
            TAB 4 IMPORT (smart client-side XLSX parser)
        ════════════════════════════════════════════════════════════════ */}
        {tab === 'import' && (
          <div className="space-y-6">

            {/* ── A. Upload ──────────────────────────────────────────────── */}
            {importUIState === 'upload' && (
              <div className="bg-white dark:bg-[#1D1D1F] rounded-2xl border border-[#E5E5EA] dark:border-[#3A3A3C] p-6 space-y-5">
                <SectionHead>📥 Import Scholarships (XLSX / CSV)</SectionHead>

                <div className="bg-[#F7F9FC] dark:bg-[#232B3E] rounded-xl p-4 text-xs text-[#6E6E73] dark:text-[#8E8E93] space-y-1">
                  <p className="font-semibold text-[#1D1D1F] dark:text-white text-sm mb-1">
                    Export the NEWEST MASTERSHEET, then import it here.
                  </p>
                  <p>Only rows with <strong className="text-[#1D1D1F] dark:text-white">review_status = verified</strong> and a <strong className="text-[#1D1D1F] dark:text-white">future deadline_date</strong> are imported. All others are skipped.</p>
                  <p className="mt-1">Auto-fixes: date formats, amount_type aliases (ปีละ→annual), funder_type Thai names, currency stripping.</p>
                </div>

                <div>
                  <label className="block text-sm font-medium text-[#1D1D1F] dark:text-white mb-1.5">
                    Choose file (.xlsx, .xls, or .csv)
                  </label>
                  <input
                    type="file"
                    accept={SPREADSHEET_ACCEPT}
                    onChange={e => {
                      const f = e.target.files?.[0] ?? null;
                      setImportFile(f);
                      setImportError('');
                    }}
                    className="block w-full text-sm text-[#6E6E73] dark:text-[#8E8E93]
                      file:mr-4 file:py-2 file:px-4 file:rounded-lg file:border-0
                      file:text-sm file:font-medium file:bg-[#EEF3FD] file:text-[#2E6BE6]
                      hover:file:bg-[#2E6BE6] hover:file:text-white file:cursor-pointer
                      file:transition-colors"
                  />
                </div>

                <div className="flex gap-3 flex-wrap items-center">
                  <button
                    onClick={handleParseAndPreview}
                    disabled={!importFile || importParsing}
                    className="flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#2E6BE6] hover:bg-[#1E57CC] text-white text-sm font-semibold transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    {importParsing ? <Spinner size={4} /> : '🔍'}
                    Parse & Preview
                  </button>
                  {importFile && (
                    <span className="text-xs text-[#6E6E73] dark:text-[#8E8E93]">
                      {importFile.name} · {(importFile.size / 1024).toFixed(1)} KB
                    </span>
                  )}
                </div>

                {importError && (
                  <p className="text-sm text-red-600 bg-red-50 dark:bg-red-900/20 rounded-lg px-3 py-2">
                    ⚠️ {importError}
                  </p>
                )}
              </div>
            )}

            {/* ── B. Preview ─────────────────────────────────────────────── */}
            {importUIState === 'preview' && importParseResult && (
              <div className="bg-white dark:bg-[#1D1D1F] rounded-2xl border border-[#E5E5EA] dark:border-[#3A3A3C] p-6 space-y-5">
                <div className="flex items-center justify-between flex-wrap gap-3">
                  <SectionHead>🔍 Preview — nothing written yet</SectionHead>
                  <button onClick={resetImport} className="text-sm text-[#6E6E73] hover:text-[#2E6BE6]">
                    ← Choose another file
                  </button>
                </div>

                {/* Stats */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  {[
                    { label: 'Total rows', value: importParseResult.totalRows, icon: '📄', accent: false },
                    { label: 'Will import', value: importParseResult.validCount, icon: '✅', accent: true },
                    { label: 'Skipped', value: importParseResult.skipCount, icon: '⏭️', accent: false },
                    { label: 'Conflicts', value: importParseResult.conflictCount, icon: '⚠️', accent: false },
                  ].map(({ label, value, icon, accent }) => (
                    <div key={label} className="bg-[#F7F9FC] dark:bg-[#232B3E] rounded-xl p-4">
                      <div className="flex items-center gap-1.5 mb-1">
                        <span>{icon}</span>
                        <span className="text-xs text-[#6E6E73] dark:text-[#8E8E93]">{label}</span>
                      </div>
                      <div className={`text-2xl font-bold ${accent ? 'text-[#2E6BE6]' : 'text-[#1D1D1F] dark:text-white'}`}>
                        {value}
                      </div>
                    </div>
                  ))}
                </div>

                {importParseResult.autoFixCount > 0 && (
                  <p className="text-xs text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-900/20 rounded-lg px-3 py-2">
                    🔧 {importParseResult.autoFixCount} auto-fix{importParseResult.autoFixCount !== 1 ? 'es' : ''} applied (see Notes column)
                  </p>
                )}

                {/* Skip reasons breakdown */}
                {importParseResult.skipCount > 0 && (
                  <details className="bg-[#F7F9FC] dark:bg-[#232B3E] rounded-xl px-4 py-3">
                    <summary className="text-xs font-semibold text-[#6E6E73] dark:text-[#8E8E93] cursor-pointer select-none">
                      ⏭️ ข้ามแล้ว {importParseResult.skipCount} รายการ (คลิกเพื่อดูสาเหตุ)
                    </summary>
                    <ul className="mt-2 space-y-1">
                      {importParseResult.rows
                        .filter(r => r.action === 'skip')
                        .map(r => (
                          <li key={r.rowNum} className="text-xs text-[#6E6E73] dark:text-[#8E8E93]">
                            <span className="text-[#ADADB8] mr-1">Row {r.rowNum}:</span>
                            {r.name_th ? <span className="text-[#1D1D1F] dark:text-white mr-1">{r.name_th.slice(0, 30)}{r.name_th.length > 30 ? '…' : ''}</span> : null}
                            — {r.skipReason}
                          </li>
                        ))}
                    </ul>
                  </details>
                )}

                {/* Conflict resolution */}
                {importParseResult.conflictCount > 0 && (
                  <div className="border border-amber-200 dark:border-amber-800 rounded-xl p-4 space-y-3">
                    <p className="text-sm font-semibold text-amber-700 dark:text-amber-400">
                      ⚠️ {importParseResult.conflictCount} conflict{importParseResult.conflictCount !== 1 ? 's' : ''} detected — choose action per row:
                    </p>
                    <div className="space-y-2">
                      {importParseResult.rows
                        .filter(r => r.conflictType !== null && r.action !== 'skip')
                        .map(r => (
                          <div key={r.rowNum} className="flex items-center gap-3 flex-wrap text-sm">
                            <span className="font-medium text-[#1D1D1F] dark:text-white min-w-0 truncate max-w-xs">
                              Row {r.rowNum}: {r.name_th}
                            </span>
                            <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${
                              r.conflictType === 'exact_duplicate'
                                ? 'bg-gray-100 text-gray-600'
                                : r.conflictType === 'same_name_diff_funder'
                                ? 'bg-orange-50 text-orange-600'
                                : 'bg-amber-50 text-amber-700'
                            }`}>
                              {r.conflictType === 'exact_duplicate' ? 'Exact duplicate' :
                               r.conflictType === 'same_name_diff_funder' ? 'Different funder' :
                               'Data conflict'}
                            </span>
                            <div className="flex gap-2">
                              <button
                                onClick={() => handleConflictResolution(r.rowNum, 'overwrite')}
                                className={`px-2.5 py-0.5 rounded-lg text-xs border transition-colors ${
                                  r.conflictResolution === 'overwrite'
                                    ? 'bg-[#2E6BE6] text-white border-[#2E6BE6]'
                                    : 'border-[#E5E5EA] dark:border-[#3A3A3C] text-[#6E6E73] hover:border-[#2E6BE6]'
                                }`}
                              >
                                Overwrite
                              </button>
                              <button
                                onClick={() => handleConflictResolution(r.rowNum, 'skip')}
                                className={`px-2.5 py-0.5 rounded-lg text-xs border transition-colors ${
                                  r.conflictResolution === 'skip'
                                    ? 'bg-gray-500 text-white border-gray-500'
                                    : 'border-[#E5E5EA] dark:border-[#3A3A3C] text-[#6E6E73] hover:border-gray-400'
                                }`}
                              >
                                Skip
                              </button>
                            </div>
                          </div>
                        ))}
                    </div>
                  </div>
                )}

                {/* Row table */}
                <ImportPreviewTable rows={importParseResult.rows} />

                {/* Import button */}
                {importParseResult.validCount > 0 ? (
                  <button
                    onClick={handleImport}
                    className="flex items-center gap-2 px-6 py-3 rounded-xl bg-[#2E6BE6] hover:bg-[#1E57CC] text-white text-sm font-semibold transition-colors"
                  >
                    ✅ Import {importParseResult.rows.filter(r => r.action !== 'skip' && r.conflictResolution !== 'skip').length} row
                    {importParseResult.rows.filter(r => r.action !== 'skip' && r.conflictResolution !== 'skip').length !== 1 ? 's' : ''} to database
                  </button>
                ) : (
                  <p className="text-sm text-[#6E6E73] bg-[#F7F9FC] dark:bg-[#232B3E] rounded-lg px-4 py-3">
                    Nothing to import — all rows were skipped. Check that rows have review_status=verified and a future deadline.
                  </p>
                )}
              </div>
            )}

            {/* ── C. Importing progress ──────────────────────────────────── */}
            {importUIState === 'importing' && importProgress && (
              <div className="bg-white dark:bg-[#1D1D1F] rounded-2xl border border-[#E5E5EA] dark:border-[#3A3A3C] p-6 space-y-4">
                <SectionHead>⏳ Importing…</SectionHead>
                <div className="flex items-center gap-3">
                  <Spinner size={5} />
                  <span className="text-sm text-[#6E6E73] dark:text-[#8E8E93]">
                    {importProgress.done} / {importProgress.total} rows processed
                  </span>
                </div>
                <div className="h-2 bg-[#F7F9FC] dark:bg-[#232B3E] rounded-full overflow-hidden">
                  <div
                    className="h-full bg-[#2E6BE6] rounded-full transition-all duration-300"
                    style={{ width: importProgress.total > 0 ? `${(importProgress.done / importProgress.total) * 100}%` : '0%' }}
                  />
                </div>
              </div>
            )}

            {/* ── D. Done ────────────────────────────────────────────────── */}
            {importUIState === 'done' && importProgress && (
              <div className="bg-white dark:bg-[#1D1D1F] rounded-2xl border border-[#E5E5EA] dark:border-[#3A3A3C] p-6 space-y-4">
                <div className="flex items-center gap-3">
                  <span className="text-2xl">✅</span>
                  <div>
                    <h3 className="font-semibold text-[#1D1D1F] dark:text-white">Import complete</h3>
                    <p className="text-sm text-[#6E6E73] dark:text-[#8E8E93]">
                      {importProgress.inserted} inserted · {importProgress.updated} updated · {importProgress.errors.length} errors
                    </p>
                  </div>
                </div>
                {importProgress.errors.length > 0 && (
                  <div className="bg-red-50 dark:bg-red-900/20 rounded-xl p-4 space-y-1">
                    <p className="text-xs font-semibold text-red-600 dark:text-red-400">Errors:</p>
                    {importProgress.errors.map((e, i) => (
                      <p key={i} className="text-xs text-red-600 dark:text-red-400">{e}</p>
                    ))}
                  </div>
                )}
                <button onClick={resetImport} className="text-sm text-[#2E6BE6] hover:underline">
                  ← Import another file
                </button>
              </div>
            )}

          </div>
        )}

        {/* ════════════════════════════════════════════════════════════════
            TAB 5 TD LIST — with verification workflow
        ════════════════════════════════════════════════════════════════ */}
        {tab === 'td-list' && (
          <div className="space-y-4 pb-24">
            {/* ── Toolbar ──────────────────────────────────────────────── */}
            <div className="flex flex-wrap gap-3 items-center">
              <input
                type="text"
                placeholder="Search by name or funder..."
                value={tdSearch}
                onChange={e => { setTdSearch(e.target.value); setSelectedIds(new Set()); }}
                className="flex-1 min-w-[200px] px-3 py-2 rounded-lg border border-[#E5E5EA] dark:border-[#3A3A3C] text-sm bg-white dark:bg-[#232B3E] focus:outline-none focus:ring-2 focus:ring-[#2E6BE6] text-[#1D1D1F] dark:text-white"
              />
              <select
                value={tdFilter}
                onChange={e => {
                  const v = e.target.value as typeof tdFilter;
                  setTdFilter(v);
                  setSelectedIds(new Set());
                  void fetchTdScholarships(v);
                }}
                className="px-3 py-2 rounded-lg border border-[#E5E5EA] dark:border-[#3A3A3C] text-sm bg-white dark:bg-[#232B3E] text-[#1D1D1F] dark:text-white focus:outline-none"
              >
                <option value="all">All rows</option>
                <option value="displayed">Displayed only</option>
                <option value="hidden">Hidden only</option>
              </select>
              <button onClick={() => fetchTdScholarships()}
                className="px-4 py-2 rounded-lg border border-[#E5E5EA] dark:border-[#3A3A3C] text-sm text-[#6E6E73] hover:border-[#2E6BE6] transition-colors">
                ↻ Refresh
              </button>
              <button onClick={handleExportCsv}
                className="px-4 py-2 rounded-lg border border-[#E5E5EA] dark:border-[#3A3A3C] text-sm text-[#6E6E73] hover:border-[#2E6BE6] transition-colors flex items-center gap-1.5">
                ⬇ Export CSV
              </button>
            </div>

            <div className="flex items-center justify-between flex-wrap gap-2">
              <p className="text-xs text-[#6E6E73] dark:text-[#8E8E93]">
                {visibleTdRows.length} matching · {selectedIds.size} selected
              </p>
              {selectedIds.size > 0 && (
                <button onClick={() => setSelectedIds(new Set())}
                  className="text-xs text-[#6E6E73] hover:text-red-500 transition-colors">
                  Clear selection
                </button>
              )}
            </div>

            {/* ── Select-all-matching banner ────────────────────────────── */}
            {allVisibleSelected && visibleTdRows.length < tdRows.length && (
              <div className="bg-[#EEF3FD] dark:bg-[#1A2E4A] text-[#2E6BE6] text-xs rounded-lg px-4 py-2 flex items-center gap-3">
                <span>All {visibleTdRows.length} visible rows selected.</span>
                <button
                  className="font-semibold underline underline-offset-2"
                  onClick={() => setSelectedIds(new Set(tdRows.map(r => r.scholarship_id)))}
                >
                  Select all {tdRows.length} rows in database
                </button>
              </div>
            )}

            {tdLoading ? (
              <div className="flex justify-center py-16"><Spinner /></div>
            ) : (
              <div className="overflow-x-auto bg-white dark:bg-[#1D1D1F] rounded-2xl border border-[#E5E5EA] dark:border-[#3A3A3C]">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-[#E5E5EA] dark:border-[#3A3A3C] bg-[#F7F9FC] dark:bg-[#232B3E]">
                      <th className="px-3 py-2 w-8">
                        <input
                          type="checkbox"
                          checked={allVisibleSelected}
                          ref={el => { if (el) el.indeterminate = selectedIds.size > 0 && !allVisibleSelected; }}
                          onChange={() => {
                            if (allVisibleSelected) {
                              setSelectedIds(prev => {
                                const next = new Set(prev);
                                visibleTdRows.forEach(r => next.delete(r.scholarship_id));
                                return next;
                              });
                            } else {
                              setSelectedIds(prev => {
                                const next = new Set(prev);
                                visibleTdRows.forEach(r => next.add(r.scholarship_id));
                                return next;
                              });
                            }
                          }}
                          className="w-3.5 h-3.5 rounded cursor-pointer accent-[#2E6BE6]"
                        />
                      </th>
                      {['ID', 'Name (EN/TH)', 'Funder', 'Tier', 'Status', 'Effective', 'Verification', 'Open Date', 'Deadline', 'Displayed', 'Stale', 'Actions'].map(h => (
                        <th key={h} className="px-3 py-2 text-left font-medium text-[#6E6E73] dark:text-[#8E8E93] whitespace-nowrap">{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {visibleTdRows.map(r => (
                      <tr key={r.scholarship_id}
                        className={`border-b border-[#F5F5F7] dark:border-[#3A3A3C] hover:bg-[#FAFAFA] dark:hover:bg-[#2C2C2E] ${selectedIds.has(r.scholarship_id) ? 'bg-[#EEF3FD] dark:bg-[#1A2E4A]' : ''}`}>
                        <td className="px-3 py-2">
                          <input
                            type="checkbox"
                            checked={selectedIds.has(r.scholarship_id)}
                            onChange={() => setSelectedIds(prev => {
                              const next = new Set(prev);
                              next.has(r.scholarship_id) ? next.delete(r.scholarship_id) : next.add(r.scholarship_id);
                              return next;
                            })}
                            className="w-3.5 h-3.5 rounded cursor-pointer accent-[#2E6BE6]"
                          />
                        </td>
                        <td className="px-3 py-2 text-[#ADADB8] font-mono">{r.scholarship_id}</td>
                        <td className="px-3 py-2 max-w-[180px] text-[#1D1D1F] dark:text-white"
                            title={`EN: ${(r as TdScholarship).scholarship_name_en ?? ''}\nTH: ${(r as TdScholarship).scholarship_name_th ?? ''}`}>
                          <div className="truncate">{(r as TdScholarship).scholarship_name_en || r.scholarship_name}</div>
                          {(r as TdScholarship).scholarship_name_th && (
                            <div className="truncate text-[10px] text-[#ADADB8]">{(r as TdScholarship).scholarship_name_th}</div>
                          )}
                        </td>
                        <td className="px-3 py-2 max-w-[120px] truncate text-[#6E6E73] dark:text-[#8E8E93]"
                            title={(r as TdScholarship).funder_en ?? r.funder}>
                          {(r as TdScholarship).funder_en || r.funder}
                        </td>
                        <td className="px-3 py-2 whitespace-nowrap text-[10px] text-[#6E6E73]">
                          {(r as TdScholarship).award_value_tier ?? '—'}
                        </td>
                        <td className="px-3 py-2 whitespace-nowrap text-[10px] text-[#6E6E73]" title="Raw status from the sheet">
                          {r.status || '—'}
                        </td>
                        <td className="px-3 py-2" title={r.display_reason ?? ''}>
                          <span className={`px-1.5 py-0.5 rounded-full font-medium whitespace-nowrap ${
                            r.status_effective === 'Open' ? 'bg-green-50 text-green-700'
                            : r.status_effective === 'Closing Soon' ? 'bg-amber-50 text-amber-700'
                            : r.status_effective === 'Opening Soon' ? 'bg-blue-50 text-blue-700'
                            : r.status_effective === 'Closed' ? 'bg-red-50 text-red-600'
                            : 'bg-slate-100 text-slate-500'
                          }`}>
                            {r.status_effective || 'blank'}
                          </span>
                        </td>
                        <td className="px-3 py-2 max-w-[120px] truncate" title={`${r.verification_status ?? ''} — admin-only, does not affect visibility`}>
                          {(r.verification_status ?? '').toLowerCase() === 'verified'
                            ? <span className="text-green-600 font-medium">✓ verified{r.verified_by ? ` · ${r.verified_by.split('@')[0]}` : ''}</span>
                            : <span className="text-[#ADADB8]">{(r.verification_status ?? '').slice(0, 20) || '—'}</span>}
                        </td>
                        <td className="px-3 py-2 whitespace-nowrap text-[#6E6E73]">
                          {r.open_date ?? '—'}
                          {r.date_confidence && <span className="text-[9px] text-[#ADADB8] ml-1">({r.date_confidence})</span>}
                        </td>
                        <td className="px-3 py-2 whitespace-nowrap text-[#6E6E73]">
                          {r.deadline_date ?? (r.deadline_is_rolling ? 'rolling' : r.deadline_note ?? '—')}
                        </td>
                        <td className="px-3 py-2 text-center">
                          {r.is_displayed
                            ? <span className="text-green-600 font-bold">✓</span>
                            : <span className="text-[#ADADB8]">✗</span>}
                        </td>
                        <td className="px-3 py-2 text-center">
                          {r.stale ? <span className="text-amber-500">⚠</span> : <span className="text-[#ADADB8]">—</span>}
                        </td>
                        <td className="px-3 py-2">
                          <button
                            onClick={() => openEdit(r)}
                            className="px-2 py-1 rounded text-[10px] font-medium border border-[#E5E5EA] dark:border-[#3A3A3C] text-[#6E6E73] hover:border-[#2E6BE6] hover:text-[#2E6BE6] transition-colors whitespace-nowrap"
                          >
                            Edit
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {/* ── Bulk action bar ───────────────────────────────────────── */}
            {selectedIds.size > 0 && (
              <div className="fixed bottom-0 left-0 right-0 z-40 bg-white dark:bg-[#1D1D1F] border-t border-[#E5E5EA] dark:border-[#3A3A3C] shadow-2xl px-4 py-3 flex flex-wrap items-center gap-3">
                <span className="text-sm font-semibold text-[#1D1D1F] dark:text-white mr-2">
                  {selectedIds.size} selected
                </span>
                <button
                  onClick={() => setBulkConfirm({ action: 'verify', count: selectedIds.size })}
                  className="px-4 py-2 rounded-lg bg-green-600 hover:bg-green-700 text-white text-xs font-semibold transition-colors">
                  ✓ Mark Verified
                </button>
                <button
                  onClick={() => setBulkConfirm({ action: 'set_status', status: 'Opening Soon', count: selectedIds.size })}
                  className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold transition-colors">
                  Set Status: Opening Soon
                </button>
                <button
                  onClick={() => setBulkConfirm({ action: 'set_status', status: 'Open', count: selectedIds.size })}
                  className="px-4 py-2 rounded-lg bg-[#2E6BE6] hover:bg-[#1E57CC] text-white text-xs font-semibold transition-colors">
                  Set Status: Open
                </button>
                <button
                  onClick={() => setBulkConfirm({ action: 'set_status', status: 'Closing Soon', count: selectedIds.size })}
                  className="px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-600 text-white text-xs font-semibold transition-colors">
                  Set Status: Closing Soon
                </button>
                <button
                  onClick={() => setBulkConfirm({ action: 'set_status', status: 'Closed', count: selectedIds.size })}
                  className="px-4 py-2 rounded-lg bg-[#6E6E73] hover:bg-[#4A4A4F] text-white text-xs font-semibold transition-colors">
                  Set Status: Closed
                </button>
                <button
                  onClick={() => setBulkConfirm({ action: 'unverify', count: selectedIds.size })}
                  className="px-4 py-2 rounded-lg border border-[#E5E5EA] dark:border-[#3A3A3C] text-xs font-semibold text-[#6E6E73] hover:border-red-400 hover:text-red-500 transition-colors">
                  Unverify
                </button>
                <button
                  onClick={() => setSelectedIds(new Set())}
                  className="ml-auto text-xs text-[#6E6E73] hover:text-[#1D1D1F] dark:hover:text-white transition-colors">
                  ✕ Cancel
                </button>
              </div>
            )}
          </div>
        )}

        {/* ════════════════════════════════════════════════════════════════
            TAB 6 TD IMPORT
        ════════════════════════════════════════════════════════════════ */}
        {tab === 'td-import' && (
          <div className="space-y-6">
            <div className="bg-white dark:bg-[#1D1D1F] rounded-2xl border border-[#E5E5EA] dark:border-[#3A3A3C] p-6 space-y-5">
              <SectionHead>📤 Import Master Scholarship Sheet (XLSX / CSV)</SectionHead>
              <div className="bg-[#F7F9FC] dark:bg-[#232B3E] rounded-xl p-4 text-xs text-[#6E6E73] dark:text-[#8E8E93] space-y-1">
                <p className="font-semibold text-[#1D1D1F] dark:text-white text-sm mb-1">
                  Expected columns (30): Scholarship ID · Scholarship Name (EN) · Scholarship Name (TH) · Funder (EN) · Funder (TH) · Funder Type · Level · Field of Study · Award Value Tier · Award Amount (THB) Numeric · Award Type · Renewable (Y/N) · Bond/Obligation (Y/N) · Region Eligibility · Targets Low-Income (Y/N) · Welfare Card Priority (Y/N) · Income Cap (THB/yr) · No. of Recipients · Min GPA · English Requirement · Source Language · Open Date · Deadline · Date Confidence · status · Application Link · Source · Verification Status · Last Verified · Notes
                </p>
                <p>Rows upserted by <strong className="text-[#1D1D1F] dark:text-white">Scholarship ID</strong>. Status-only display gate recomputed automatically on import (and nightly).</p>
                <p>Only rows with <strong className="text-green-700 dark:text-green-400">status_effective ∈ {'{'}Opening Soon, Open, Closing Soon{'}'}</strong> appear publicly. Verification Status no longer gates visibility.</p>
              </div>

              {!tdReport && !tdImportResult && (
                <>
                  <div>
                    <label className="block text-sm font-medium text-[#1D1D1F] dark:text-white mb-1.5">
                      Choose file (.xlsx, .xls, or .csv)
                    </label>
                    <input
                      type="file"
                      accept={SPREADSHEET_ACCEPT}
                      onChange={e => { setTdImportFile(e.target.files?.[0] ?? null); setTdImportError(''); }}
                      className="block w-full text-sm text-[#6E6E73] dark:text-[#8E8E93] file:mr-4 file:py-2 file:px-4 file:rounded-lg file:border-0 file:text-sm file:font-medium file:bg-[#EEF3FD] file:text-[#2E6BE6] hover:file:bg-[#2E6BE6] hover:file:text-white file:cursor-pointer file:transition-colors"
                    />
                  </div>
                  <button
                    onClick={handleTdParse}
                    disabled={!tdImportFile || tdParsing}
                    className="flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#2E6BE6] hover:bg-[#1E57CC] text-white text-sm font-semibold transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    {tdParsing ? <Spinner size={4} /> : '🔍'} Parse & Preview
                  </button>
                  {tdImportFile && (
                    <span className="text-xs text-[#6E6E73] dark:text-[#8E8E93]">
                      {tdImportFile.name} · {(tdImportFile.size / 1024).toFixed(1)} KB
                    </span>
                  )}
                  {tdImportError && (
                    <p className="text-sm text-red-600 bg-red-50 dark:bg-red-900/20 rounded-lg px-3 py-2">⚠️ {tdImportError}</p>
                  )}
                </>
              )}

              {tdReport && !tdImportResult && (
                <div className="space-y-4">
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    {[
                      { label: 'Total rows', value: tdReport.totalRows, accent: false },
                      { label: 'Will upsert', value: tdReport.willInsert, accent: true },
                      { label: 'Skipped', value: tdReport.willSkip, accent: false },
                      { label: 'Dup IDs', value: tdReport.duplicateIds.length, accent: false },
                    ].map(({ label, value, accent }) => (
                      <div key={label} className="bg-[#F7F9FC] dark:bg-[#232B3E] rounded-xl p-4">
                        <div className="text-xs text-[#6E6E73] dark:text-[#8E8E93] mb-1">{label}</div>
                        <div className={`text-2xl font-bold ${accent ? 'text-[#2E6BE6]' : 'text-[#1D1D1F] dark:text-white'}`}>{value}</div>
                      </div>
                    ))}
                  </div>

                  {tdReport.missingColumns.length > 0 && (
                    <div className="text-sm text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-900/20 rounded-lg px-3 py-2">
                      ❌ <strong>Missing columns:</strong> {tdReport.missingColumns.join(', ')}.
                      <span className="block text-xs mt-1">Import is blocked: these fields would be blanked on every scholarship the sheet updates. Add the columns (they may be empty) and choose the file again.</span>
                    </div>
                  )}

                  {tdReport.unknownColumns.length > 0 && (
                    <p className="text-xs text-amber-700 bg-amber-50 dark:bg-amber-900/20 rounded-lg px-3 py-2">
                      ⚠️ Columns not recognised (ignored): {tdReport.unknownColumns.join(', ')}
                    </p>
                  )}

                  {tdReport.duplicateIds.length > 0 && (
                    <p className="text-xs text-amber-700 bg-amber-50 dark:bg-amber-900/20 rounded-lg px-3 py-2">
                      ⚠️ Duplicate IDs in file (first occurrence kept): {tdReport.duplicateIds.join(', ')}
                    </p>
                  )}

                  {tdReport.willSkip > 0 && (
                    <details className="bg-[#F7F9FC] dark:bg-[#232B3E] rounded-xl px-4 py-3">
                      <summary className="text-xs font-semibold text-[#6E6E73] cursor-pointer">
                        Skipped rows ({tdReport.willSkip}) — click to expand
                      </summary>
                      <ul className="mt-2 space-y-0.5">
                        {tdReport.rows.filter((r: TdImportRow) => r.action === 'skip').map((r: TdImportRow) => (
                          <li key={r.rowNum} className="text-xs text-[#6E6E73]">
                            Row {r.rowNum}: {r.scholarship_name || r.scholarship_id || '(empty)'} — {r.skipReason}
                          </li>
                        ))}
                      </ul>
                    </details>
                  )}

                  <div className="flex gap-3 flex-wrap">
                    <button
                      onClick={handleTdImport}
                      disabled={tdImporting || tdReport.willInsert === 0 || tdReport.missingColumns.length > 0}
                      className="flex items-center gap-2 px-6 py-3 rounded-xl bg-[#2E6BE6] hover:bg-[#1E57CC] text-white text-sm font-semibold transition-colors disabled:opacity-40"
                    >
                      {tdImporting ? <Spinner size={4} /> : '✅'} Import {tdReport.willInsert} rows to database
                    </button>
                    <button onClick={resetTdImport} disabled={tdImporting} className="px-4 py-3 rounded-xl border border-[#E5E5EA] text-sm text-[#6E6E73] hover:border-[#2E6BE6] transition-colors disabled:opacity-40">
                      ← Choose another file
                    </button>
                  </div>
                  {tdImportProgress && <TdImportProgressBar {...tdImportProgress} />}
                </div>
              )}

              {tdImportResult && (() => {
                const outcome = importOutcome(tdImportResult);
                const head = outcome === 'complete'
                  ? { icon: '✅', title: 'Import complete', tone: 'text-[#1D1D1F] dark:text-white' }
                  : outcome === 'partial'
                    ? { icon: '⚠️', title: 'Completed with errors', tone: 'text-amber-700 dark:text-amber-300' }
                    : { icon: '❌', title: 'Import failed', tone: 'text-red-700 dark:text-red-300' };
                return (
                <div className="space-y-4">
                  <div className="flex items-center gap-3" role="status">
                    <span className="text-2xl" aria-hidden>{head.icon}</span>
                    <div>
                      <h3 className={`font-semibold ${head.tone}`}>{head.title}</h3>
                      <p className="text-sm text-[#6E6E73] dark:text-[#A1A1A6]">
                        {tdImportResult.inserted} inserted · {tdImportResult.updated} updated · {tdImportResult.skipped} skipped
                        {tdImportResult.protected > 0 && <> · <span className="text-amber-600 font-medium">{tdImportResult.protected} verified rows kept</span></>}
                        {' · '}{tdImportResult.errors.length} row errors
                        {tdImportResult.totalBatches > 1 && <> · {tdImportResult.totalBatches - tdImportResult.failedBatches.length}/{tdImportResult.totalBatches} batches</>}
                      </p>
                    </div>
                  </div>

                  {tdImportResult.failedBatches.length > 0 && (
                    <div className="bg-red-50 dark:bg-red-900/20 rounded-xl p-4 space-y-2">
                      <p className="text-sm font-semibold text-red-700 dark:text-red-300">
                        {tdImportResult.failedBatches.length} batch{tdImportResult.failedBatches.length > 1 ? 'es' : ''} not imported ({tdImportResult.failedBatches.reduce((n, f) => n + f.rows.length, 0)} rows)
                      </p>
                      <ul className="space-y-0.5">
                        {tdImportResult.failedBatches.map(f => (
                          <li key={f.index} className="text-xs text-red-700 dark:text-red-300">
                            Batch {f.index}/{tdImportResult.totalBatches} (rows {f.rows[0]?.rowNum}–{f.rows[f.rows.length - 1]?.rowNum}): {f.message}
                          </li>
                        ))}
                      </ul>
                      <button
                        onClick={retryTdFailedBatches}
                        disabled={tdImporting}
                        className="flex items-center gap-2 px-4 py-2 rounded-lg bg-[#2E6BE6] hover:bg-[#1E57CC] text-white text-sm font-semibold disabled:opacity-40"
                      >
                        {tdImporting ? <Spinner size={4} /> : '↻'} Retry failed batches
                      </button>
                      {tdImportProgress && <TdImportProgressBar {...tdImportProgress} />}
                    </div>
                  )}

                  {tdImportResult.errors.length > 0 && (
                    <details open={tdImportResult.errors.length <= 20} className="bg-red-50 dark:bg-red-900/20 rounded-xl p-4">
                      <summary className="text-sm font-semibold text-red-700 dark:text-red-300 cursor-pointer">
                        Row errors ({tdImportResult.errors.length})
                      </summary>
                      <ul className="mt-2 space-y-0.5">
                        {tdImportResult.errors.map((e, i) => (
                          <li key={i} className="text-xs text-red-700 dark:text-red-300">
                            {e.rowNum !== null && <>Row {e.rowNum} · </>}
                            {e.scholarship_id && <strong>{e.scholarship_id}</strong>}
                            {(e.rowNum !== null || e.scholarship_id) && ': '}{e.reason}
                          </li>
                        ))}
                      </ul>
                    </details>
                  )}
                  <button onClick={resetTdImport} disabled={tdImporting} className="text-sm text-[#2E6BE6] hover:underline disabled:opacity-40">
                    ← Import another file
                  </button>
                </div>
                );
              })()}
            </div>
          </div>
        )}

        {/* ════════════════════════════════════════════════════════════════
            TAB AWARDS / ผลการได้ทุน
            Summary tiles, filters, the users ↔ outcomes table, a manual
            "Add outcome" form, the consent-gated CSV export, and the LINE
            survey trigger.
        ════════════════════════════════════════════════════════════════ */}
        {/* Recruitment — enrollment counts only. Deliberately separate from the
            Awards tab, which DOES show outcomes: keeping them apart makes it
            obvious that nothing on this tab is split by arm (PREREG §8). */}
        {tab === 'recruitment' && (
          <div className="bg-white dark:bg-[#1D1D1F] border border-[#E5E5EA] dark:border-[#3A3A3C] rounded-xl p-5">
            <RecruitmentProgress />
          </div>
        )}

        {tab === 'awards' && (
          <div className="space-y-6">

            {/* ── Summary tiles ─────────────────────────────────────────── */}
            <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
              <StatCard label="บัญชีทั้งหมด / Accounts"     value={awardStats?.total_accounts ?? 0} icon="👥" />
              <StatCard
                label={`โปรไฟล์สมบูรณ์ / Completed profiles (${formatAwardRate(awardStats?.profile_completion_rate ?? null)})`}
                value={awardStats?.total_profiles ?? 0}
                icon="✅"
              />
              <StatCard label="กดสมัครทุน / Apply clicks (total)" value={awardStats?.total_apply_clicks ?? 0} icon="🖱️" />
              <StatCard label="ได้รับทุน / Awarded"         value={awardStats?.total_awarded ?? 0} icon="🎓" accent />
              <StatCard label="มูลค่ารวม / Total THB"       value={(awardStats?.total_thb_awarded ?? 0).toLocaleString('en-US')} icon="฿" />
              <StatCard label="อัตราได้ทุน / Award rate"    value={formatAwardRate(awardStats?.award_rate ?? null)} icon="📈" />
            </div>

            <p className="mt-2 text-[11px] leading-relaxed text-[#6E6E73] dark:text-[#8E8E93]">
              ℹ️ <strong>Apply clicks are complete from 23 Aug 2026.</strong> Before that date only the
              tracker page logged them — the scholarship detail pages and the 7-step checklist did not,
              so earlier totals undercount by an unknown amount. Nothing has been backfilled or estimated.
              Clicks from LINE reminder messages are never counted: they leave the site directly.
            </p>

            <p className="mt-1 text-[11px] leading-relaxed text-[#6E6E73] dark:text-[#8E8E93]">
              ℹ️ <strong>Accounts</strong> counts auth users. <strong>Completed profiles</strong> counts
              students who finished onboarding — the gap is drop-off in the wizard, not missing data.
            </p>

            {/* ── Filters ───────────────────────────────────────────────── */}
            <div className="bg-white dark:bg-[#1D1D1F] rounded-2xl border border-[#E5E5EA] dark:border-[#3A3A3C] p-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
                <input
                  type="text" placeholder="ค้นหา / Search name, email, scholarship…"
                  value={fSearch} onChange={e => setFSearch(e.target.value)}
                  className="lg:col-span-2 px-3 py-2 rounded-lg border border-[#E5E5EA] dark:border-[#3A3A3C] text-sm bg-white dark:bg-[#232B3E] focus:outline-none focus:ring-2 focus:ring-[#2E6BE6] text-[#1D1D1F] dark:text-white"
                />
                <select value={fStatus} onChange={e => setFStatus(e.target.value)}
                  className="px-3 py-2 rounded-lg border border-[#E5E5EA] dark:border-[#3A3A3C] text-sm bg-white dark:bg-[#232B3E] text-[#1D1D1F] dark:text-white">
                  <option value="">สถานะทั้งหมด / All statuses</option>
                  {OUTCOME_STATUSES.map(st => (
                    <option key={st} value={st}>{STATUS_LABELS[st].th} / {STATUS_LABELS[st].en}</option>
                  ))}
                </select>
                <select value={fRegion} onChange={e => setFRegion(e.target.value)}
                  className="px-3 py-2 rounded-lg border border-[#E5E5EA] dark:border-[#3A3A3C] text-sm bg-white dark:bg-[#232B3E] text-[#1D1D1F] dark:text-white">
                  <option value="">ทุกภาค / All regions</option>
                  {REGIONS.map(r => (
                    <option key={r} value={r}>{regionLabel(r, 'th')} / {r}</option>
                  ))}
                </select>
                <select value={fProvince} onChange={e => setFProvince(e.target.value)}
                  className="px-3 py-2 rounded-lg border border-[#E5E5EA] dark:border-[#3A3A3C] text-sm bg-white dark:bg-[#232B3E] text-[#1D1D1F] dark:text-white">
                  <option value="">ทุกจังหวัด / All provinces</option>
                  {PROVINCES.map(pv => (
                    <option key={pv.value} value={pv.value}>{pv.th} / {pv.en}</option>
                  ))}
                </select>
                <div className="flex gap-2">
                  <input type="date" value={fFrom} onChange={e => setFFrom(e.target.value)}
                    className="w-full px-2 py-2 rounded-lg border border-[#E5E5EA] dark:border-[#3A3A3C] text-sm bg-white dark:bg-[#232B3E] text-[#1D1D1F] dark:text-white" />
                  <input type="date" value={fTo} onChange={e => setFTo(e.target.value)}
                    className="w-full px-2 py-2 rounded-lg border border-[#E5E5EA] dark:border-[#3A3A3C] text-sm bg-white dark:bg-[#232B3E] text-[#1D1D1F] dark:text-white" />
                </div>
              </div>

              <div className="flex flex-wrap gap-3 mt-3">
                <button onClick={() => { fetchAwards(); fetchAwardStats(); }} disabled={awardsLoading}
                  className="px-4 py-2 rounded-lg bg-[#2E6BE6] text-white text-sm font-medium disabled:opacity-50 hover:bg-[#2558BF] transition-colors">
                  {awardsLoading ? <Spinner /> : 'ค้นหา / Apply filters'}
                </button>
                <button
                  onClick={() => { setFStatus(''); setFProvince(''); setFRegion(''); setFFrom(''); setFTo(''); setFSearch(''); }}
                  className="px-4 py-2 rounded-lg border border-[#E5E5EA] dark:border-[#3A3A3C] text-sm font-medium text-[#1D1D1F] dark:text-white">
                  ล้าง / Clear
                </button>
                <div className="flex-1" />
                <button onClick={() => setShowAddForm(v => !v)}
                  className="px-4 py-2 rounded-lg border border-[#E5E5EA] dark:border-[#3A3A3C] text-sm font-medium text-[#1D1D1F] dark:text-white">
                  {showAddForm ? '× ปิด / Close' : '➕ บันทึกผลทุน / Add outcome'}
                </button>
                <a href={`/api/admin/outcomes/export?${awardQuery()}`}
                  className="px-4 py-2 rounded-lg bg-[#1D1D1F] dark:bg-white text-white dark:text-[#1D1D1F] text-sm font-medium hover:opacity-90 transition-opacity">
                  ⬇︎ ส่งออก CSV / Export CSV
                </a>
              </div>

              <p className="mt-3 text-xs text-[#6E6E73] dark:text-[#8E8E93]">
                🔒 การส่งออกมีเฉพาะผู้ที่ยินยอมให้ใช้ข้อมูลเพื่อการวิจัย และรหัสผู้ใช้ถูกเข้ารหัสแบบไม่ระบุตัวตน ·
                Export includes only students who consented to research use; user IDs are pseudonymised.
              </p>
            </div>

            {/* ── Manual "Add outcome" ──────────────────────────────────── */}
            {showAddForm && (
              <form onSubmit={handleAddOutcome}
                className="bg-white dark:bg-[#1D1D1F] rounded-2xl border border-[#E5E5EA] dark:border-[#3A3A3C] p-5">
                <SectionHead>บันทึกผลทุนด้วยตนเอง / Add outcome</SectionHead>
                <p className="text-sm text-[#6E6E73] dark:text-[#8E8E93] mb-4">
                  บันทึกเป็น source=&apos;admin&apos; · Saved with source=&apos;admin&apos;. Re-saving the same
                  student and scholarship updates the existing record rather than duplicating it.
                  Research consent can only be granted by the student, never here.
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-[#6E6E73] dark:text-[#8E8E93] mb-1">ผู้ใช้ / User ID</label>
                    <input type="text" required value={outcomeForm.user_id} placeholder="uuid"
                      onChange={e => setOutcomeForm({ ...outcomeForm, user_id: e.target.value })}
                      className="w-full px-3 py-2 rounded-lg border border-[#E5E5EA] dark:border-[#3A3A3C] text-sm bg-white dark:bg-[#232B3E] text-[#1D1D1F] dark:text-white" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#6E6E73] dark:text-[#8E8E93] mb-1">ทุน / Scholarship ID</label>
                    <input type="text" required value={outcomeForm.scholarship_id} placeholder="TD-0001"
                      onChange={e => setOutcomeForm({ ...outcomeForm, scholarship_id: e.target.value })}
                      className="w-full px-3 py-2 rounded-lg border border-[#E5E5EA] dark:border-[#3A3A3C] text-sm bg-white dark:bg-[#232B3E] text-[#1D1D1F] dark:text-white" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#6E6E73] dark:text-[#8E8E93] mb-1">สถานะ / Status</label>
                    <select value={outcomeForm.status}
                      onChange={e => setOutcomeForm({ ...outcomeForm, status: e.target.value as OutcomeStatus })}
                      className="w-full px-3 py-2 rounded-lg border border-[#E5E5EA] dark:border-[#3A3A3C] text-sm bg-white dark:bg-[#232B3E] text-[#1D1D1F] dark:text-white">
                      {OUTCOME_STATUSES.map(st => (
                        <option key={st} value={st}>{STATUS_LABELS[st].th} / {STATUS_LABELS[st].en}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#6E6E73] dark:text-[#8E8E93] mb-1">จำนวนเงิน / Amount (THB)</label>
                    <input type="number" min="0" step="1" value={outcomeForm.amount_thb} placeholder="50000"
                      onChange={e => setOutcomeForm({ ...outcomeForm, amount_thb: e.target.value })}
                      className="w-full px-3 py-2 rounded-lg border border-[#E5E5EA] dark:border-[#3A3A3C] text-sm bg-white dark:bg-[#232B3E] text-[#1D1D1F] dark:text-white" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#6E6E73] dark:text-[#8E8E93] mb-1">หมายเหตุ / Note</label>
                    <input type="text" value={outcomeForm.note}
                      onChange={e => setOutcomeForm({ ...outcomeForm, note: e.target.value })}
                      className="w-full px-3 py-2 rounded-lg border border-[#E5E5EA] dark:border-[#3A3A3C] text-sm bg-white dark:bg-[#232B3E] text-[#1D1D1F] dark:text-white" />
                  </div>
                </div>
                <button type="submit" disabled={outcomeSaving}
                  className="mt-4 px-5 py-2 rounded-lg bg-[#2E6BE6] text-white text-sm font-medium disabled:opacity-50 hover:bg-[#2558BF] transition-colors">
                  {outcomeSaving ? <Spinner /> : 'บันทึก / Save outcome'}
                </button>
              </form>
            )}

            {/* ── LINE survey trigger ───────────────────────────────────── */}
            <div className="bg-white dark:bg-[#1D1D1F] rounded-2xl border border-[#E5E5EA] dark:border-[#3A3A3C] p-5">
              <SectionHead>ส่งแบบสอบถามทาง LINE / Send LINE survey</SectionHead>
              <p className="text-sm text-[#6E6E73] dark:text-[#8E8E93] mb-4">
                ถามนักเรียนว่าได้รับทุนหรือไม่ · Pushes the outcome question with four quick replies.
                The student must have a linked LINE account. Skipped if they were asked about the same
                scholarship in the last 30 days, unless you override.
              </p>
              <div className="flex flex-wrap gap-3 items-end">
                <div className="flex-1 min-w-[220px]">
                  <label className="block text-xs font-medium text-[#6E6E73] dark:text-[#8E8E93] mb-1">ผู้ใช้ / User ID</label>
                  <input type="text" value={surveyUserId} placeholder="uuid"
                    onChange={e => setSurveyUserId(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-[#E5E5EA] dark:border-[#3A3A3C] text-sm bg-white dark:bg-[#232B3E] focus:outline-none focus:ring-2 focus:ring-[#2E6BE6] text-[#1D1D1F] dark:text-white" />
                </div>
                <div className="flex-1 min-w-[220px]">
                  <label className="block text-xs font-medium text-[#6E6E73] dark:text-[#8E8E93] mb-1">ทุน / Scholarship ID</label>
                  <input type="text" value={surveyScholarshipId} placeholder="TD-0001"
                    onChange={e => setSurveyScholarshipId(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-[#E5E5EA] dark:border-[#3A3A3C] text-sm bg-white dark:bg-[#232B3E] focus:outline-none focus:ring-2 focus:ring-[#2E6BE6] text-[#1D1D1F] dark:text-white" />
                </div>
                <label className="flex items-center gap-2 text-sm text-[#6E6E73] dark:text-[#8E8E93] pb-2">
                  <input type="checkbox" checked={surveyForce} onChange={e => setSurveyForce(e.target.checked)} />
                  ข้ามกฎ 30 วัน / Override 30-day guard
                </label>
                <button onClick={handleSendSurvey} disabled={surveySending}
                  className="px-5 py-2 rounded-lg bg-[#2E6BE6] text-white text-sm font-medium disabled:opacity-50 hover:bg-[#2558BF] transition-colors">
                  {surveySending ? <Spinner /> : 'ส่งแบบสอบถาม / Send'}
                </button>
              </div>
            </div>

            {/* ── Awards table ──────────────────────────────────────────── */}
            <div className="bg-white dark:bg-[#1D1D1F] rounded-2xl border border-[#E5E5EA] dark:border-[#3A3A3C] overflow-hidden">
              <div className="flex flex-wrap gap-3 items-center p-4 border-b border-[#E5E5EA] dark:border-[#3A3A3C]">
                <SectionHead>ผลการได้ทุน / Outcomes</SectionHead>
                <span className="text-sm text-[#6E6E73] dark:text-[#8E8E93]">
                  {awards.length} {awards.length === 1 ? 'record' : 'records'}
                </span>
              </div>

              {awardsError && (
                <p className="px-4 py-3 text-sm text-red-600">
                  {awardsError} — run scripts/20260822_v14_line_outcome_survey.sql and
                  scripts/20260823_v15_admin_awards.sql in Supabase.
                </p>
              )}

              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-[#F5F5F7] dark:bg-[#232B3E] text-[#6E6E73] dark:text-[#8E8E93]">
                    <tr>
                      <th className="px-3 py-2 text-left font-medium">ผู้ใช้ / Student</th>
                      <th className="px-3 py-2 text-left font-medium">ทุน / Scholarship</th>
                      <th className="px-3 py-2 text-center font-medium">สถานะ / Status</th>
                      <th className="px-3 py-2 text-right font-medium">จำนวนเงิน / Amount</th>
                      <th className="px-3 py-2 text-left font-medium">จังหวัด / Province</th>
                      <th className="px-3 py-2 text-left font-medium">ระดับ / Level</th>
                      <th className="px-3 py-2 text-left font-medium">วันที่ / Reported</th>
                      <th className="px-3 py-2 text-center font-medium">ที่มา / Source</th>
                      <th className="px-3 py-2 text-center font-medium">ยินยอม / Consent</th>
                    </tr>
                  </thead>
                  <tbody>
                    {awards.map(a => (
                      <tr key={a.id} className="border-t border-[#E5E5EA] dark:border-[#3A3A3C]">
                        <td className="px-3 py-2 max-w-[200px] text-[#1D1D1F] dark:text-white">
                          <div className="truncate" title={a.display_name ?? a.user_id}>
                            {a.display_name ?? '—'}
                          </div>
                          <div className="truncate text-xs text-[#6E6E73] dark:text-[#8E8E93]" title={a.email ?? ''}>
                            {a.email ?? a.user_id.slice(0, 8)}
                          </div>
                        </td>
                        <td className="px-3 py-2 max-w-[220px] truncate text-[#1D1D1F] dark:text-white"
                            title={a.scholarship_name ?? a.scholarship_id}>
                          {a.scholarship_name ?? a.scholarship_id}
                        </td>
                        <td className="px-3 py-2 text-center">
                          <span className={`inline-block px-2 py-0.5 rounded-full text-xs font-medium whitespace-nowrap ${OUTCOME_PILL[a.status] ?? ''}`}>
                            {STATUS_LABELS[a.status]?.th ?? a.status}
                          </span>
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums text-[#1D1D1F] dark:text-white">
                          {a.amount_thb === null ? '—' : a.amount_thb.toLocaleString('en-US')}
                        </td>
                        <td className="px-3 py-2 text-[#6E6E73] dark:text-[#8E8E93] whitespace-nowrap">
                          {a.province ?? '—'}
                          {a.region && <span className="block text-xs">{regionLabel(a.region, 'th')}</span>}
                        </td>
                        <td className="px-3 py-2 text-[#6E6E73] dark:text-[#8E8E93]">{a.education_level ?? '—'}</td>
                        <td className="px-3 py-2 text-[#6E6E73] dark:text-[#8E8E93] whitespace-nowrap">
                          {a.reported_at.slice(0, 10)}
                        </td>
                        <td className="px-3 py-2 text-center text-xs text-[#6E6E73] dark:text-[#8E8E93]">
                          {SOURCE_LABELS[a.source]?.en ?? a.source}
                        </td>
                        <td className="px-3 py-2 text-center">{a.consent_research ? '✅' : '—'}</td>
                      </tr>
                    ))}
                    {!awardsLoading && awards.length === 0 && (
                      <tr><td colSpan={9} className="px-3 py-8 text-center text-[#6E6E73] dark:text-[#8E8E93]">
                        ยังไม่มีข้อมูล / No outcomes match these filters.
                      </td></tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

      </div>

      {/* ── Toast ─────────────────────────────────────────────────────────── */}
      {toast && (
        <div className="fixed top-6 right-6 z-50 bg-[#1D1D1F] dark:bg-white text-white dark:text-[#1D1D1F] text-sm font-medium px-5 py-3 rounded-xl shadow-2xl max-w-sm">
          {toast}
        </div>
      )}

      {/* ── Bulk confirm dialog ────────────────────────────────────────────── */}
      {bulkConfirm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 px-4">
          <div className="bg-white dark:bg-[#1D1D1F] rounded-2xl border border-[#E5E5EA] dark:border-[#3A3A3C] p-6 max-w-sm w-full space-y-4 shadow-2xl">
            <h3 className="font-semibold text-[#1D1D1F] dark:text-white text-lg">
              {bulkConfirm.action === 'verify' ? '✓ Mark as Verified'
                : bulkConfirm.action === 'unverify' ? 'Unverify'
                : `Set Status: ${bulkConfirm.status}`}
            </h3>
            <p className="text-sm text-[#6E6E73] dark:text-[#8E8E93]">
              Apply to <strong className="text-[#1D1D1F] dark:text-white">{bulkConfirm.count} scholarship{bulkConfirm.count !== 1 ? 's' : ''}</strong>?
              {bulkConfirm.action === 'verify' && ' This sets verification_status = "verified" and last_verified = today (admin-only — does not change visibility).'}
              {bulkConfirm.action === 'unverify' && ' This resets verification_status to "Auto-extracted (confirm deadline + link)" (admin-only — does not change visibility).'}
              {bulkConfirm.action === 'set_status' && ` This changes status to "${bulkConfirm.status}". Ignored if the row has both Open Date and Deadline set (those compute status_effective automatically). is_displayed is recomputed.`}
            </p>
            <div className="flex gap-3">
              <button
                onClick={applyBulkAction}
                disabled={bulkWorking}
                className="flex-1 flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#2E6BE6] hover:bg-[#1E57CC] text-white text-sm font-semibold transition-colors disabled:opacity-50"
              >
                {bulkWorking ? <Spinner size={4} /> : null} Apply
              </button>
              <button
                onClick={() => setBulkConfirm(null)}
                disabled={bulkWorking}
                className="flex-1 px-4 py-2.5 rounded-xl border border-[#E5E5EA] dark:border-[#3A3A3C] text-sm font-medium text-[#6E6E73] hover:border-[#2E6BE6] transition-colors"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Inline edit drawer ─────────────────────────────────────────────── */}
      {editRow && editForm && (
        <div className="fixed inset-0 z-50 flex">
          <div className="flex-1 bg-black/40" onClick={() => { setEditRow(null); setEditForm(null); }} />
          <div className="w-full max-w-md bg-white dark:bg-[#1D1D1F] border-l border-[#E5E5EA] dark:border-[#3A3A3C] flex flex-col shadow-2xl overflow-y-auto">
            {/* Header */}
            <div className="px-6 py-4 border-b border-[#E5E5EA] dark:border-[#3A3A3C] flex items-start justify-between gap-3">
              <div>
                <div className="text-xs text-[#ADADB8] font-mono mb-0.5">{editRow.scholarship_id}</div>
                <h3 className="font-semibold text-[#1D1D1F] dark:text-white text-sm leading-snug">
                  {editRow.scholarship_name_en ?? editRow.scholarship_name}
                </h3>
                {editRow.scholarship_name_th && (
                  <p className="text-xs text-[#6E6E73] mt-0.5">{editRow.scholarship_name_th}</p>
                )}
                <p className="text-xs text-[#ADADB8] mt-0.5">
                  {editRow.funder_en ?? editRow.funder}{editRow.funder_th ? ` · ${editRow.funder_th}` : ''}
                </p>
              </div>
              <button onClick={() => { setEditRow(null); setEditForm(null); }}
                className="text-[#6E6E73] hover:text-[#1D1D1F] dark:hover:text-white text-xl leading-none shrink-0 mt-0.5">
                ✕
              </button>
            </div>

            {/* Quick links */}
            <div className="px-6 py-3 border-b border-[#F5F5F7] dark:border-[#3A3A3C] flex gap-3 flex-wrap">
              {(editRow.source_url ?? editRow.source) && (
                <a href={(editRow.source_url ?? editRow.source)!} target="_blank" rel="noopener noreferrer"
                  className="text-xs text-[#2E6BE6] hover:underline flex items-center gap-1">
                  🔗 Source ↗
                </a>
              )}
              {(editForm.application_url || editRow.application_url || editRow.application_link) && (
                <a href={(editForm.application_url || editRow.application_url || editRow.application_link)!} target="_blank" rel="noopener noreferrer"
                  className="text-xs text-[#2E6BE6] hover:underline flex items-center gap-1">
                  📝 Apply ↗
                </a>
              )}
            </div>

            {/* Current display gate status */}
            <div className={`mx-6 mt-4 px-3 py-2 rounded-lg text-xs ${editRow.is_displayed ? 'bg-green-50 text-green-700 dark:bg-green-900/20 dark:text-green-400' : 'bg-red-50 text-red-600 dark:bg-red-900/20 dark:text-red-400'}`}>
              Currently: {editRow.is_displayed ? '✓ Displayed' : '✗ Hidden'} — {editRow.display_reason ?? '—'}
            </div>

            {/* Form fields */}
            <div className="px-6 py-4 space-y-4 flex-1">
              <div>
                <label className="block text-xs font-medium text-[#1D1D1F] dark:text-white mb-1">
                  Verification Status <span className="font-normal text-[#ADADB8]">(admin-only — does NOT affect visibility)</span>
                </label>
                <input
                  type="text"
                  value={editForm.verification_status}
                  onChange={e => setEditForm(f => f ? { ...f, verification_status: e.target.value } : f)}
                  placeholder='e.g. "verified" or "Auto-extracted (confirm deadline + link)"'
                  className="w-full px-3 py-2 rounded-lg border border-[#E5E5EA] dark:border-[#3A3A3C] text-sm bg-white dark:bg-[#232B3E] text-[#1D1D1F] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#2E6BE6]"
                />
                <div className="flex gap-2 mt-1.5">
                  <button onClick={() => setEditForm(f => f ? { ...f, verification_status: 'verified' } : f)}
                    className="text-[10px] px-2 py-1 rounded bg-green-50 text-green-700 hover:bg-green-100 transition-colors">
                    → verified
                  </button>
                  <button onClick={() => setEditForm(f => f ? { ...f, verification_status: 'Auto-extracted (confirm deadline + link)' } : f)}
                    className="text-[10px] px-2 py-1 rounded bg-[#F7F9FC] text-[#6E6E73] hover:bg-[#E5E5EA] transition-colors">
                    → Auto-extracted
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#1D1D1F] dark:text-white mb-1">
                  Status <span className="font-normal text-[#ADADB8]">(drives status_effective / visibility)</span>
                </label>
                <select
                  value={editForm.status}
                  onChange={e => setEditForm(f => f ? { ...f, status: e.target.value } : f)}
                  className="w-full px-3 py-2 rounded-lg border border-[#E5E5EA] dark:border-[#3A3A3C] text-sm bg-white dark:bg-[#232B3E] text-[#1D1D1F] dark:text-white focus:outline-none"
                >
                  <option value="">— select —</option>
                  <option value="Opening Soon">Opening Soon</option>
                  <option value="Open">Open</option>
                  <option value="Closing Soon">Closing Soon</option>
                  <option value="Closed">Closed</option>
                </select>
                <p className="text-[10px] text-[#ADADB8] mt-1">
                  Ignored when both Open Date and Deadline are set — those dates compute status_effective automatically.
                </p>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#1D1D1F] dark:text-white mb-1">Open Date</label>
                  <input
                    type="date"
                    value={editForm.open_date}
                    onChange={e => setEditForm(f => f ? { ...f, open_date: e.target.value } : f)}
                    className="w-full px-3 py-2 rounded-lg border border-[#E5E5EA] dark:border-[#3A3A3C] text-sm bg-white dark:bg-[#232B3E] text-[#1D1D1F] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#2E6BE6]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#1D1D1F] dark:text-white mb-1">Date Confidence</label>
                  <select
                    value={editForm.date_confidence}
                    onChange={e => setEditForm(f => f ? { ...f, date_confidence: e.target.value } : f)}
                    className="w-full px-3 py-2 rounded-lg border border-[#E5E5EA] dark:border-[#3A3A3C] text-sm bg-white dark:bg-[#232B3E] text-[#1D1D1F] dark:text-white focus:outline-none"
                  >
                    <option value="">— none —</option>
                    <option value="Confirmed">Confirmed</option>
                    <option value="Estimated">Estimated</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#1D1D1F] dark:text-white mb-1">
                  Deadline (raw text — re-parsed automatically)
                </label>
                <input
                  type="text"
                  value={editForm.deadline_raw}
                  onChange={e => setEditForm(f => f ? { ...f, deadline_raw: e.target.value } : f)}
                  placeholder='e.g. "2026-03-31" or "rolling"'
                  className="w-full px-3 py-2 rounded-lg border border-[#E5E5EA] dark:border-[#3A3A3C] text-sm bg-white dark:bg-[#232B3E] text-[#1D1D1F] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#2E6BE6]"
                />
                <p className="text-[10px] text-[#ADADB8] mt-1">
                  Current parsed: {editRow.deadline_date ?? (editRow.deadline_is_rolling ? 'rolling' : editRow.deadline_note ?? '—')}
                </p>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#1D1D1F] dark:text-white mb-1">Application URL</label>
                <input
                  type="url"
                  value={editForm.application_url}
                  onChange={e => setEditForm(f => f ? { ...f, application_url: e.target.value } : f)}
                  className="w-full px-3 py-2 rounded-lg border border-[#E5E5EA] dark:border-[#3A3A3C] text-sm bg-white dark:bg-[#232B3E] text-[#1D1D1F] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#2E6BE6]"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-[#1D1D1F] dark:text-white mb-1">Notes</label>
                <textarea
                  value={editForm.notes}
                  onChange={e => setEditForm(f => f ? { ...f, notes: e.target.value } : f)}
                  rows={3}
                  className="w-full px-3 py-2 rounded-lg border border-[#E5E5EA] dark:border-[#3A3A3C] text-sm bg-white dark:bg-[#232B3E] text-[#1D1D1F] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#2E6BE6] resize-y"
                />
              </div>
            </div>

            {/* Footer */}
            <div className="px-6 py-4 border-t border-[#E5E5EA] dark:border-[#3A3A3C] flex gap-3">
              <button
                onClick={handleSaveEdit}
                disabled={editSaving}
                className="flex-1 flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#2E6BE6] hover:bg-[#1E57CC] text-white text-sm font-semibold transition-colors disabled:opacity-50"
              >
                {editSaving ? <Spinner size={4} /> : null} Save
              </button>
              <button
                onClick={() => { setEditRow(null); setEditForm(null); }}
                className="flex-1 px-4 py-2.5 rounded-xl border border-[#E5E5EA] dark:border-[#3A3A3C] text-sm font-medium text-[#6E6E73] hover:border-[#2E6BE6] transition-colors"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Delete protection modal ─────────────────────────────────────────── */}
      {deleteCheckId && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 px-4">
          <div className="bg-white dark:bg-[#1D1D1F] rounded-2xl border border-[#E5E5EA] dark:border-[#3A3A3C] p-6 max-w-md w-full space-y-4">
            <h3 className="font-semibold text-[#1D1D1F] dark:text-white">⚠️ Active Applications</h3>
            <p className="text-sm text-[#6E6E73] dark:text-[#8E8E93]">{deleteCheckMsg}</p>
            <p className="text-sm text-[#6E6E73] dark:text-[#8E8E93]">
              Deactivating will hide this scholarship from students. Students who already saved or applied will still see it in their tracker. Are you sure?
            </p>
            <div className="flex gap-3">
              <button
                onClick={async () => {
                  const id = deleteCheckId;
                  setDeleteCheckId(null);
                  setTogglingId(id);
                  await supabase.from('scholarships').update({ is_active: false }).eq('id', id);
                  setScholarships(prev => prev.map(x => x.id === id ? { ...x, is_active: false } : x));
                  setTogglingId(null);
                }}
                className="flex-1 px-4 py-2 rounded-xl bg-red-600 hover:bg-red-700 text-white text-sm font-semibold transition-colors"
              >
                Deactivate Anyway
              </button>
              <button
                onClick={() => setDeleteCheckId(null)}
                className="flex-1 px-4 py-2 rounded-xl border border-[#E5E5EA] dark:border-[#3A3A3C] text-sm font-medium text-[#6E6E73] hover:border-[#2E6BE6] transition-colors"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

    </main>
  );
}

// ── Reusable field components ────────────────────────────────────────────────

function Field({ label, value, onChange, type = 'text', placeholder = '' }: {
  label: string; value: string; onChange: (v: string) => void;
  type?: string; placeholder?: string;
}) {
  return (
    <div>
      <label className="block text-sm font-medium text-[#1D1D1F] dark:text-white mb-1">{label}</label>
      <input type={type} value={value} onChange={e => onChange(e.target.value)} placeholder={placeholder}
        className="w-full px-3 py-2 rounded-lg border border-[#E5E5EA] dark:border-[#3A3A3C] text-sm bg-white dark:bg-[#232B3E] text-[#1D1D1F] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#2E6BE6]"
      />
    </div>
  );
}

function TextareaField({ label, value, onChange }: {
  label: string; value: string; onChange: (v: string) => void;
}) {
  return (
    <div>
      <label className="block text-sm font-medium text-[#1D1D1F] dark:text-white mb-1">{label}</label>
      <textarea value={value} onChange={e => onChange(e.target.value)} rows={3}
        className="w-full px-3 py-2 rounded-lg border border-[#E5E5EA] dark:border-[#3A3A3C] text-sm bg-white dark:bg-[#232B3E] text-[#1D1D1F] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#2E6BE6] resize-y"
      />
    </div>
  );
}

// ── Import preview table ─────────────────────────────────────────────────────

const ACTION_PILL: Record<string, string> = {
  insert: 'bg-green-50 text-green-700 dark:bg-green-900/20 dark:text-green-400',
  update: 'bg-blue-50 text-blue-700 dark:bg-blue-900/20 dark:text-blue-400',
  skip:   'bg-[#F7F9FC] text-[#6E6E73] dark:bg-[#232B3E] dark:text-[#8E8E93]',
};

function ImportPreviewTable({ rows }: { rows: ParsedRow[] }) {
  if (rows.length === 0) return null;
  return (
    <div className="overflow-x-auto mt-2">
      <table className="w-full text-xs">
        <thead>
          <tr className="border-b border-[#E5E5EA] dark:border-[#3A3A3C] bg-[#F7F9FC] dark:bg-[#232B3E]">
            {['Row', 'ชื่อทุน', 'ผู้ให้ทุน', 'Action', 'Notes'].map((h, i) => (
              <th key={h}
                className={`px-3 py-2 font-medium text-[#6E6E73] dark:text-[#8E8E93] ${i < 2 ? 'text-left' : 'text-center'}`}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map(r => {
            const effectiveAction = r.action === 'skip' ? 'skip'
              : r.conflictResolution === 'skip' ? 'skip'
              : r.action;
            return (
              <tr key={r.rowNum}
                className="border-b border-[#F5F5F7] dark:border-[#3A3A3C] hover:bg-[#FAFAFA] dark:hover:bg-[#2C2C2E]">
                <td className="px-3 py-2 text-center text-[#ADADB8]">{r.rowNum}</td>
                <td className="px-3 py-2 max-w-[200px] truncate text-[#1D1D1F] dark:text-white" title={r.name_th}>
                  {r.name_th}
                </td>
                <td className="px-3 py-2 max-w-[160px] truncate text-[#6E6E73] dark:text-[#8E8E93]" title={r.funder_name_th}>
                  {r.funder_name_th}
                </td>
                <td className="px-3 py-2 text-center">
                  <span className={`inline-block px-2 py-0.5 rounded-full font-medium capitalize ${ACTION_PILL[effectiveAction] ?? ''}`}>
                    {effectiveAction}
                  </span>
                </td>
                <td className="px-3 py-2 text-[#6E6E73] dark:text-[#8E8E93] max-w-[240px]">
                  {r.skipReason && (
                    <span className="text-red-500 dark:text-red-400">{r.skipReason}</span>
                  )}
                  {r.autoFixed.length > 0 && (
                    <span className="text-amber-600 dark:text-amber-400">
                      {r.skipReason ? ' · ' : ''}{r.autoFixed.join(', ')}
                    </span>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function TdImportProgressBar({ done, total, index }: { done: number; total: number; index: number }) {
  const pct = total > 0 ? Math.round((done / total) * 100) : 0;
  return (
    <div className="space-y-1" aria-live="polite">
      <p className="text-xs text-[#6E6E73] dark:text-[#A1A1A6]">
        {done < total ? `Batch ${index}/${total}…` : `${total}/${total} batches sent`}
      </p>
      <div className="h-2 rounded-full bg-[#E5E5EA] dark:bg-[#3A3A3C] overflow-hidden" role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={done}>
        <div className="h-full bg-[#2E6BE6] transition-all" style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}
