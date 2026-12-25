// The releases of before, from the tags of this repository, for tests that bring their data to the version of today and back.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { run } from './helpers.js';

export const root = path.resolve(import.meta.dirname, '..');
const git = async (...args: string[]) => (await run('git', args, root)).stdout;

/** Finished releases, oldest first. None in a copy without its tags; the test on the git host fetches them. */
export const releases = async () => (await git('tag', '--list', 'v*', '--sort=version:refname')).split('\n').filter((t) => /^v\d+\.\d+\.\d+$/.test(t));

/** The source of a release in a folder of its own, ready to run with the packages of today. */
export async function release(tag: string) {
  const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'keelzen-release-')), tag);
  const clone = await run('git', ['-c', 'advice.detachedHead=false', 'clone', '-q', '--branch', tag, root, dir], root);
  if (clone.status !== 0) throw new Error(clone.out);
  fs.symlinkSync(path.join(root, 'node_modules'), path.join(dir, 'node_modules'), 'junction');
  const gen = await run(process.execPath, ['scripts/gen-assets.mjs'], dir);
  if (gen.status !== 0) throw new Error(gen.out);
  return {
    dir,
    worker: async (): Promise<string> => (await import(pathToFileURL(path.join(dir, 'scripts', 'build-platform-worker.mjs')).href)).bundlePlatformWorker(),
    clean: () => { fs.unlinkSync(path.join(dir, 'node_modules')); fs.rmSync(path.dirname(dir), { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); },
  };
}

export const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
type Cmd = (name: string, input?: unknown) => Promise<any>;
/** Commands over HTTP with one key; an error ends the test. */
export const commands = (url: string, token: string): Cmd => async (name, input = {}) => {
  const r = await (await fetch(`${url}/api/cmd/${name}`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(input) })).json();
  if (!r.ok) throw new Error(`${name}: ${JSON.stringify(r.error)}`);
  return r.data;
};
const send = async (url: string, name: string) => {
  const r = await fetch(`${url}/_kz/lead`, { method: 'POST', headers: { accept: 'application/json' }, body: new URLSearchParams({ _form: 'enquiry', _kz_page: '/contact', name }) });
  if (r.status !== 200) throw new Error(`the form answered ${r.status}: ${await r.text()}`);
};
const section = (id: string, heading: string, more = '') => `<section data-kz-section="${id}" class="kz-section"><div class="kz-container"><h1>${heading}</h1>${more}</div></section>`;

/** Settings that every release knows, as somebody fills them in. */
export const SETTINGS = {
  tagline: 'Bread by the harbour', description: { en: 'Bread and cakes, baked at four.' }, timezone: 'America/Chicago', home: 'home', primaryDomain: 'www.example.com', redirectToPrimary: true,
  icon: '/media/team/photo.png', logo: { src: '/media/team/photo.png', alt: 'The bakery', text: 'Bakery' },
  business: { type: 'Bakery', phone: '+15555550123', address: { street: '1 Example Street', locality: 'Austin', region: 'TX', postalCode: '78701', country: 'US' }, hours: [{ days: ['Mo', 'Tu', 'We'], opens: '08:00', closes: '17:30' }] },
  header: { menu: 'main', sticky: false, cta: { label: 'Order', href: '/contact' }, ctaOnMobile: false },
  footer: { menu: 'main', text: 'Come and see us.' },
  dock: { enabled: true, call: false, cta: { label: { en: 'Order now' }, href: '/contact', icon: 'calendar' } },
  announcement: { text: 'New owners since May', href: '/about', until: '2099-01-01T00:00:00Z' },
  seo: { titleTemplate: '%s, %site', image: '/media/team/photo.png', noindex: true },
};
/** The numbers of all changes of the draft, newest first. The releases before 1.0.4 say the newest 200. */
export async function revisions(cmd: Cmd): Promise<number[]> {
  const ids: number[] = [];
  for (let next: number | null | undefined; next !== null;) {
    const r = await cmd('revisions.list', { limit: 200, ...(next ? { before: next } : {}) });
    ids.push(...r.revisions.map((x: any) => x.id));
    next = r.next ?? null;
  }
  return ids;
}

/** A site like many: its settings, pages in a menu, a blog, a picture, a price, a form with requests, a second key, and an edit that nobody published yet. */
export async function fill(url: string, token: string): Promise<{ reader: string }> {
  const cmd = commands(url, token);
  await cmd('forms.create', { id: 'enquiry', success: 'We call you back.', fields: [{ name: 'name', label: 'Name', type: 'text', required: true }] });
  for (const [slug, title, more] of [['about', 'About us', '<img src="/media/team/photo.png" alt="The team"><kz-money value="35"></kz-money>'], ['contact', 'Contact', '<kz-form name="enquiry"></kz-form>']] as const) {
    if (slug === 'about') await cmd('media.upload', { path: 'team/photo.png', data: PNG, alt: 'The team' });
    await cmd('pages.create', { slug, title });
    await cmd('sections.create', { id: `${slug}-text`, page: slug, html: section(`${slug}-text`, title, more) });
  }
  await cmd('site.update', { patch: SETTINGS });
  await cmd('menus.set', { name: 'main', items: [{ label: 'About us', href: '/about' }, { label: 'Contact', href: '/contact' }] });
  await cmd('blog.setup', { categories: ['News'], authors: ['Robin Example'] });
  await cmd('entries.create', { type: 'article', title: 'First article', fields: { summary: 'In short.', body: '<p>All of it.</p>', categories: ['news'], author: 'robin-example' } });
  await cmd('redirects.set', { from: '/old', to: '/about' });
  await cmd('publish', { message: 'The website' });
  await send(url, 'Sam Before');
  await cmd('sections.update', { id: 'about-text', html: section('about-text', 'About us, a draft') });
  return { reader: (await cmd('auth.tokens.create', { name: 'reader', scopes: ['read'], site: (await cmd('site.get')).slug })).token };
}
/** One more request, sent by a visitor. */
export const visit = send;

/** What must be the same before and after: records without the fields that a newer release adds, and what visitors see. */
export async function state(url: string, token: string, reader: string) {
  const cmd = commands(url, token);
  const pick = (rows: any[], ...keys: string[]) => rows.map((r) => Object.fromEntries(keys.map((k) => [k, r[k]])));
  // The list of the blog without its search and without the words that stand for a summary, and an article without what 1.0.6 shows more of it: the category in its breadcrumb, the minutes to read it and what leads on from it (.kz-more).
  const page = async (at: string) => {
    const r = await fetch(url + at, { redirect: 'manual' });
    const html = await r.text();
    return [r.status, r.headers.get('location'), /<main[^>]*>(.*)<\/main>/s.exec(html)?.[1]?.replace(/<div class="kz-search".*?<\/template>|<ol class="kz-breadcrumb">.*?<\/ol>|<p>(?:Some words|Up again)\..*?<\/p>|\d+ min read|<[^>]* kz-more">.*/gs, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()];
  };
  const media = await fetch(`${url}/media/team/photo.png`);
  const site = await cmd('site.get');
  return {
    site: [site.slug, site.domains],
    settings: { ...site.settings, currency: site.settings.currency ?? 'USD' }, // up to 1.0.1 every site named USD, chosen or not
    revisions: await revisions(cmd),
    pages: pick((await cmd('pages.list')).pages, 'id', 'path', 'title', 'status'),
    entries: pick((await cmd('entries.list', { type: 'article' })).entries, 'id', 'path', 'title', 'status'),
    draft: (await cmd('sections.get', { id: 'about-text' })).html.includes('About us, a draft'),
    leads: pick((await cmd('leads.list')).leads, 'id', 'form', 'fields', 'status'),
    keys: pick((await cmd('auth.tokens.list')).tokens, 'id', 'name', 'scopes', 'site'),
    snapshots: pick((await cmd('history.list')).snapshots, 'id', 'message'),
    reader: (await commands(url, reader)('auth.whoami')).name,
    picture: [media.status, Buffer.from(await media.arrayBuffer()).toString('base64') === PNG],
    visitors: await Promise.all(['/', '/about', '/contact', '/blog', '/blog/first-article', '/old', '/nothing'].map(page)),
  };
}
