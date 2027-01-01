// What a buyer reads about the seller (core/shop-seller.ts): whom to ask, the pages with privacy and terms, and the name of the website once in a subject. On every page of a purchase and in the
// emails about it, against the practice PayPal (scripts/paypal-practice.mjs). How the pages look is in shop-look.test.ts, and the walk in a browser in admin/scripts/e2e-shop.mjs.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { withSiteName } from '../src/core/shop-seller.js';
import { makeEnv, released, type Env } from './helpers.js';

const { startPractice } = await import(new URL('../scripts/paypal-practice.mjs', import.meta.url).href);
const RESEND = { provider: 'resend', from: 'Demo Salon <shop@example.com>', to: ['owner@example.com'], secret: 're_0123456789abcdef' };
const LANGUAGES = ['en', 'de', 'es', 'fr', 'hi', 'ja', 'nb', 'vi', 'zh'];

let env: Env, paypal: any, clock: { now: Date };
afterEach(async () => { vi.restoreAllMocks(); env?.close(); await paypal?.stop(); paypal = undefined; });

const set = (patch: object) => env.ok('site.update', { patch });
/** A website that sells the guide and has two pages, of which nobody has chosen one yet. */
async function shop(o: { locales?: string[]; site?: string; product?: string; settings?: object; published?: boolean } = {}) {
  clock = { now: new Date('2027-01-31T09:00:00Z') };
  paypal = await startPractice();
  env = await makeEnv({ now: () => clock.now, paypal: paypal.url, locales: o.locales });
  vi.spyOn(env.platform, 'log').mockImplementation(() => undefined);
  await set({ ...(o.site ? { name: o.site } : {}), ...o.settings });
  await env.ok('pages.create', { id: 'privacy', slug: 'your-data', title: 'Your data & you' });
  await env.ok('pages.create', { id: 'terms', slug: 'terms', title: 'Terms of sale of this website', navTitle: 'Terms' });
  await env.ok('products.set', { id: 'guide', name: o.product ?? 'Repair guide', currency: 'USD', price: 4900 });
  await released(env.ok, 'guide');
  await env.ok('products.set', { id: 'guide', onSale: true });
  await env.ok('sections.create', { page: 'home', id: 'buy', html: '<section class="kz-section"><div class="kz-container"><kz-slot name="product" of="guide"></kz-slot></div></section>' });
  if (o.published !== false) await env.ok('publish', {});
}

let ip = 0;
const post = (path: string, fields: Record<string, string>) =>
  env.app.request(path, { method: 'POST', headers: { host: 'demo.test', 'content-type': 'application/x-www-form-urlencoded', 'x-test-ip': `198.51.100.${++ip % 250}` }, body: new URLSearchParams(fields).toString() });
const page = async (path: string) => (await env.get(path)).text();
const checkout = (lang = 'en') => `/_kz/shop/checkout?product=guide&lang=${lang}`;
const theirs = async (r: Response) => { expect(r.status, await r.clone().text()).toBe(303); return paypal.orders.get(new URL(r.headers.get('location')!).searchParams.get('token')); };
const toPayPal = async (lang = 'en', email = 'jo.buyer@example.com') => {
  const fields = Object.fromEntries([...(await page(checkout(lang))).matchAll(/<input type="hidden" name="(\w+)" value="([^"]*)"/g)].map((m) => [m[1]!, m[2]!]));
  return theirs(await post('/_kz/shop/checkout', { ...fields, email }));
};
/** Pays, and comes back to the page of the order, which is the answer. */
const pay = async (order: any) => { const u = new URL(paypal.choose(order, 'pay')), r = await env.get(u.pathname + u.search); expect(r.status).toBe(303); return r.headers.get('location')!; };
const renew = async (home: string) => pay(await theirs(await post(`${home}/renew`, { price: /name="price" value="([^"]+)"/.exec(await page(home))![1]! })));
/** The checkout, the two pages after PayPal, and that of a paid order, in a language. */
async function walked(lang = 'en'): Promise<Record<string, string>> {
  const open = (await toPayPal(lang)).purchase_units[0].custom_id, left = (await toPayPal(lang)).purchase_units[0].custom_id;
  return { checkout: checkout(lang), return: `/_kz/shop/return?order=${open}`, cancel: `/_kz/shop/cancel?order=${left}`, order: await pay(await toPayPal(lang)) };
}
const legalOf = (html: string) => [...(/<p class="legal">.*?<\/p>/.exec(html)?.[0] ?? '').matchAll(/<a href="([^"]*)" target="_blank" rel="noopener">([^<]*)<\/a>/g)].map((m) => [m[1], m[2]]);
const contactOn = (html: string) => /<p>Do you have a question\? <a href="([^"]*)">([^<]*)<\/a><\/p>/.exec(html)?.slice(1);
const NONE = { checkout: [], return: [], cancel: [], order: [] };
async function onEach<T>(at: Record<string, string>, read: (html: string) => T): Promise<Record<string, T>> {
  const out: Record<string, T> = {};
  for (const [name, path] of Object.entries(at)) out[name] = read(await page(path));
  return out;
}

/** An email service of the kind of Resend; `to`: what somebody got. */
async function service() {
  const got: any[] = [];
  env.platform.notifier.fetchImpl = (async (_: string, init: any) => { got.push(JSON.parse(init.body)); return Response.json({ id: String(got.length) }); }) as any;
  await env.ok('notifications.set', RESEND);
  return { got, to: (who: string) => got.filter((m) => m.to.includes(who)) };
}
/** Until somebody has so many emails. The timer sends the notices in small groups. */
async function arrived(mail: { to: (who: string) => any[] }, who: string, n: number): Promise<any[]> {
  await expect.poll(async () => { await env.platform.mails.tick(); clock.now = new Date(clock.now.getTime() + 15_000); return mail.to(who).length; }).toBe(n);
  return mail.to(who);
}
async function newVersion(version: string) {
  await env.ok('products.versions.upload', { product: 'guide', version, file: 'guide.txt', index: 0, data: 'VGhlIGZpbGUu', done: true });
  await env.ok('products.versions.release', { product: 'guide', version, notify: true });
}

describe('the pages with privacy and terms', () => {
  it('are linked by their titles on every page of a purchase once they are published, and each link leads to a page that is there', async () => {
    await shop();
    const at = await walked(), both = [['/your-data', 'Your data &amp; you'], ['/terms', 'Terms']];
    // A page at an address like /terms is no choice.
    expect(await onEach(at, legalOf)).toEqual(NONE);
    await set({ legal: { privacy: 'privacy', terms: 'terms' } });
    expect(await onEach(at, legalOf)).toEqual(NONE);
    await env.ok('publish', {});
    expect(await onEach(at, legalOf)).toEqual({ checkout: both, return: both, cancel: both, order: both });
    for (const [href] of both) expect((await env.get(href!)).status).toBe(200);
    // At the checkout they stand right below the button that pays, with nothing to tick.
    const html = await page(at.checkout!);
    expect(html).toMatch(/<button type="submit">Pay with PayPal<\/button>\n<\/form>\n<p class="legal"><a href="\/your-data"/);
    expect(html).not.toContain('checkbox');

    await env.ok('pages.update', { id: 'privacy', status: 'draft' });
    await env.ok('publish', {});
    expect(await onEach(at, legalOf)).toEqual({ checkout: [both[1]], return: [both[1]], cancel: [both[1]], order: [both[1]] });
    await set({ legal: null });
    await env.ok('publish', {});
    const after = await onEach(at, (x) => [legalOf(x), x.includes('<p class="legal">')]);
    expect(after).toEqual({ checkout: [[], false], return: [[], false], cancel: [[], false], order: [[], false] });
  });

  it('are those in the language of the buyer, else those in the main language', async () => {
    await shop({ locales: ['en', 'de'] });
    await env.ok('pages.translate', { id: 'privacy', locale: 'de', slug: 'datenschutz', title: 'Datenschutz' });
    // Named by its translation, it is the same page.
    expect((await set({ legal: { privacy: 'privacy-de', terms: 'terms' } })).settings.legal).toEqual({ privacy: 'privacy', terms: 'terms' });
    await env.ok('publish', {});
    const german = [['/de/datenschutz', 'Datenschutz'], ['/terms', 'Terms']], english = [['/your-data', 'Your data &amp; you'], ['/terms', 'Terms']];
    expect(await onEach(await walked('de'), legalOf)).toEqual({ checkout: german, return: german, cancel: german, order: german });
    expect(legalOf(await page(checkout('en')))).toEqual(english);
    for (const [href] of german) expect((await env.get(href!)).status).toBe(200);
    await env.ok('pages.update', { id: 'privacy-de', status: 'draft' });
    await env.ok('publish', {});
    expect(legalOf(await page(checkout('de')))).toEqual(english);
  });

  it('are pages that are there and have an address; whoever takes one away is told, and the check names one that nobody can open', async () => {
    await shop({ locales: ['en', 'de'] });
    await env.ok('pages.translate', { id: 'terms', locale: 'de', slug: 'agb', title: 'AGB' });
    await env.ok('pages.create', { id: 'lost', slug: 'lost', title: 'Lost?' });
    const refused = async (patch: object) => { const { code, field, fix } = (await env.run('site.update', { patch })).error; expect(fix).toContain('pages.create'); return [code, field]; };
    expect(await refused({ legal: { privacy: 'nowhere' } })).toEqual(['page_not_found', 'patch.legal.privacy']);
    await set({ notFoundPage: 'lost' });
    expect(await refused({ legal: { terms: 'lost' } })).toEqual(['page_has_no_address', 'patch.legal.terms']);
    await set({ legal: { privacy: 'privacy', terms: 'terms-de' } });
    expect(await refused({ notFoundPage: 'terms' })).toEqual(['page_has_no_address', 'patch.notFoundPage']);
    expect((await env.ok('site.get')).settings).toMatchObject({ notFoundPage: 'lost', legal: { privacy: 'privacy', terms: 'terms' } });

    const gone = async (id: string) => (await env.run('batch', { ifUnchanged: { revision: 0, records: [], goes: [`page:${id}`], uses: [] }, ops: [{ cmd: 'pages.delete', input: { id } }] })).error;
    for (const [id, setting] of [['privacy', 'legal.privacy'], ['terms', 'legal.terms'], ['terms-de', 'legal.terms']] as const)
      expect(await gone(id)).toMatchObject({ code: 'used_elsewhere', message: expect.stringContaining(`settings:${setting}`), data: { uses: [expect.objectContaining({ entity: 'settings', id: setting, gone: expect.objectContaining({ entity: 'page', id }) })] } });

    const warned = async () => { const { errors, warnings } = await env.ok('validate'); expect(errors).toEqual([]); return warnings.filter((x: any) => x.code === 'legal_page').map((x: any) => x.where); };
    expect(await warned()).toEqual([]);
    await env.ok('pages.update', { id: 'terms', status: 'draft' });
    expect(await warned()).toEqual(['settings.legal.terms']);
    await env.ok('pages.delete', { id: 'privacy' });
    expect(await warned()).toEqual(['settings.legal.privacy', 'settings.legal.terms']);
    await env.ok('publish', {});
    expect(legalOf(await page(checkout()))).toEqual([]);
    expect((await set({ legal: { privacy: null } })).settings.legal).toEqual({ terms: 'terms' });
  });

  it('are named by the answer of whatever command takes one away, without a guard', async () => {
    await shop({ locales: ['en', 'de'] });
    await env.ok('pages.translate', { id: 'terms', locale: 'de', slug: 'agb', title: 'AGB' });
    await set({ legal: { privacy: 'privacy', terms: 'terms' } });
    await env.ok('publish', {});
    const lost = (setting: string, id: string, title: string) => [{ entity: 'settings', id: setting, gone: { entity: 'page', id, title } }];
    const privacy = lost('legal.privacy', 'privacy', 'Your data & you');

    expect(await env.ok('pages.delete', { id: 'privacy' })).toEqual({ deleted: 'privacy', sectionsDeleted: [], uses: privacy });
    await env.ok('undo', {});
    // In a batch that nobody guards too, and for a translation.
    const { results } = await env.ok('batch', { ops: ['privacy', 'terms-de', 'terms'].map((id) => ({ cmd: 'pages.delete', input: { id } })) });
    expect(results.map((r: any) => r.data.uses)).toEqual([privacy, lost('legal.terms', 'terms-de', 'AGB'), lost('legal.terms', 'terms', 'Terms of sale of this website')]);
    await env.ok('undo', { steps: 3 });

    // Taking back that a page was made deletes it as well.
    const made = (await env.ok('revisions.list', { entity: 'page', id: 'privacy' })).revisions.at(-1);
    expect(made.change).toBe('create');
    expect((await env.ok('revisions.revert', { id: made.id, force: true })).uses).toEqual(privacy);
    await env.ok('undo', {});

    // Once another page is chosen, nothing is lost with the old one, and nothing is said.
    await env.ok('pages.create', { id: 'privacy-new', slug: 'privacy-new', title: 'Privacy' });
    await set({ legal: { privacy: 'privacy-new' } });
    expect(await env.ok('pages.delete', { id: 'privacy' })).toEqual({ deleted: 'privacy', sectionsDeleted: [] });
  });
});

describe('whom a buyer asks', () => {
  it('is the email address of the business, else its phone number, else nobody, without an empty line', async () => {
    await shop({ settings: { business: { email: 'hello@example.com', phone: '+1 555 0100' } } });
    const at = await walked(), all = <T>(x: T) => ({ checkout: x, return: x, cancel: x, order: x });
    expect(await onEach(at, contactOn)).toEqual(all(['mailto:hello@example.com', 'hello@example.com']));
    await set({ business: { email: null, phoneDisplay: '(555) 0100' } });
    expect(await onEach(at, contactOn)).toEqual(all(['mailto:hello@example.com', 'hello@example.com']));
    await env.ok('publish', {});
    expect(await onEach(at, contactOn)).toEqual(all(['tel:+15550100', '(555) 0100']));
    await set({ business: { phone: null, phoneDisplay: null } });
    await env.ok('publish', {});
    expect(await onEach(at, (html) => /question|mailto:|tel:|<p>\s*<\/p>/.test(html))).toEqual(all(false));
  });

  it('stands there as it was typed, and nothing in it becomes a tag or a part of the message', async () => {
    await shop({ settings: { business: { email: 'a"b<i>&c?subject=x@example.com' } } });
    expect(contactOn(await page(checkout()))).toEqual(['mailto:a%22b%3Ci%3E%26c%3Fsubject%3Dx@example.com', 'a"b&lt;i&gt;&amp;c?subject=x@example.com']);
  });

  it('is named in the emails with the receipt, about a renewal and about a new version, and gets the answers: as it is published, whatever the draft says', async () => {
    await shop({ settings: { business: { email: 'hello@example.com' } } });
    const mail = await service();
    await set({ name: 'Another name', business: { email: 'draft@example.com' } });
    const home = await pay(await toPayPal());
    await arrived(mail, 'jo.buyer@example.com', 1);
    await renew(home);
    await arrived(mail, 'jo.buyer@example.com', 2);
    await newVersion('1.1.0');
    const three = await arrived(mail, 'jo.buyer@example.com', 3);
    expect(three.map((m) => m.subject)).toEqual(['Your download: Repair guide | Demo Salon', 'Renewal: Repair guide | Demo Salon', 'Repair guide: version 1.1.0 is here | Demo Salon']);
    for (const m of three) {
      expect(m.reply_to, m.subject).toBe('hello@example.com');
      for (const body of [m.text, m.html]) { expect(body, m.subject).toContain('Do you have a question? Reply to this email or write to hello@example.com.'); expect(body, m.subject).not.toMatch(/draft@example\.com|Another name/); }
      expect(m.text.indexOf('/_kz/shop/o/'), m.subject).toBeLessThan(m.text.indexOf('hello@example.com'));
    }
    // The seller answers the buyer.
    expect(mail.to('owner@example.com')[0].reply_to).toBe('jo.buyer@example.com');

    // With a number alone nobody is asked to answer the email, and without both nothing is said.
    const next = async (business: object, who: string) => { await set({ business }); await env.ok('publish', {}); await env.ok('orders.add', { product: 'guide', email: who, send: true }); return (await arrived(mail, who, 1))[0]; };
    const call = await next({ email: null, phone: '+1 555 0100' }, 'call@example.com'), none = await next({ phone: null }, 'none@example.com');
    for (const body of [call.text, call.html]) { expect(body).toContain('Do you have a question? Call +1 555 0100.'); expect(body).not.toContain('Reply to this email'); }
    for (const body of [none.text, none.html]) expect(body).not.toContain('Do you have a question?');
    expect([call, none].map((m) => 'reply_to' in m)).toEqual([false, false]);
  });
});

describe('before the first publish', () => {
  const BUYER = 'bank@example.com', add = () => env.ok('orders.add', { product: 'guide', email: BUYER, send: true });
  const unsent = { status: 'failed', attempts: 1, sentAt: null, nextTryAt: null, error: expect.stringMatching(/not published yet.*orders\.resend/) };

  it('no email with the link goes to a buyer, whichever command sends it, and afterwards it has the published contact and opens the receipt and the download', async () => {
    await shop({ published: false, settings: { business: { email: 'draft@example.com' } } });
    const mail = await service(), { id, emails, look } = await add();
    expect([emails.buyer, look]).toEqual([unsent, true]);
    expect((await env.ok('orders.resend', { id })).emails.buyer).toEqual(unsent);
    expect((await env.ok('orders.resend', { id, newLink: true })).emails.buyer).toEqual(unsent);
    // One that waited in the queue, and one about a new version, go the same way.
    env.platform.site('demo').db.run("UPDATE shop_mails SET due_at=? WHERE id=(SELECT MAX(id) FROM shop_mails)", '2020-01-01T00:00:00.000Z');
    await newVersion('1.1.0');
    const notices = async () => (await env.ok('products.versions.list', { product: 'guide' })).versions.find((v: any) => v.version === '1.1.0').emails;
    await expect.poll(async () => { await env.platform.mails.tick(); clock.now = new Date(clock.now.getTime() + 15_000); return notices(); }).toEqual({ next: 1, sent: 0, waiting: 0, failed: 1 });
    expect((await env.ok('orders.get', { id })).emails.buyer).toEqual({ ...unsent, attempts: 2 });
    expect(env.platform.site('demo').db.get<{ error: string }>("SELECT error FROM shop_mails WHERE kind='notice'")!.error).toContain('release the version again with notify:true');
    expect(mail.got).toEqual([]);

    await set({ business: { email: 'hello@example.com' } });
    await env.ok('publish', {});
    await set({ business: { email: 'later@example.com' } });
    expect((await env.ok('orders.resend', { id })).emails.buyer).toMatchObject({ status: 'sent', error: null });
    const [sent] = mail.to(BUYER);
    expect(sent.reply_to).toBe('hello@example.com');
    for (const body of [sent.text, sent.html]) { expect(body).toContain('write to hello@example.com'); expect(body).not.toMatch(/draft@|later@/); }
    const order = await env.get(/\/_kz\/shop\/o\/[^\s"]+/.exec(sent.text)![0]), html = await order.text();
    expect([order.status, html.includes('Receipt')]).toEqual([200, true]);
    expect((await env.get(/href="(\/_kz\/shop\/o\/[^"]+\/guide\.txt)"/.exec(html)![1]!)).status).toBe(200);
    await env.ok('products.versions.release', { product: 'guide', version: '1.1.0', notify: true });
    expect((await arrived(mail, BUYER, 2))[1].subject).toContain('1.1.0');
  });

  it('a try with the practice PayPal writes no link into the log either', async () => {
    await shop({ published: false });
    const { id, emails } = await add(), logged = () => vi.mocked(env.platform.log).mock.calls.filter(([, , about]) => JSON.stringify(about ?? {}).includes('/_kz/shop/o/')).length;
    expect([emails.buyer, emails.onlyLogged, logged()]).toEqual([unsent, true, 0]);
    await env.ok('publish', {});
    expect((await env.ok('orders.resend', { id })).emails.buyer.status).toBe('sent');
    expect(logged()).toBe(1);
  });
});

describe('the name of the website', () => {
  it('stands once in the subject of every email in every language, and in the title of the checkout', async () => {
    await shop({ site: 'Opsizen', product: 'Opsizen', locales: LANGUAGES });
    const mail = await service(), who = (L: string) => `${L}@example.com`, subjects: Record<string, string[]> = {};
    for (const L of LANGUAGES) {
      expect(/<title>([^<]*)/.exec(await page(checkout(L)))![1], L).toBe('Opsizen');
      await env.ok('orders.add', { product: 'guide', email: who(L), locale: L, send: true });
      const [receipt] = await arrived(mail, who(L), 1);
      await renew(/\/_kz\/shop\/o\/[^\s"]+/.exec(receipt.text)![0]);
      await arrived(mail, who(L), 2);
    }
    await newVersion('1.1.0');
    for (const L of LANGUAGES) subjects[L] = (await arrived(mail, who(L), 3)).map((m) => m.subject);
    expect(subjects.en).toEqual(['Your download: Opsizen', 'Renewal: Opsizen', 'Opsizen: version 1.1.0 is here']);
    for (const [L, all] of Object.entries(subjects)) for (const subject of all) expect(subject.split('Opsizen'), `${L}: ${subject}`).toHaveLength(2);

    // Another product has the name behind it again, in each of them.
    await env.ok('products.set', { id: 'guide', name: 'Repair guide' });
    for (const L of LANGUAGES) {
      expect(/<title>([^<]*)/.exec(await page(checkout(L)))![1], L).toBe('Repair guide | Opsizen');
      await env.ok('orders.add', { product: 'guide', email: `other-${L}@example.com`, locale: L, send: true });
      expect((await arrived(mail, `other-${L}@example.com`, 1))[0].subject, L).toMatch(/Repair guide.* \| Opsizen$/);
    }
  });

  it.each([
    ['Your download: OPSIZEN Pro', 'Opsizen', false], ['Your download: Repair guide', 'Demo Salon', true], ['Your download: The demo salon guide', 'Demo Salon', false],
    ['Your download: Party planner', 'Art', true], ['Your download: Art2', 'Art', true], ['Your download: The art of repair', 'Art', false], ['Your download: Art, explained', 'Art', false],
    ['Your download: Cafe\u0301 guide', 'Caf\u00e9', false], ['Your download: Cafe\u0301s', 'Caf\u00e9', true], ['Your download: Cafe\u0301', 'Cafe', true], ['Ihr Download: STRASSE', 'Straße', false],
    ['Your download: C++ (new)', 'C++', false], ['Your download: a.b', 'a+b', true], ['您的下载：修理店指南', '修理店', false], ['您的下载：指南', '修理店', true], ['ダウンロードのご案内：東京サロンの本', '東京サロン', false], ['您的下载：Opsizen指南', 'Opsizen', false],
    ['आपका डाउनलोड: कला', 'कल', true],
  ])('%s, on "%s": added %s', (text, site, added) => { expect(withSiteName(text, site)).toBe(added ? `${text} | ${site}` : text); });
});

describe('products.get', () => {
  it('says what buyers can read as it is published, with null for what is missing, and asks for none of it', async () => {
    await shop();
    const read = async () => { const { buyerInfo, todo, missing, onSale } = await env.ok('products.get', { id: 'guide' }); return { buyerInfo, rest: { todo, missing, onSale } }; };
    const empty = { contact: null, privacy: null, terms: null }, before = await read();
    expect(before.buyerInfo).toEqual(empty);
    expect(before.rest.onSale).toBe(true);
    expect(JSON.stringify(before.rest)).not.toMatch(/privacy|terms|contact/i);
    expect((await env.get(checkout())).status).toBe(200);
    await set({ business: { email: 'hello@example.com' }, legal: { terms: 'terms' } });
    expect((await read()).buyerInfo).toEqual(empty);
    await env.ok('publish', {});
    expect(await read()).toEqual({ buyerInfo: { contact: 'hello@example.com', privacy: null, terms: { title: 'Terms', path: '/terms' } }, rest: before.rest });
  });
});
