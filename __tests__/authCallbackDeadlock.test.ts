/**
 * An async onAuthStateChange callback that awaits a Supabase query deadlocks: the query
 * waits for the session lock that the callback is holding. It left /tracker on its
 * loading skeleton for signed-in students (Dec 2026).
 */
import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';

const files = ['app', 'components', 'lib'].flatMap(dir =>
  (readdirSync(join(process.cwd(), dir), { recursive: true }) as string[])
    .filter(f => /\.tsx?$/.test(f)).map(f => join(dir, f)));

describe('onAuthStateChange callbacks', () => {
  it('are never async', () => {
    const users = files.filter(f => readFileSync(f, 'utf8').includes('.onAuthStateChange('));
    expect(users).toContain(join('app', 'tracker', 'page.tsx'));
    for (const f of users) expect(readFileSync(f, 'utf8'), f).not.toMatch(/\.onAuthStateChange\(\s*async\b/);
  });
});

describe('/tracker loading', () => {
  const src = readFileSync(join(process.cwd(), 'app/tracker/page.tsx'), 'utf8');
  it('offers a retry after 10 seconds, or when the read fails', () => {
    expect(src).toContain('const LOAD_LIMIT_MS = 10_000;');
    expect(src).toMatch(/if \(loading && loadFailed\)[\s\S]*ลองอีกครั้ง/);
    expect(src).toContain('if (trackedErr) return false;');
  });
});
