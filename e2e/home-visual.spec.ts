/**
 * The home page in every width × theme (npm run test:visual -- home-visual).
 *
 *   viewports  375 (phone) · 768 (iPad portrait) · 1024 (iPad landscape) · 1440 (desktop)
 *   themes     light · dark  (localStorage.tundee_theme, read by app/layout.tsx)
 *
 * Each state must have:
 *   - no horizontal scroll
 *   - zero axe `color-contrast` violations over the whole page (below the fold too)
 *   - a hero that follows the theme (it stayed white in dark mode, with a white headline)
 *   - a hero headline whose two parts ("ค้นหาทุนที่ใช่" / "สำหรับคุณ") each sit on one
 *     line: Thai has no spaces, so a squeeze breaks it mid-word
 *   - stat tiles whose numbers and labels fit their tile
 *   - every link/button inside <main> at least 44px tall
 *
 * Featured cards come from e2e/fake-supabase.mjs. Screenshots:
 * e2e/__screenshots__/home/<SHOT_TAG?>-<viewport>-<theme>.png (git-ignored).
 */
import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { mkdirSync } from 'node:fs';

const VIEWPORTS = [
  { name: '375', width: 375, height: 812 },
  { name: '768', width: 768, height: 1024 },
  { name: '1024', width: 1024, height: 768 },
  { name: '1440', width: 1440, height: 900 },
] as const;
const THEMES = ['light', 'dark'] as const;
const SHOTS = 'e2e/__screenshots__/home';
const PREFIX = process.env.SHOT_TAG ? `${process.env.SHOT_TAG}-` : '';
mkdirSync(SHOTS, { recursive: true });

const BLOCKED_HOSTS = /supabase\.co|placeholder\.invalid|facebook|fbcdn|tiktok|google-analytics|googletagmanager|doubleclick|analytics\.google|connect\.facebook/;

async function prepare(page: Page, theme: 'light' | 'dark') {
  await page.route('**/*', (route) =>
    BLOCKED_HOSTS.test(new URL(route.request().url()).host) ? route.abort() : route.continue());
  await page.addInitScript((t) => {
    try {
      localStorage.setItem('tundee_theme', t);
      // Rejected (no tags load) so the banner does not cover the page in screenshots.
      // The banner's own contrast is checked in start-flow-visual.spec.ts.
      localStorage.setItem('tundee_cookie_consent', JSON.stringify({ choice: 'rejected', version: '2026-08-v1', at: new Date().toISOString() }));
    } catch { /* ignore */ }
  }, theme);
  await page.emulateMedia({ colorScheme: theme });
}

const luminance = (rgb: string) => {
  const [r, g, b] = (rgb.match(/[\d.]+/g) ?? ['0', '0', '0']).slice(0, 3).map(Number).map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

for (const vp of VIEWPORTS) {
  for (const theme of THEMES) {
    test(`home · ${vp.name} · ${theme}`, async ({ page }) => {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await prepare(page, theme);
      await page.goto('/');
      await expect(page.locator('h1')).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.classList.contains('dark'))).toBe(theme === 'dark');
      await page.waitForTimeout(400);

      // No horizontal scroll.
      const { sw, iw } = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth }));
      expect.soft(sw, `horizontal scroll (${sw} > ${iw})`).toBeLessThanOrEqual(iw);

      // The hero follows the theme.
      const heroBg = await page.locator('h1').evaluate((h) => {
        let el: HTMLElement | null = h;
        while (el && getComputedStyle(el).backgroundColor === 'rgba(0, 0, 0, 0)') el = el.parentElement;
        return el ? getComputedStyle(el).backgroundColor : 'rgb(255, 255, 255)';
      });
      if (theme === 'dark') expect.soft(luminance(heroBg), `hero background ${heroBg} in dark mode`).toBeLessThan(0.05);
      else expect.soft(luminance(heroBg), `hero background ${heroBg} in light mode`).toBeGreaterThan(0.8);

      // Headline: fits its box, and each text part renders on exactly one line.
      const h1 = await page.locator('h1').first().evaluate((el) => {
        const parts: { text: string; lines: number }[] = [];
        const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        for (let n = walker.nextNode(); n; n = walker.nextNode()) {
          const text = (n.textContent ?? '').trim();
          if (!text) continue;
          const range = document.createRange();
          range.selectNodeContents(n);
          const tops = new Set(Array.from(range.getClientRects()).filter((r) => r.width > 1).map((r) => Math.round(r.top)));
          parts.push({ text, lines: tops.size });
        }
        return { overflow: el.scrollWidth - el.clientWidth, right: el.getBoundingClientRect().right, parts };
      });
      expect.soft(h1.overflow, 'h1 overflows its box').toBeLessThanOrEqual(0);
      expect.soft(h1.right, 'h1 extends past the viewport').toBeLessThanOrEqual(vp.width);
      for (const p of h1.parts) expect.soft(p.lines, `headline part "${p.text}" breaks over ${p.lines} lines`).toBe(1);

      // Stat tiles: one row, nothing spilling out of a tile.
      const tiles = await page.getByText('ทุนการศึกษา', { exact: true }).first()
        .locator('xpath=ancestor::div[contains(@class,"grid")][1]').evaluate((grid) =>
          Array.from(grid.children).map((t) => ({
            text: (t.textContent ?? '').trim(),
            spill: Math.max(0, ...Array.from(t.querySelectorAll('div')).map((d) => d.scrollWidth - d.clientWidth)),
            top: Math.round(t.getBoundingClientRect().top),
          })));
      expect.soft(new Set(tiles.map((t) => t.top)).size, 'stat tiles wrap onto more than one row').toBe(1);
      for (const t of tiles) expect.soft(t.spill, `stat tile "${t.text}" spills out by ${t.spill}px`).toBe(0);

      // Contrast, whole page.
      await page.waitForTimeout(250);
      const r = await new AxeBuilder({ page: page as never }).withRules(['color-contrast']).analyze();
      const lines = r.violations.flatMap((v) => v.nodes.map((n) => {
        const d = (n.any[0]?.data ?? {}) as { contrastRatio?: number; fgColor?: string; bgColor?: string };
        return `  ${n.target.join(' ')} — ${d.contrastRatio}:1 (${d.fgColor} on ${d.bgColor}) "${(n.html ?? '').slice(0, 90)}"`;
      }));
      expect.soft(lines, `color-contrast violations\n${lines.join('\n')}`).toEqual([]);

      // Tap targets in the home page body.
      const small = await page.evaluate(() =>
        Array.from(document.querySelectorAll<HTMLElement>('main a, main button'))
          .map((e) => ({ e, r: e.getBoundingClientRect() }))
          .filter(({ r }) => r.width > 0 && r.height > 0 && r.height < 44)
          .map(({ e, r }) => `${Math.round(r.height)}px "${(e.textContent ?? '').trim().slice(0, 40)}"`));
      expect.soft(small, `tap targets under 44px\n${small.join('\n')}`).toEqual([]);

      await page.screenshot({ path: `${SHOTS}/${PREFIX}${vp.name}-${theme}.png`, fullPage: true });
    });
  }
}
