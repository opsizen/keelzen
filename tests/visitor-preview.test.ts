// The preview "as a visitor": the draft without what is still marked as a draft, which is what a publish would make public.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { hero, makeEnv, type Env } from './helpers.js';

let env: Env;
beforeEach(async () => {
  env = await makeEnv();
  await env.ok('types.set', { id: 'price', def: { name: 'Price', fields: [{ name: 'price', label: 'Price', type: 'money' }] } });
  await env.ok('entries.create', { type: 'price', title: 'Manicure', fields: { price: 30 } });
  await env.ok('entries.create', { type: 'price', title: 'Winter offer', status: 'draft', fields: { price: 20 } });
  await env.ok('forms.set', { id: 'ask', fields: [{ name: 'service', label: 'Service', type: 'select', optionsFrom: { type: 'price' } }] });
  await env.ok('sections.update', { id: 'home-hero', html: hero('home-hero', 'Prices', '<kz-slot name="list" of="price"></kz-slot><kz-form name="ask"></kz-form>') });
  await env.ok('pages.create', { id: 'team', slug: 'team', title: 'Team' });
  await env.ok('publish');
  await env.ok('pages.update', { id: 'team', slug: 'people' });
  await env.ok('pages.create', { slug: 'jobs', title: 'Jobs', status: 'draft' });
  await env.ok('entries.create', { type: 'price', title: 'Pedicure', fields: { price: 40 } });
});
afterEach(() => env.close());

const main = (html: string) => /<main id="main">([\s\S]*)<\/main>/.exec(html)![1]!;

describe('preview.render', () => {
  it('shows drafts among the rest, and with asVisitor exactly what the next publish makes public', async () => {
    const all = await env.ok('preview.render', { path: '/' });
    for (const title of ['Manicure', 'Winter offer', 'Pedicure']) expect(all.html).toContain(title);
    expect((await env.ok('preview.render', { path: '/jobs' })).status).toBe(200);
    expect((await env.ok('preview.render', { path: '/team' })).status).toBe(404);

    const seen = await env.ok('preview.render', { path: '/', asVisitor: true });
    expect(seen.html).toContain('Pedicure');
    expect(seen.html).not.toContain('Winter offer');
    expect((await env.ok('preview.render', { path: '/jobs', asVisitor: true })).status).toBe(404);
    expect(await env.ok('preview.render', { path: '/team', asVisitor: true })).toEqual({ status: 301, location: '/people' });

    expect((await env.ok('redirects.list')).redirects).toEqual([]); // it only looked
    await env.ok('publish');
    expect(main(await (await env.get('/')).text())).toBe(seen.html);
    expect((await env.get('/jobs')).status).toBe(404);
    expect((await env.get('/team')).headers.get('location')).toBe('/people');
  });
});

describe('/_kz/preview', () => {
  it('leaves drafts out with ?as=visitor, also after a redirect, and shows them without', async () => {
    const token = env.token(['read']);
    const open = (path: string) => env.get(path, 'demo.test', { authorization: `Bearer ${token}` });
    expect(await (await open('/_kz/preview/?site=demo')).text()).toContain('Winter offer');
    const seen = await open('/_kz/preview/?site=demo&as=visitor');
    expect(seen.headers.get('cache-control')).toBe('no-store');
    const html = await seen.text();
    expect(html).toContain('Pedicure');
    expect(html).not.toContain('Winter offer');
    expect([(await open('/_kz/preview/jobs?site=demo')).status, (await open('/_kz/preview/jobs?site=demo&as=visitor')).status]).toEqual([200, 404]);
    expect((await open('/_kz/preview/team?site=demo&as=visitor')).headers.get('location')).toBe('/_kz/preview/people?site=demo&as=visitor');
    expect((await env.get(`/_kz/preview-entry?token=${token}&site=demo&path=/people&as=visitor`)).headers.get('location')).toBe('/_kz/preview/people?site=demo&as=visitor');
    expect((await env.get('/_kz/preview/?site=demo&as=visitor')).status).toBe(401);
  });
});
