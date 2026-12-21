import { describe, it, expect } from 'vitest';
import * as XLSX from 'xlsx';
import { readWorkbook } from '@/lib/import/readWorkbook';

const rows = async (file: File) => {
  const wb = await readWorkbook(file);
  return XLSX.utils.sheet_to_json<Record<string, string>>(wb.Sheets[wb.SheetNames[0]], { raw: false });
};

describe('readWorkbook', () => {
  it('keeps Thai text in a UTF-8 CSV with no BOM (Google Sheets download)', async () => {
    const file = new File(['name_th,amount\nทุนเรียนดี,5000\n'], 'sheet.csv', { type: 'text/csv' });
    expect(await rows(file)).toEqual([{ name_th: 'ทุนเรียนดี', amount: '5000' }]);
  });

  it('keeps Thai text in a UTF-8 CSV with a BOM (Excel "CSV UTF-8")', async () => {
    const file = new File(['﻿name_th,amount\nทุนเรียนดี,5000\n'], 'sheet.csv');
    expect(await rows(file)).toEqual([{ name_th: 'ทุนเรียนดี', amount: '5000' }]);
  });

  it('still reads .xlsx', async () => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet([{ name_th: 'ทุนเรียนดี', amount: 5000 }]), 'Scholarships');
    const buf = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
    expect(await rows(new File([buf], 'sheet.xlsx'))).toEqual([{ name_th: 'ทุนเรียนดี', amount: '5000' }]);
  });
});
