// The guide for agents: every call in it runs on a new site, it covers a whole website, and it stays short enough to be read whole.
import { afterEach, describe, expect, it } from 'vitest';
import { getCommand } from '../src/commands/index.js';
import { EXAMPLES } from '../src/core/starter.js';
import { makeEnv, type Env } from './helpers.js';

let env: Env | undefined;
afterEach(() => { env?.close(); env = undefined; });

/** The end of the JSON object that starts at `at`; -1 when it does not end. */
function jsonEnd(s: string, at: number): number {
  let depth = 0;
  let quoted = false;
  for (let i = at; i < s.length; i++) {
    const c = s[i];
    if (quoted) { if (c === '\\') i++; else if (c === '"') quoted = false; } else if (c === '"') quoted = true;
    else if (c === '{') depth++;
    else if (c === '}' && --depth === 0) return i + 1;
  }
  return -1;
}

/** Every `tool_name {json}` of the guide, in its order. */
function callsIn(guide: string): { tool: string; json: string }[] {
  return [...guide.matchAll(/\b([a-z]+(?:[._][a-zA-Z]+)*) (?=\{)/g)].filter((m) => getCommand(m[1]!))
    .map((m) => { const at = m.index + m[0].length; return { tool: m[1]!, json: guide.slice(at, jsonEnd(guide, at)) }; });
}

/** A site as the setup page leaves it: starter page, published once. */
async function newSite(): Promise<{ env: Env; guide: string }> {
  env = await makeEnv();
  await env.ok('publish', { message: 'First publish' });
  return { env, guide: (await env.ok('site.guide')).skill };
}

describe('the guide', () => {
  it('has only calls that run on a new site, and they make a website that can be published', async () => {
    const { env: e, guide } = await newSite();
    const calls = callsIn(guide);
    const tools = calls.map((c) => c.tool);
    for (const t of ['site_update', 'tokens_update', 'media_upload', 'sections_update', 'pages_create', 'sections_create', 'forms_create', 'notifications_set', 'menus_set', 'seo_set', 'preview_render', 'publish', 'sections_patch', 'undo', 'rollback', 'history_restore', 'blog_setup']) expect(tools).toContain(t);
    for (const { tool, json } of calls) {
      const input = JSON.parse(json);
      if (tool === 'publish') {
        const v = await e.ok('validate');
        expect(v.errors).toEqual([]);
        // Followed to the letter the site is that of the invented shop, and validate says so.
        const codes = new Set(v.warnings.map((w: any) => w.code));
        expect([...codes].sort()).toEqual(['icon_not_set', 'sample_text']);
      }
      const r = await e.run(tool, input);
      expect(r.ok, `${tool} ${json}\n${JSON.stringify(r.error)}`).toBe(true);
      if (tool === 'publish') for (const [path, text] of [['/', 'Get a quote'], ['/about', 'How we work'], ['/services', '$45'], ['/contact', 'data-kz-form="contact"']] as const) {
        const res = await e.get(path);
        expect(res.status, path).toBe(200);
        expect(await res.text()).toContain(text);
      }
    }
    expect((await e.ok('validate')).errors).toEqual([]);
  });

  it('works for a site without English, the way the guide says', async () => {
    const { env: e } = await newSite();
    await e.ok('site.update', { patch: { locales: ['vi'], defaultLocale: 'vi' } });
    await e.ok('pages.create', { id: 'trang-chu', slug: '', title: 'Trang chủ' });
    await e.ok('pages.delete', { id: 'home' });
    await e.ok('sections.create', { page: 'trang-chu', html: '<section class="kz-section"><div class="kz-container"><h1>Bánh mì nóng mỗi sáng</h1></div></section>' });
    expect((await e.ok('validate')).errors).toEqual([]);
    await e.ok('publish', {});
    expect(await (await e.get('/')).text()).toContain('Bánh mì nóng');
  });

  it('covers a whole website, says when publishing is allowed, and stays short', async () => {
    const { guide } = await newSite();
    for (const step of ['Ask the owner first', 'Settings.', 'Colors and fonts.', 'Pictures.', 'Home.', 'About.', 'Services.', 'Contact', 'Menu', 'SEO.', 'Check.', 'Publish', 'Later changes.', 'Taking something back']) expect(guide, step).toContain(`**${step}`);
    expect(guide).toContain('A task that asks for a published\n   or live site is that word');
    expect(guide).toContain('at 390 px (phone) and 1440 px (computer) width');
    expect(guide.indexOf('preset `contact`')).toBeLessThan(guide.indexOf('{"preset":"booking"}'));
    expect(guide).toContain('write `.kz-split.top` or take another name');
    expect(guide).toContain(EXAMPLES.repair.name);
    // Agents read all of it before they start. Cut something before you raise this.
    expect(guide.length).toBeLessThan(29_000);
  });
});
