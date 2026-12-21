import type { WorkBook } from 'xlsx';

/**
 * Reads an uploaded .xlsx, .xls or .csv into a SheetJS workbook.
 *
 * SheetJS reads a CSV byte array as Latin-1 unless it starts with a UTF-8 BOM, so a
 * CSV downloaded from Google Sheets (no BOM) came back with garbled Thai. CSV text
 * is therefore decoded as UTF-8 first and handed over as a string.
 */
export async function readWorkbook(file: File): Promise<WorkBook> {
  const XLSX = await import('xlsx');
  const buf = new Uint8Array(await file.arrayBuffer());
  if (isCsv(file)) {
    const text = new TextDecoder('utf-8').decode(buf); // drops a leading BOM
    return XLSX.read(text, { cellDates: true, type: 'string' });
  }
  return XLSX.read(buf, { cellDates: true, type: 'array' });
}

function isCsv(file: File): boolean {
  return /\.csv$/i.test(file.name) || file.type === 'text/csv';
}
