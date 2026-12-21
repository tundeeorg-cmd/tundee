'use client';

import { useState, useEffect } from 'react';
import { createClient } from '@/lib/supabase/client';
import GuestSaveSheet from '@/components/tracker/GuestSaveSheet';
import { rememberPendingSave } from '@/lib/tracker/pendingSave';
import { logFunnelEvent } from '@/lib/research/funnel';
import { useLang } from '@/lib/LanguageContext';
import { notifyTrackedCountChanged, onTrackedCountChanged } from '@/lib/tracker/countBus';
import { addToWishlist } from '@/lib/analytics';

interface Props {
  scholarshipId: string;
  /** Shown in the sign-in sheet a guest's tap opens, so they see what they are saving. */
  scholarshipName?: string | null;
  size?: 'sm' | 'md';
  className?: string;
}

export default function TrackButton({ scholarshipId, scholarshipName, size = 'md', className = '' }: Props) {
  const supabase = createClient();
  const { lang } = useLang();

  const [tracked, setTracked] = useState(false);
  const [loading, setLoading] = useState(true);
  const [working, setWorking] = useState(false);
  const [trackId, setTrackId] = useState<string | null>(null);
  const [guestSheet, setGuestSheet] = useState(false);
  // Bumped when saved scholarships change elsewhere, e.g. PendingSaveResolver
  // saving a guest's tap after sign-in while this button is already on screen.
  const [refresh, setRefresh] = useState(0);
  useEffect(() => onTrackedCountChanged(() => setRefresh((n) => n + 1)), []);

  useEffect(() => {
    let cancelled = false;
    supabase.auth.getUser().then(({ data }) => {
      if (!data.user || cancelled) { setLoading(false); return; }
      supabase
        .from('tracked_scholarship')
        .select('id')
        .eq('user_id', data.user.id)
        .eq('scholarship_id', scholarshipId)
        .maybeSingle()
        .then(({ data: row }) => {
          if (cancelled) return;
          setTracked(!!row);
          setTrackId(row?.id ?? null);
          setLoading(false);
        });
    });
    return () => { cancelled = true; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scholarshipId, refresh]);

  async function toggle() {
    setWorking(true);
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) {
      // Not a jump to /auth: that lost half the students who reached it
      // (lib/tracker/pendingSave). Remember the scholarship, then ask here.
      rememberPendingSave(scholarshipId);
      setGuestSheet(true);
      setWorking(false);
      return;
    }
    if (tracked && trackId) {
      const { error } = await supabase
        .from('tracked_scholarship')
        .delete()
        .eq('id', trackId)
        .eq('user_id', user.id);
      if (!error) {
        setTracked(false); setTrackId(null);
        logFunnelEvent({ eventType: 'track_remove', scholarshipId, userId: user.id });
        notifyTrackedCountChanged();
      }
    } else {
      const { data, error } = await supabase
        .from('tracked_scholarship')
        .upsert({ user_id: user.id, scholarship_id: scholarshipId }, { onConflict: 'user_id,scholarship_id' })
        .select('id')
        .single();
      if (!error && data) {
        setTracked(true); setTrackId(data.id);
        logFunnelEvent({ eventType: 'track_add', scholarshipId, userId: user.id });
        addToWishlist({ scholarshipId });
        notifyTrackedCountChanged();
      }
    }
    setWorking(false);
  }

  const small = size === 'sm';

  const ariaLabel = tracked
    ? (lang === 'th' ? 'ยกเลิกการบันทึก' : 'Remove from tracker')
    : (lang === 'th' ? 'บันทึกในรายการ' : 'Add to tracker');

  const label = tracked
    ? (lang === 'th' ? '✓ บันทึกแล้ว' : '✓ Tracked')
    : (lang === 'th' ? '🔖 บันทึก' : '🔖 Track');

  if (loading) {
    return (
      <div className={`rounded-lg bg-[#F5F5F7] dark:bg-[#1A2E4A] animate-pulse ${
        small ? 'w-16 h-7' : 'h-9 flex-1'
      } ${className}`} />
    );
  }

  return (
    <>
    <button
      onClick={toggle}
      disabled={working}
      aria-label={ariaLabel}
      className={`flex items-center justify-center gap-1.5 rounded-lg font-semibold transition-colors disabled:opacity-50 ${
        small ? 'px-2.5 py-1.5 text-xs' : 'min-h-[44px] px-3.5 py-2 text-sm flex-1'
      } ${
        tracked
          ? 'bg-[#2E6BE6] text-white hover:bg-[#1E57CC]'
          : 'bg-[#F5F5F7] dark:bg-[#1A2E4A] text-[#1D1D1F] dark:text-white hover:bg-[#E5E5EA] dark:hover:bg-[#243552]'
      } ${className}`}
      style={{ fontFamily: lang === 'th' ? 'Sarabun, sans-serif' : 'Inter, system-ui, sans-serif' }}
    >
      {working ? (
        <svg className={`animate-spin ${small ? 'w-3 h-3' : 'w-4 h-4'}`} fill="none" viewBox="0 0 24 24">
          <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
          <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z" />
        </svg>
      ) : label}
    </button>
    {guestSheet && (
      <GuestSaveSheet
        scholarshipId={scholarshipId}
        scholarshipName={scholarshipName}
        onClose={() => setGuestSheet(false)}
      />
    )}
    </>
  );
}
