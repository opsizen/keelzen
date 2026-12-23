// The end of the footer: its closing line, the links to profiles on social networks and the languages of the site.
import type { Browser, Page } from 'playwright-core';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { iconExists, socialIcon } from '../src/core/icons.js';
import { hero, makeEnv, type Env } from './helpers.js';

const { findChrome } = await import(new URL('../scripts/smoke.mjs', import.meta.url).href) as { findChrome: () => string | undefined };
const chrome = findChrome();

let env: Env | undefined;
afterEach(() => { env?.close(); env = undefined; });

/** Publishes the site with these settings and returns the footer of a page. */
async function footer(patch: object, path = '/'): Promise<string> {
  await env!.ok('site.update', { patch });
  return /<footer class="kzf">.*?<\/footer>/s.exec(await live(path))![0];
}
async function live(path = '/'): Promise<string> {
  await env!.ok('publish', {});
  return (await env!.get(path)).text();
}
/** A site in English and Vietnamese; a new site has a home page in each of its languages. */
async function twoLanguages(): Promise<void> {
  env = await makeEnv({ locales: ['en', 'vi'] });
}

describe('the closing line', () => {
  it('is the standard one until footer.note is set, and again when that is deleted', async () => {
    env = await makeEnv({ now: () => new Date('2027-03-01T00:00:00Z') });
    const standard = '<div class="kzf-bottom"><span>© 2027 Demo Salon. All rights reserved.</span></div>';
    expect(await footer({})).toContain(standard);
    const own = await footer({ footer: { note: '© {year} Demo Salon <Texts: CC BY 4.0>, since 2020–{year}' } });
    expect(own).toContain('<div class="kzf-bottom"><span>© 2027 Demo Salon &lt;Texts: CC BY 4.0&gt;, since 2020–2027</span></div>');
    expect(own).not.toContain('All rights reserved');
    expect(await footer({ footer: { note: null } })).toContain(standard);
  });

  it('is written per language; a language without its own has that of the default language', async () => {
    await twoLanguages();
    const note = { en: 'Texts under CC BY 4.0', vi: 'Nội dung theo CC BY 4.0' };
    expect(await footer({ footer: { note } })).toContain(`<span>${note.en}</span>`);
    expect(await footer({}, '/vi')).toContain(`<span>${note.vi}</span>`);
    expect(await footer({ footer: { note: { vi: null } } }, '/vi')).toContain(`<span>${note.en}</span>`);
  });

  it('an empty text prints no line, and the languages stay', async () => {
    await twoLanguages();
    const languages = '<div class="kzf-bottom"><ul class="kz-chips" aria-label="Language">';
    expect(await footer({ footer: { note: '' } })).toContain(languages);
    const some = { note: { en: '', vi: 'Nội dung theo CC BY 4.0' } };
    expect(await footer({ footer: some })).toContain(languages);
    expect(await footer({}, '/vi')).toContain(`<span>${some.note.vi}</span><ul class="kz-chips"`);
    env!.close();
    env = await makeEnv();
    expect(await footer({ footer: { note: '' } })).not.toMatch(/kzf-bottom|rights/);
  });

  it('names the new year as soon as it begins, without a publish or a restart', async () => {
    let now = new Date('2027-12-31T23:59:00Z');
    env = await makeEnv({ now: () => now });
    expect(await footer({ footer: { note: 'Since 2020, now {year}' } })).toContain('now 2027');
    now = new Date('2028-01-01T00:01:00Z');
    expect(await (await env.get('/')).text()).toContain('now 2028');
  });
});

const PROFILES: [address: string, icon: string, name: string][] = [
  ['https://github.com/example', 'github', 'GitHub'],
  ['https://x.com/example', 'x-twitter', 'X'],
  ['https://mobile.twitter.com/example', 'x-twitter', 'X'],
  ['https://www.linkedin.com/company/example', 'linkedin', 'LinkedIn'],
  ['https://www.youtube.com/@example', 'youtube', 'YouTube'],
  ['https://m.facebook.com/example', 'facebook', 'Facebook'],
  ['https://www.instagram.com/example/', 'instagram', 'Instagram'],
  ['https://www.tiktok.com/@example', 'tiktok', 'TikTok'],
  ['https://mastodon.social/@example', 'mastodon', 'Mastodon'],
  ['https://mastodon.example.com/@example', 'mastodon', 'Mastodon'],
  ['https://fosstodon.org/@example', 'mastodon', 'Mastodon'],
  ['https://bsky.app/profile/example.com', 'bluesky', 'Bluesky'],
  ['https://discord.gg/example', 'discord', 'Discord'],
  ['https://zalo.me/0000000000', 'zalo', 'Zalo'],
  ['HTTPS://GitHub.com?tab=repositories', 'github', 'GitHub'],
];

describe('the profiles', () => {
  it('of known networks have their icon and name, others the globe and the host name', () => {
    for (const [address, icon, label] of PROFILES) {
      expect(socialIcon(address), address).toEqual({ icon, label });
      expect(iconExists(icon), icon).toBe(true);
    }
    for (const [address, label] of [
      ['https://www.example.com/a?x=github.com', 'example.com'], ['https://github.com.example.com/a', 'github.com.example.com'], ['https://github.com@example.com:8443/', 'example.com'],
      ['https://netflix.com/example', 'netflix.com'], ['https://example.github.io', 'example.github.io'],
    ] as const) expect(socialIcon(address), address).toEqual({ icon: 'globe', label });
  });

  it('are links in the footer with the mark of the network, and the name for screen readers and the mouse', async () => {
    env = await makeEnv();
    const html = await footer({ business: { sameAs: ['https://github.com/example', 'https://social.example.com/@me'] } });
    const link = (address: string) => new RegExp(`<a href="${address}" rel="noopener" aria-label="([^"]*)" title="([^"]*)"><svg class="kz-i"[^>]* aria-hidden="true">(.*?)</svg></a>`).exec(html)!.slice(1);
    const [name, title, mark] = link('https://github.com/example');
    const [other, , globe] = link('https://social.example.com/@me');
    expect([name, title, other]).toEqual(['GitHub', 'GitHub', 'social.example.com']);
    expect(mark).toContain('M15 22v-4');
    expect(globe).toContain('<circle cx="12" cy="12" r="10"/>');
  });

  it('the icon of the cross is not the mark of X', async () => {
    env = await makeEnv();
    await env.ok('sections.update', { id: 'home-hero', html: hero('home-hero', 'Home', '<kz-icon name="x"></kz-icon>') });
    expect(await live()).toContain('<path d="M18 6 6 18"/>');
  });
});

describe.skipIf(!chrome)('in a browser', () => {
  let browser: Browser;
  beforeAll(async () => { browser = await (await import('playwright-core')).chromium.launch({ executablePath: chrome }); });
  afterAll(() => browser?.close());

  /** Shows a page of the live site, whose CSS is in it, in a window of this width. */
  async function show(html: string, width: number, fn: (page: Page) => Promise<void>) {
    const page = await browser.newPage({ viewport: { width, height: 900 }, javaScriptEnabled: false });
    page.setDefaultTimeout(30_000);
    try {
      await page.setContent(html, { waitUntil: 'domcontentloaded' });
      await fn(page);
    } finally {
      await page.close();
    }
  }

  it('the languages stand side by side, and the lists of the columns below each other', async () => {
    await twoLanguages();
    await env!.ok('site.update', { patch: { business: { phone: '+15555550123', email: 'hello@example.com' } } });
    const html = await live();
    for (const width of [1440, 390]) await show(html, width, async (page) => {
      const boxes = (selector: string) => page.locator(selector).evaluateAll((all) => all.map((el) => el.getBoundingClientRect().toJSON() as DOMRect));
      const [en, vi, ...more] = await boxes('.kzf .kz-chips>li');
      expect(more).toEqual([]);
      expect(vi!.top, `${width} px`).toBe(en!.top);
      expect(vi!.left).toBeGreaterThan(en!.right);
      const [phone, email] = await boxes('.kzf-grid li');
      expect(email!.top, `${width} px`).toBeGreaterThanOrEqual(phone!.bottom);
    });
  });

  it('a profile is read as its network, and many of them stay round and inside a phone', async () => {
    env = await makeEnv();
    await env.ok('site.update', { patch: { business: { sameAs: PROFILES.map(([address]) => address) } } });
    await show(await live(), 390, async (page) => {
      expect(await page.getByRole('link', { name: 'Zalo', exact: true }).getAttribute('href')).toBe('https://zalo.me/0000000000');
      for (const b of await page.locator('.kzf-social a').evaluateAll((all) => all.map((el) => el.getBoundingClientRect().toJSON() as DOMRect))) {
        expect([b.width, b.height]).toEqual([44, 44]);
        expect(b.right).toBeLessThanOrEqual(390);
      }
    });
  });
});
