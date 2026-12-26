import { AUTO_EXTRACTED_HINT, AUTO_EXTRACTED_LABEL } from '@/lib/scholarships/autoExtracted';

/** Says plainly that a listing was collected by a program. `full` adds what to do about it. */
export default function AutoExtractedNote({ lang, full = false, className = '' }: {
  lang: 'th' | 'en';
  full?: boolean;
  className?: string;
}) {
  return (
    <p className={`text-[12px] leading-relaxed rounded-lg px-2.5 py-1.5 bg-amber-50 text-amber-800 dark:bg-amber-900/20 dark:text-amber-300 ${className}`}>
      <span className="font-semibold">{AUTO_EXTRACTED_LABEL[lang]}</span>
      {full && <span className="block">{AUTO_EXTRACTED_HINT[lang]}</span>}
    </p>
  );
}
