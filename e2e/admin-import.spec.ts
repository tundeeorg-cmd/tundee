/**
 * Admin master-sheet import, end to end in the browser (npm run test:visual).
 *
 * Builds real .xlsx files, picks them in /admin → 📤 Import, and imports them
 * through POST /api/admin/td-import into e2e/fake-supabase.mjs (writes discarded).
 * Covers: a small file, a 5–10 MB file of several thousand rows (every request must
 * stay under Vercel's 4.5 MB body limit), a file with a bad row, a file with a
 * missing column, and a batch answered with Vercel's plain-text 413, then retried.
 *
 * Local only: it needs the fake signed-in admin, so it skips when BASE_URL is set.
 */
import { test, expect, type Page } from '@playwright/test';
import * as XLSX from 'xlsx';
import { randomBytes } from 'node:crypto';
import { statSync } from 'node:fs';
import { EXPECTED_COLUMNS } from '../lib/tdScholarships/importEngine';
import { signInAsE2EUser } from './fixtures/session';

test.skip(!!process.env.BASE_URL, 'needs the local fake Supabase and its admin user');

const HEADERS = EXPECTED_COLUMNS.map(([, label]) => label);
const VERCEL_BODY_LIMIT = 4.5 * 1024 * 1024;

type Overrides = { id?: string; link?: string; notes?: string };

function sheetRow(i: number, o: Overrides = {}): Record<string, string | number> {
  return {
    'Scholarship ID': o.id ?? `TD-E2E-${String(i).padStart(3, '0')}`,
    'Scholarship Name (EN)': `Import Test Scholarship ${i}`,
    'Scholarship Name (TH)': `ทุนทดสอบนำเข้า ${i}`,
    'Funder (EN)': `Test Funder ${i % 40}`,
    'Funder (TH)': `ผู้ให้ทุนทดสอบ ${i % 40}`,
    'Funder Type': 'Thai University',
    'Level': 'Undergraduate',
    'Field of Study': 'All fields',
    'Award Value Tier': 'Medium (20k–100k)',
    'Award Amount (THB) Numeric': 40000,
    'Award Type': 'annual',
    'Renewable (Y/N)': 'Y',
    'Bond/Obligation (Y/N)': 'N',
    'Region Eligibility': 'National (Thailand)',
    'Targets Low-Income (Y/N)': 'Y',
    'Welfare Card Priority (Y/N)': 'N',
    'Income Cap (THB/yr)': 200000,
    'No. of Recipients': 10,
    'Min GPA': 2.5,
    'English Requirement': '',
    'Source Language': 'th',
    'Open Date': '',
    'Deadline': '15-Jul-2027',
    'Date Confidence': 'Confirmed',
    'status': 'Open',
    'Application Link': o.link ?? 'https://example.org/apply',
    'Source': 'https://example.org/source',
    'Verification Status': '',
    'Last Verified': '2026-11-01',
    'Notes': o.notes ?? '',
  };
}

function writeSheet(path: string, rows: Record<string, string | number>[], headers = HEADERS): string {
  const ws = XLSX.utils.json_to_sheet(rows.map(r => Object.fromEntries(headers.map(h => [h, r[h] ?? '']))), { header: headers });
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Scholarships');
  XLSX.writeFile(wb, path);
  return path;
}

async function openImport(page: Page, file: string) {
  await page.goto('/admin');
  await page.getByRole('button', { name: '📤 Import' }).click();
  await page.locator('input[type="file"]').setInputFiles(file);
  await page.getByRole('button', { name: /Parse & Preview/ }).click();
}

/** Every import request body, so the test can check the 4.5 MB limit. */
function recordImportRequests(page: Page): number[] {
  const sizes: number[] = [];
  page.on('request', req => {
    if (req.url().endsWith('/api/admin/td-import') && req.method() === 'POST') sizes.push(req.postDataBuffer()?.length ?? 0);
  });
  return sizes;
}

test.beforeEach(async ({ context }) => {
  await signInAsE2EUser(context);
});

test('small file (<1 MB): one batch, ✅ Import complete', async ({ page }, info) => {
  const file = writeSheet(info.outputPath('small.xlsx'), Array.from({ length: 50 }, (_, i) => sheetRow(i)));
  expect(statSync(file).size).toBeLessThan(1024 * 1024);
  const sizes = recordImportRequests(page);

  await openImport(page, file);
  await page.getByRole('button', { name: 'Import 50 rows to database' }).click();

  await expect(page.getByRole('heading', { name: 'Import complete' })).toBeVisible();
  // TD-E2E-000…023 already exist in the fake database, 024…049 do not.
  await expect(page.getByText('26 inserted · 24 updated · 0 skipped')).toBeVisible();
  expect(sizes).toHaveLength(1);
});

test('large file (5–10 MB, 4,000 rows): batched, every request under 4.5 MB', async ({ page }, info) => {
  test.setTimeout(300_000);
  // Random notes, so the .xlsx does not compress below the size under test.
  const rows = Array.from({ length: 4000 }, (_, i) => sheetRow(i, { id: `TD-BIG-${i}`, notes: randomBytes(800).toString('base64') }));
  const file = writeSheet(info.outputPath('large.xlsx'), rows);
  const mb = statSync(file).size / 1024 / 1024;
  expect(mb).toBeGreaterThan(5);
  expect(mb).toBeLessThan(10);
  const sizes = recordImportRequests(page);

  await openImport(page, file);
  await page.getByRole('button', { name: 'Import 4000 rows to database' }).click();
  await expect(page.getByText(/^Batch \d+\/\d+…$/)).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Import complete' })).toBeVisible({ timeout: 240_000 });
  await expect(page.getByText(/4000 inserted · 0 updated · 0 skipped/)).toBeVisible();

  const total = Math.max(...sizes) / 1024 / 1024;
  info.annotations.push({ type: 'batches', description: `${sizes.length} requests, file ${mb.toFixed(1)} MB, largest request ${total.toFixed(2)} MB` });
  expect(sizes.length).toBeGreaterThan(1);
  for (const s of sizes) expect(s).toBeLessThan(VERCEL_BODY_LIMIT);
});

test('file with bad rows: ⚠️ Completed with errors, naming the row and Scholarship ID', async ({ page }, info) => {
  const rows = Array.from({ length: 30 }, (_, i) => sheetRow(i + 100, {
    id: i === 9 ? 'TD-REJECT-109' : undefined,   // the database refuses this one
    link: i === 19 ? '' : undefined,              // the preview skips this one
  }));
  const file = writeSheet(info.outputPath('bad-row.xlsx'), rows);

  await openImport(page, file);
  await expect(page.getByText('Skipped rows (1)')).toBeVisible();
  await page.getByRole('button', { name: 'Import 29 rows to database' }).click();

  await expect(page.getByRole('heading', { name: 'Completed with errors' })).toBeVisible();
  await expect(page.getByText('28 inserted · 0 updated · 1 skipped')).toBeVisible();
  await expect(page.getByText(/Row 11 · TD-REJECT-109: invalid input syntax/)).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Import complete' })).toHaveCount(0);
});

test('file with a missing column: blocked in the preview, nothing sent', async ({ page }, info) => {
  const headers = HEADERS.filter(h => h !== 'Notes');
  const file = writeSheet(info.outputPath('missing-column.xlsx'), Array.from({ length: 5 }, (_, i) => sheetRow(i)), headers);
  const sizes = recordImportRequests(page);

  await openImport(page, file);
  await expect(page.getByText(/Missing columns:/).locator('..')).toContainText('Missing columns: Notes.');
  await expect(page.getByRole('button', { name: 'Import 5 rows to database' })).toBeDisabled();
  expect(sizes).toHaveLength(0);
});

test('a batch answered with Vercel\'s plain-text 413: reported, then retried', async ({ page }, info) => {
  const file = writeSheet(info.outputPath('retry.xlsx'), Array.from({ length: 700 }, (_, i) => sheetRow(i, { id: `TD-RETRY-${i}` })));
  let refused = false;
  await page.route('**/api/admin/td-import', async route => {
    const body = JSON.parse(route.request().postData() ?? '{}');
    if (body.batch?.index === 2 && !refused) {
      refused = true;
      return route.fulfill({ status: 413, contentType: 'text/plain', body: 'Request Entity Too Large' });
    }
    return route.continue();
  });

  await openImport(page, file);
  await page.getByRole('button', { name: 'Import 700 rows to database' }).click();

  await expect(page.getByRole('heading', { name: 'Completed with errors' })).toBeVisible();
  await expect(page.getByText(/Batch 2\/3 \(rows 302–601\): Batch too large \(413\)/)).toBeVisible();
  await expect(page.getByText(/400 inserted .* 2\/3 batches/)).toBeVisible();

  await page.getByRole('button', { name: /Retry failed batches/ }).click();
  await expect(page.getByRole('heading', { name: 'Import complete' })).toBeVisible();
  await expect(page.getByText(/700 inserted .* 3\/3 batches/)).toBeVisible();
});

// The other tests use setInputFiles, which skips the click. This one clicks the
// "Choose file" button with the mouse, with the cookie banner still showing: the
// banner's transparent full-width wrapper used to sit over the button and eat the click.
test('Choose file: a real click opens the picker past the cookie banner, a CSV enables Parse', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('/admin');
  await page.getByRole('button', { name: '📤 Import' }).click();
  await expect(page.getByRole('dialog', { name: 'การตั้งค่าคุกกี้' })).toBeVisible();

  const input = page.locator('input[type="file"]');
  await expect(input).toHaveAttribute('accept', '.xlsx,.xls,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,text/csv');
  await input.scrollIntoViewIfNeeded();
  const box = (await input.boundingBox())!;
  const chooser = page.waitForEvent('filechooser', { timeout: 5_000 });
  await page.mouse.click(box.x + 40, box.y + box.height / 2);
  await (await chooser).setFiles({ name: 'master.csv', mimeType: 'text/csv', buffer: Buffer.from(HEADERS.join(',') + '\n') });

  await expect(page.getByText(/master\.csv · /)).toBeVisible();
  await expect(page.getByRole('button', { name: /Parse & Preview/ })).toBeEnabled();
});
