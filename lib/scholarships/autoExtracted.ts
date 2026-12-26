/**
 * Listings collected by a program and not yet confirmed by a person. The importer and
 * the admin "unverify" action write "Auto-extracted (confirm deadline + link)" into
 * verification_status; students must be able to see that. Pure, no imports.
 */
export function isAutoExtracted(verificationStatus: string | null | undefined): boolean {
  return /^\s*auto-extracted/i.test(verificationStatus ?? '');
}

export const AUTO_EXTRACTED_LABEL = {
  th: 'ข้อมูลรวบรวมอัตโนมัติ · ยังไม่ได้ตรวจสอบโดยทีมงาน',
  en: 'Collected automatically · not yet checked by our team',
} as const;

export const AUTO_EXTRACTED_HINT = {
  th: 'โปรดยืนยันวันปิดรับและลิงก์สมัครกับผู้ให้ทุนก่อนสมัคร',
  en: 'Please confirm the deadline and application link with the funder before applying.',
} as const;
