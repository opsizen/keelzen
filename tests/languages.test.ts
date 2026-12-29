// The languages that Keelzen speaks: their files, which of them a language tag means, and what visitors, people who sign in and the
// readers of an email get of them.
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { MAX_BUNDLE_BYTES, workerBundle } from '../src/adapters/node/deploy-cloudflare.js';
import { inviteMessage } from '../src/core/invite-mail.js';
import { autoReplyEmail, displayValue, leadEmail } from '../src/core/notify.js';
import type { FormsFile } from '../src/deploy/cloudflare/shared.js';
import { handle, resetCaches } from '../src/deploy/cloudflare/worker.js';
import { t as accessText } from '../src/i18n/access.js';
import type { FormDef, FormField } from '../src/core/forms.js';
import { formatDate, formatMoney, formatTime, languageName, rangeSign, t } from '../src/i18n/index.js';
import { ACCESS_TEXTS, SITE_TEXTS, langTag, systemFonts, textLocale, uiLocale, uiLocales } from '../src/i18n/languages.js';
import { textWidth } from '../src/core/util.js';
import { makeEnv, type Env } from './helpers.js';

type Dict = Record<string, string>;
const real = uiLocales();

let env: Env | undefined;
afterEach(() => { env?.close(); env = undefined; });

/** What is wrong with the texts of a language beside the English ones. */
function problems(en: Dict, texts: Dict): string[] {
  // A sentence may need a place twice: « de {step} en {step} ».
  const holes = (s: string) => [...new Set(s.match(/\{[^}]*\}/g) ?? [])].sort().join(' ');
  return [
    ...Object.keys(en).filter((k) => !(k in texts)).map((k) => `${k}: missing`),
    ...Object.keys(texts).filter((k) => !(k in en)).map((k) => `${k}: not in English`),
    ...Object.entries(texts).filter(([k, v]) => k in en && holes(v) !== holes(en[k]!)).map(([k, v]) => `${k}: has ${holes(v) || 'no place'}, English ${holes(en[k]!) || 'none'}`),
    ...Object.entries(texts).filter(([, v]) => typeof v !== 'string' || !v.trim() || v !== v.trim() || /[<>]|&\w+;/.test(v)).map(([k]) => `${k}: empty, with spaces around it, or with HTML`),
  ];
}

it('a page and an entry say in which languages they are shown', async () => {
  env = await makeEnv();
  await env.ok('site.update', { patch: { locales: ['en', 'ja'] } });
  await env.ok('types.set', { id: 'cut', def: { name: 'Cuts', fields: [] } });
  await env.ok('entries.create', { type: 'cut', id: 'fringe', title: 'Fringe', status: 'draft' });
  await env.ok('entries.create', { type: 'cut', id: 'fringe-ja', title: '前髪カット', locale: 'ja', translationOf: 'fringe' });
  await env.ok('pages.create', { id: 'prices', title: 'Prices', slug: 'prices' });
  await env.ok('pages.translate', { id: 'prices', locale: 'ja' });
  await env.ok('pages.update', { id: 'prices', status: 'draft' });
  const of = async (name: string, id: string) => (await env!.ok(name, { id })).translations.map((x: { locale: string; status: string }) => [x.locale, x.status]);
  expect([await of('entries.get', 'fringe'), await of('pages.get', 'prices')]).toEqual(Array(2).fill([['en', 'draft'], ['ja', 'published']]));
});

describe('the files of the languages', () => {
  const root = path.join(import.meta.dirname, '..', 'src', 'i18n');
  const files = (dir: string) => fs.readdirSync(path.join(root, dir)).map((f) => path.basename(f, '.json')).sort();

  it('each stand in both lists, and each list has a file for each', () => {
    expect(files('locales')).toEqual([...real].sort());
    expect(files('access')).toEqual([...real].sort());
    expect(real).toEqual(expect.arrayContaining(['en', 'vi', 'es', 'fr', 'de', 'nb', 'ja', 'zh', 'hi']));
  });

  it('have the texts of the English ones, with the same places in braces', () => {
    for (const id of real) {
      expect(problems(SITE_TEXTS.en, SITE_TEXTS[id]!), `locales/${id}.json`).toEqual([]);
      expect(problems(ACCESS_TEXTS.en, ACCESS_TEXTS[id]!), `access/${id}.json`).toEqual([]);
    }
    expect(Object.keys(ACCESS_TEXTS.en).filter((k) => k in SITE_TEXTS.en), 'in one file only').toEqual([]);
  });

  it('are refused with what is wrong in them', () => {
    const { menu: _, ...rest } = SITE_TEXTS.en;
    expect(problems(SITE_TEXTS.en, { ...rest, extra: 'x', call_us: 'Rufen Sie an', 'days.Mo': ' ', rights: '© {year} {Name}', home: '<b>Start</b>' })).toEqual([
      'menu: missing', 'extra: not in English', 'call_us: has no place, English {phone}', 'rights: has {Name} {year}, English {name} {year}',
      'home: empty, with spaces around it, or with HTML', 'days.Mo: empty, with spaces around it, or with HTML',
    ]);
  });

  it('name themselves, so that somebody finds the own language in a page of another', () => {
    const names = real.map((id) => SITE_TEXTS[id]!['connect.this_language']);
    expect(new Set(names).size).toBe(real.length);
  });
});

it('a language tag means one of the languages, or none', () => {
  const means = (tags: string[]) => tags.map((x) => `${x} ${uiLocale(x) ?? '-'}`);
  expect(means(['en', 'en-GB', 'de-CH', 'DE', 'es-MX', 'fr-CA', 'vi-VN', 'ja-JP', 'hi-IN', 'nb-NO', 'no', 'no-NO', 'nn', 'nn-NO']))
    .toEqual(['en en', 'en-GB en', 'de-CH de', 'DE de', 'es-MX es', 'fr-CA fr', 'vi-VN vi', 'ja-JP ja', 'hi-IN hi', 'nb-NO nb', 'no nb', 'no-NO nb', 'nn nb', 'nn-NO nb']);
  expect(means(['zh', 'zh-CN', 'zh-SG', 'zh-Hans', 'zh-Hans-CN', 'zh-Hans-HK'])).toEqual(['zh zh', 'zh-CN zh', 'zh-SG zh', 'zh-Hans zh', 'zh-Hans-CN zh', 'zh-Hans-HK zh']);
  // Traditional Chinese has words of its own: English is more honest than simplified texts.
  expect(means(['zh-TW', 'zh-HK', 'zh-MO', 'zh-Hant', 'zh-Hant-TW', 'pt-BR', 'nl', 'constructor', '']))
    .toEqual(['zh-TW -', 'zh-HK -', 'zh-MO -', 'zh-Hant -', 'zh-Hant-TW -', 'pt-BR -', 'nl -', 'constructor -', ' -']);
  expect(['zh-TW', 'pt-BR', 'constructor'].map((x) => t(x, 'closed'))).toEqual(['Closed', 'Closed', 'Closed']);
  // Whoever adds it later only adds its files.
  SITE_TEXTS['zh-Hant'] = SITE_TEXTS.en;
  try { expect(means(['zh-TW', 'zh-Hant-HK', 'zh', 'zh-CN'])).toEqual(['zh-TW zh-Hant', 'zh-Hant-HK zh-Hant', 'zh zh', 'zh-CN zh']); } finally { delete SITE_TEXTS['zh-Hant']; }

  expect(['en-GB', 'de', 'de-AT', 'no', 'nn-NO', 'zh', 'zh-CN', 'zh-TW', 'pt-BR'].map(textLocale)).toEqual(['en-GB', 'de', 'de-AT', 'nb', 'nb', 'zh-Hans', 'zh-CN', 'en', 'en']);
  expect(['zh', 'ja'].map(langTag)).toEqual(['zh-Hans', 'ja']);
});

it('texts of signing in come from their own list, all others from that of the pages', () => {
  for (const id of uiLocales()) {
    expect(accessText(id, 'connect.password')).toBe(ACCESS_TEXTS[id]!['connect.password']);
    expect(accessText(id, 'connect.allow')).toBe(SITE_TEXTS[id]!['connect.allow']);
  }
  expect(accessText('zh-TW', 'connect.password')).toBe('Password');
});

/** How the runtime writes a day and a price in each language. */
const WRITTEN: Record<string, [date: string, price: string]> = {
  es: ['24 de diciembre de 2026', '12,50 €'], fr: ['24 décembre 2026', '12,50 €'], de: ['24. Dezember 2026', '12,50 €'], nb: ['24. desember 2026', '12,50 €'],
  ja: ['2026年12月24日', '€12.50'], zh: ['2026年12月24日', '€12.50'], hi: ['24 दिसंबर 2026', '€12.50'],
};
/** What stands between two times; Chinese has a stroke or 至, with the version of the data. */
const RANGE: Record<string, string> = { es: '–', fr: ' – ', de: '–', nb: '–', ja: '～', zh: rangeSign('zh'), hi: ' – ' };
const plain = (s: string) => s.replace(/[\u00a0\u202f]/g, ' ');

describe('a site in one of the languages', () => {
  it('writes days, times and prices the way of the language', () => {
    for (const [id, [date, price]] of Object.entries(WRITTEN)) {
      expect([formatDate('2026-12-24', id), formatMoney(12.5, 'EUR', id)].map(plain), id).toEqual([date, price]);
    }
  });

  it('writes a time in the short form of the language, the same on the pages, in the emails and in the admin', () => {
    const times = (id: string) => ['09:00', '03:30', '17:30', '00:05'].map((x) => plain(formatTime(x, id)));
    for (const id of ['de', 'nb', 'fr', 'vi', 'zh']) expect(times(id), id).toEqual(['09:00', '03:30', '17:30', '00:05']);
    for (const id of ['ja', 'es']) expect(times(id), id).toEqual(['9:00', '3:30', '17:30', '0:05']);
    expect(times('hi')).toEqual(['9:00 am', '3:30 am', '5:30 pm', '12:05 am']);
    expect(times('en')).toEqual(['9:00 AM', '3:30 AM', '5:30 PM', '12:05 AM']);
    // The admin asks for { timeStyle: 'short' } itself.
    for (const id of real) expect(formatTime('09:05', id), id).toBe(new Intl.DateTimeFormat(id, { timeStyle: 'short', timeZone: 'UTC' }).format(Date.UTC(2026, 11, 24, 9, 5)));
  });

  it('joins hours, a day with its time, and values the way of the language', () => {
    for (const [id, sign] of Object.entries(RANGE)) expect(rangeSign(id), id).toBe(sign);
    expect([rangeSign('en'), rangeSign('vi'), rangeSign('ja-JP')]).toEqual([' – ', '–', '～']);
    expect(['–', '至']).toContain(rangeSign('zh'));
    const f = { name: 'visit', label: 'Visit', type: 'datetime' } as FormField, several = { name: 'extras', label: 'Extras', type: 'checkbox', options: [{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }] } as unknown as FormField;
    expect(['en', 'de', 'ja', 'zh'].map((id) => plain(displayValue(f, '2026-12-24T14:30', id, { defaultLocale: id, locales: [id] })))).toEqual(['Thursday, December 24, 2026, 2:30 PM', 'Donnerstag, 24. Dezember 2026, 14:30', '2026年12月24日木曜日 14:30', '2026年12月24日星期四 14:30']);
    expect(['en', 'de', 'ja', 'zh'].map((id) => displayValue(several, ['a', 'b'], id, { defaultLocale: id, locales: [id] }))).toEqual(['A, B', 'A, B', 'A、B', 'A、B']);
  });

  it('names the language of a visitor in the email, not its code', () => {
    const name = (locale: string, defaultLocale: string) => {
      const { text } = leadEmail({ id: 'contact', fields: [] } as unknown as FormDef, { fields: {}, locale, page: '/', createdAt: '2026-12-22T09:00:00+01:00' }, { name: 'Demo Salon', defaultLocale, locales: [locale, defaultLocale], timezone: 'Europe/Berlin' });
      return text.split('\n').find((x) => x.startsWith(t(defaultLocale, 'email.language')));
    };
    expect([name('ja', 'en'), name('ja', 'vi')]).toEqual(['Language: Japanese', `${t('vi', 'email.language')}: Tiếng Nhật`]);
    expect([languageName('de', 'de'), languageName('en', 'ja'), languageName('not a tag', 'en')]).toEqual(['Deutsch', '英語', 'not a tag']);
  });

  it('has its texts, dates, opening hours and booking times on the pages, in the errors of a form and in the emails', async () => {
    for (const [id, [date]] of Object.entries(WRITTEN)) {
      const open = plain(formatTime('09:30', id));
      const now = new Date('2026-12-22T08:00:00Z');
      const e = env = await makeEnv({ locales: [id], now: () => now });
      const own = (key: string, vars?: Record<string, string>) => t(id, key, vars);
      await e.ok('site.update', { patch: { timezone: 'Europe/Berlin', currency: 'EUR', business: { hours: [{ days: ['Mo', 'Tu', 'We', 'Th'], opens: '09:30', closes: '17:00' }] } } });
      await e.ok('types.set', { id: 'course', def: { name: 'Course', fields: [{ name: 'starts', label: 'Starts', type: 'date' }] } });
      await e.ok('entries.create', { type: 'course', title: 'Pottery', fields: { starts: '2026-12-24' } });
      await e.ok('forms.create', { preset: 'booking' });
      await e.ok('pages.create', { id: 'book', slug: 'book', title: 'Book' });
      await e.ok('components.set', { name: 'course-card', html: '<div><kz-field name="starts"></kz-field></div>' });
      await e.ok('sections.create', { id: 'book-form', page: 'book', html: '<section data-kz-section="book-form" class="kz-section"><h1>Book</h1><kz-slot name="list" of="course" card="course-card"></kz-slot><kz-slot name="hours"></kz-slot><kz-form name="booking"></kz-form></section>' });
      await e.ok('publish');
      const html = plain(await (await e.get('/book')).text());
      expect(html).toContain(`<html lang="${id}"`);
      for (const text of [own('skip_to_content'), `<th scope="row">${own('days.Mo')}</th>`, own('closed'), date, `<td>${open}${RANGE[id]}${plain(formatTime('17:00', id))}</td>`, `<option value="09:30">${open}</option>`, own('preset.date'), own('form.choose_time'), own('preset.book')]) expect(html, id).toContain(text);
      expect(plain(await (await e.get('/nothing')).text())).toContain(own('not_found.title'));

      // The form without JavaScript: a page of its own, in the language of the one before.
      const send = (more: Record<string, string>, accept = 'text/html') => e.app.request('/_kz/lead', { method: 'POST', headers: { host: 'demo.test', accept, 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ _form: 'booking', _kz_locale: id, _kz_page: '/book', name: 'Ann', phone: '+49 30 555 0100', email: 'ann@example.com', service: 'Cut', ...more }) });
      const refused = plain(await (await send({ date: '2026-12-01', time: '09:30' })).text());
      expect(refused).toContain(`<html lang="${langTag(id)}">`);
      expect(refused).toContain(plain(own('lead.err.date_min', { date: formatDate('2026-12-22', id) })));

      expect(await (await send({ date: '2026-12-24', time: '09:30' }, 'application/json')).json(), id).toMatchObject({ ok: true });
      // What programs read and what is stored has the 24 hours of "HH:MM", in every language.
      expect(html, id).toMatch(/"opens":"09:30","closes":"17:00"/);
      expect((await e.ok('site.get')).settings.business.hours, id).toMatchObject([{ opens: '09:30', closes: '17:00' }]);
      expect((await e.ok('leads.list')).leads[0].fields, id).toMatchObject({ date: '2026-12-24', time: '09:30' });
      const def = e.platform.site('demo').forms().get('booking')! as any, lead = { fields: { name: 'Ann', email: 'ann@example.com', date: '2026-12-24', time: '09:30' }, locale: id, page: '/book', createdAt: '2026-12-22T09:00:00+01:00' };
      const site = { name: 'Demo Salon', defaultLocale: id, locales: [id], timezone: 'Europe/Berlin' };
      const mail = leadEmail(def, lead, site);
      expect(mail.subject).toBe(own('email.new_from.booking', { name: 'Ann', site: 'Demo Salon' }));
      expect(mail.html).toContain(own('email.new.booking', { site: 'Demo Salon' }));
      // The colon is part of the language: « Heure : 09:30 », 時間：9:30.
      expect(plain(mail.text)).toContain(plain(own('email.line', { label: own('preset.time'), value: open })));
      expect(mail.html).toContain(`<html lang="${id}">`);
      const reply = autoReplyEmail({ ...def, notify: { ...def.notify, autoReply: { field: 'email', subject: 'Thanks', body: 'See you.' } } }, lead, site)!;
      for (const m of [mail, reply]) expect(m.html).toContain(`${systemFonts(id, '-apple-system,Segoe UI')},`);
      e.close(); env = undefined;
    }
  }, 120_000);

  it('in traditional Chinese has English texts and says so to nobody as simplified Chinese; the dates are its own', async () => {
    const e = env = await makeEnv({ locales: ['zh-TW'], now: () => new Date('2026-12-22T08:00:00Z') });
    expect(await (await e.get('/')).text()).toMatch(/<html lang="en">[^]*This website is not published yet/);
    await e.ok('publish');
    const html = await (await e.get('/')).text();
    expect(html).toContain('<html lang="zh-TW"');
    expect(html).toContain('Skip to content');
    expect(formatDate('2026-12-24', 'zh-TW')).toBe('2026年12月24日');
    const r = await e.run('site.update', { patch: { locales: ['zh-Hant'] } });
    expect(JSON.stringify(r.error)).toContain('zh-TW');
  });

  it('from right to left has its pages laid out that way, where phone numbers and the English texts keep their order; pages in the other languages stay as they are', async () => {
    const e = env = await makeEnv({ locales: ['en', 'ar'], now: () => new Date('2026-12-22T08:00:00Z') });
    await e.ok('site.update', { patch: { business: { phone: '+97145550100', phoneDisplay: '+971 4 555 0100' } } });
    await e.ok('forms.create', { id: 'ask', fields: [{ name: 'email', type: 'email', label: 'Email', required: true }] });
    await e.ok('pages.create', { id: 'reach', slug: 'reach', title: 'Contact' });
    await e.ok('sections.create', { id: 'reach-us', page: 'reach', html: '<section data-kz-section="reach-us" class="kz-section"><span class="kz-eyebrow">Since 1998</span><h1>Contact</h1><ul class="kz-list-check"><li class="text-right">Every day</li></ul><kz-slot name="contact"></kz-slot><kz-form name="ask"></kz-form></section>' });
    await e.ok('pages.translate', { id: 'reach', locale: 'ar' });
    await e.ok('publish');
    const refused = async (locale: string) => (await (await e.app.request('/_kz/lead', { method: 'POST', headers: { host: 'demo.test', accept: 'application/json', 'content-type': 'application/json' }, body: JSON.stringify({ _form: 'ask', _kz_locale: locale }) })).json() as any).error.message;
    const held = (text: string) => `\u2066${text}\u2069`, name = '\u2068Demo Salon\u2069';
    const left = ['<html lang="en">', '.kz-list-check li{position:relative;padding-left:1.8rem}', 'letter-spacing:.12em', '>+971 4 555 0100</a>', '© 2026 Demo Salon. All rights reserved.'];
    const right = ['<html lang="ar" dir="rtl">', '.kz-list-check li{position:relative;padding-right:1.8rem}', 'letter-spacing:0', '><bdi dir="ltr">+971 4 555 0100</bdi></a>', held(`© 2026 ${name}. All rights reserved.`)];
    for (const [path, has, not] of [['/reach', left, right], ['/ar/reach', right, left]] as const) {
      const html = await (await e.get(path)).text();
      expect(has.filter((x) => !html.includes(x)), path).toEqual([]);
      expect(not.filter((x) => html.includes(x)), path).toEqual([]);
      expect(html, path).toContain('.text-right{text-align:right}'); // whoever writes a side on the page means it
      expect(html, path).toContain('>Send</button>');
    }
    expect([await refused('en'), await refused('ar')]).toEqual(['Please fill in “Email”.', held('Please fill in “\u2068Email\u2069”.')]);
  });
});

it('a text for the same language with another region stands on the button, before one in another language', async () => {
  env = await makeEnv({ locales: ['nb', 'en'] });
  await env.ok('site.update', { patch: { header: { cta: { label: { nb: 'Bestill', 'en-GB': 'Book now' }, href: '/' } } } });
  const button = async (path: string) => />([^<>]*)<\/a>/.exec((await (await env!.get(path)).text()).split('<a class="kz-btn primary')[1] ?? '')?.[1];
  await env.ok('publish');
  expect([await button('/'), await button('/en')]).toEqual(['Bestill', 'Book now']);
});

it('a text in a language that is off is kept and reaches no visitor; one that is on stands in for another', async () => {
  const e = env = await makeEnv({ locales: ['en', 'nb', 'de'], now: () => new Date('2026-12-22T08:00:00Z') });
  const only = (text: string) => ({ nb: `Norsk ${text}` });
  await e.ok('site.update', { patch: {
    description: only('beskrivelse'), tagline: only('slagord'), announcement: { text: only('linje') }, business: { phone: '+47 555 0100' },
    header: { cta: { label: only('knapp'), href: '/book' } }, dock: { enabled: true, cta: { label: only('bunn'), href: '/book' } }, footer: { text: only('bunntekst'), note: only('slutt') }, notFound: { title: only('borte') },
  } });
  await e.ok('types.set', { id: 'course', def: { name: 'Course', fields: [{ name: 'level', label: 'Level', type: 'select', options: [{ slug: 'first', name: only('nivå') }] }] } });
  await e.ok('entries.create', { type: 'course', title: 'Pottery', fields: { level: 'first' } });
  await e.ok('entries.create', { type: 'course', title: 'Norsk keramikk', locale: 'nb' });
  await e.ok('components.set', { name: 'course-card', html: '<div><kz-field name="level"></kz-field></div>' });
  await e.ok('forms.create', { id: 'ask',
    fields: [{ name: 'email', type: 'email', label: only('e-post'), placeholder: only('hint') }, { name: 'course', type: 'select', label: 'Course', optionsFrom: { type: 'course' } }, { name: 'way', type: 'radio', label: 'Way', options: [{ value: 'tram', label: only('trikk') }] }],
    submitLabel: only('send'), success: only('takk'), notify: { to: ['owner@example.com'], autoReply: { field: 'email', subject: only('svar'), body: only('brev') } },
  });
  await e.ok('pages.create', { id: 'book', slug: 'book', title: 'Book' });
  await e.ok('sections.create', { id: 'book-form', page: 'book', html: '<section data-kz-section="book-form" class="kz-section"><h1>Book</h1><kz-slot name="list" of="course" card="course-card"></kz-slot><kz-form name="ask"></kz-form></section>' });
  await e.ok('publish');
  const read = async () => (await Promise.all(['/', '/book', '/nothing', '/llms.txt', '/site.webmanifest'].map(async (x) => (await e.get(x)).text()))).join('\n');
  const reply = () => { const s = e.platform.site('demo').settings(); return autoReplyEmail(e.platform.site('demo').forms().get('ask')! as FormDef, { fields: { email: 'ann@example.com', way: 'tram' }, locale: 'en', page: '/book', createdAt: '2026-12-22T09:00:00+01:00' }, s)!; };
  // As long as the language is on, its text is better than none.
  expect((await read()).match(/Norsk [\p{L}-]+/gu)).toEqual(expect.arrayContaining(['Norsk knapp', 'Norsk bunn', 'Norsk linje', 'Norsk nivå', 'Norsk e-post', 'Norsk keramikk']));
  await e.ok('site.update', { patch: { locales: ['en', 'de'] }, formerLocales: { nb: 'hide' } });
  await e.ok('publish');
  const html = await read();
  expect(html).not.toContain('Norsk');
  expect(html).not.toMatch(/<a class="kz-btn primary[^>]*><\/a>/); // no button without a text
  expect(html).toContain('<div class="kz-dock"><a class="kz-btn ghost" href="tel:');
  const mail = reply();
  expect([mail.subject, mail.text]).toEqual(['Demo Salon', expect.stringContaining(t('en', 'form.sent'))]);
  expect(mail.text + mail.html).not.toContain('Norsk');
  // What was written is there again with its language, and the text of a language that is on is taken before it.
  await e.ok('site.update', { patch: { locales: ['en', 'nb', 'de'], header: { cta: { label: { de: 'Termin' } } } } });
  await e.ok('publish');
  expect(await (await e.get('/nb')).text()).toContain('>Norsk knapp</a>');
  await e.ok('site.update', { patch: { locales: ['en', 'de'] }, formerLocales: { nb: 'hide' } });
  await e.ok('publish');
  // The bar takes the button of the header when its own has no text here.
  expect((await (await e.get('/book')).text()).match(/<a class="kz-btn primary[^>]*>Termin<\/a>/g)).toHaveLength(2);
});

it('a full-width title is too long for search engines with half as many characters', async () => {
  const e = env = await makeEnv({ locales: ['ja'] });
  const long = async (title: string) => { await e.ok('seo.set', { page: 'home', patch: { title } }); return (await e.ok('validate')).warnings.filter((w: any) => w.code === 'title_long').map((w: any) => w.message); };
  expect(await long('旧市街の小さなネイルサロン・ご予約はこちらから')).toEqual([]);
  expect(await long('旧市街の小さなネイルサロン、ジェルネイルとハンドケアの専門店・ご予約はこちらから')).toEqual(['Title is 80 characters wide; one of Chinese or Japanese counts as two.']);
  expect(await long('a'.repeat(66))).toEqual(['Title is 66 characters.']);
  // A sign above or below a letter takes no room of its own, one beside it does.
  expect([textWidth('हिन्दी'), 'हिन्दी'.length, textWidth('Hà Nội'.normalize('NFD')), textWidth('ＡＢ 12')]).toEqual([5, 6, 6, 7]);
});

describe('the pages of Keelzen itself', () => {
  const setup = async (accept: string) => (await env!.app.request('/_kz/setup', { headers: { host: 'new.test', 'accept-language': accept } })).text();
  const style = (html: string) => /<style>([^]*?)<\/style>/.exec(html)![1]!;

  it('take the first language of the browser that Keelzen speaks', async () => {
    env = await makeEnv({ site: false });
    env.platform.opts.setupKey = 'secret';
    for (const [accept, lang] of [
      ['de-CH,de;q=0.9,en;q=0.8', 'de'], ['pt-BR,pt;q=0.9,fr;q=0.8,en;q=0.7', 'fr'], ['nn-NO,nn;q=0.9,no;q=0.8,en;q=0.6', 'nb'], ['no', 'nb'], ['ja', 'ja'], ['hi-IN', 'hi'],
      ['zh-CN,zh;q=0.9,en;q=0.8', 'zh-Hans'], ['zh', 'zh-Hans'], ['zh-Hans-SG', 'zh-Hans'],
      // A browser adds "zh" behind "zh-TW" by itself. Only who also names the simplified characters reads them.
      ['zh-TW,zh;q=0.9,en-US;q=0.8,en;q=0.7', 'en'], ['zh-Hant-HK,zh;q=0.9', 'en'], ['zh-TW,zh;q=0.9,ja;q=0.8', 'ja'], ['zh-TW,zh;q=0.9,zh-CN;q=0.8', 'zh-Hans'],
      ['de;q=0,es', 'es'], ['nl,pt', 'en'], ['', 'en'],
    ] as const) {
      const html = await setup(accept);
      const id = lang === 'zh-Hans' ? 'zh' : lang;
      expect(/<html lang="([^"]*)">/.exec(html)![1], accept).toBe(lang);
      expect(html, accept).toContain(accessText(id, 'setup.create'));
    }
  });

  it('bring the fonts of the script and break lines the way of the language', async () => {
    env = await makeEnv({ site: false });
    env.platform.opts.setupKey = 'secret';
    const font = async (accept: string) => /font:16px\/1\.6 ([^}]*)\}/.exec(style(await setup(accept)))![1]!;
    expect(await font('de')).toBe('system-ui,sans-serif');
    expect(await font('zh-TW')).toBe('system-ui,sans-serif');
    // On a Chinese device system-ui is a Chinese font, on a Japanese one a Japanese: the own ones stand before it.
    for (const [id, first, other] of [['ja', 'Hiragino Sans', 'PingFang SC'], ['zh', 'PingFang SC', 'Hiragino Sans'], ['hi', 'Kohinoor Devanagari', 'PingFang SC']] as const) {
      expect(await font(id)).toMatch(new RegExp(`^'${first}',.*,system-ui,sans-serif$`));
      expect(await font(id)).not.toContain(other);
    }
    expect(style(await setup('de'))).toMatch(/main\{hyphens:auto[^]*code,pre,dd[^{]*\{hyphens:manual\}/);
    expect(style(await setup('ja'))).toContain('word-break:auto-phrase');
    for (const id of ['en', 'vi', 'fr', 'zh']) expect(style(await setup(id)), id).not.toContain('hyphens');
  });

  it('the page about an assistant leads to each of the languages, by its own name', async () => {
    env = await makeEnv();
    const page = async (query: string, accept = 'zh-TW,zh;q=0.9') => (await env!.app.request(`/_kz/oauth/authorize?${query}`, { headers: { host: 'demo.test', 'accept-language': accept } })).text();
    const html = await page('client_id=x');
    expect(html).toContain('<html lang="en">');
    const links = [...html.matchAll(/<a href="\?([^"]*)" lang="([^"]*)" hreflang="([^"]*)">([^<]*)<\/a>/g)].map((m) => [m[2], m[3], m[4]]);
    expect(links).toEqual(uiLocales().filter((id) => id !== 'en').map((id) => [langTag(id), langTag(id), SITE_TEXTS[id]!['connect.this_language']]));
    // Who chooses a language gets it, whatever the browser says.
    for (const id of uiLocales()) expect(await page(`client_id=x&ui_locales=${id}`), id).toContain(`<html lang="${langTag(id)}">`);
  });
});

it('an invitation is in the language of the site, its date too, or all of it in English', () => {
  const mail = (locale: string) => inviteMessage(locale, { name: 'Ann', site: 'Demo Salon', link: 'https://demo.test/admin/#/invite/kzi_x', expiresAt: '2027-01-17T08:00:00.000Z', again: false });
  for (const [locale, lang, id, date] of [['de-AT', 'de-AT', 'de', '17. Jänner 2027'], ['nn', 'nb', 'nb', '17. januar 2027'], ['zh', 'zh-Hans', 'zh', '2027年1月17日'], ['zh-TW', 'en', 'en', 'January 17, 2027'], ['pt-BR', 'en', 'en', 'January 17, 2027'], ['en-GB', 'en-GB', 'en', '17 January 2027']] as const) {
    const m = mail(locale);
    expect(m.html, locale).toContain(`<html lang="${lang}">`);
    expect(m.text, locale).toContain(accessText(id, 'invite.once', { date }));
    expect(m.subject, locale).toBe(accessText(id, 'invite.first.subject', { site: 'Demo Salon' }));
  }
  expect(mail('ja').html).toMatch(/style="[^"]*'Hiragino Sans',[^"]*,sans-serif;/);
});

describe('the Worker of a static site', () => {
  const file = { version: 1 as const, site: { slug: 'demo', name: 'Demo', defaultLocale: 'en', locales: ['en', 'de', 'zh-TW'], timezone: 'Europe/Berlin' }, forms: [{ id: 'contact', fields: [{ name: 'email', type: 'email' as const, label: 'Email', required: true }] }] };
  const post = async (body: Record<string, string>, over = {}, forms: FormsFile = file) => {
    resetCaches();
    const db = { prepare: () => ({ bind() { return this; } }), batch: async () => [{ results: [{ n: 1000 }] }, { results: [{ n: 1 }] }], ...over };
    const r = await handle(new Request('https://demo.test/_kz/lead', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(body) }), { DB: db, ASSETS: {} } as any, { waitUntil: () => undefined }, { forms });
    return r.text();
  };

  it('answers a form without JavaScript in the language of its page', async () => {
    const says = (html: string) => [/<html lang="([^"]*)">/.exec(html)![1], /<p>([^<]*)<\/p>/.exec(html)![1]];
    expect(says(await post({ _form: 'contact', _kz_locale: 'de', email: 'nope' }))).toEqual(['de', t('de', 'lead.err.email')]);
    expect(says(await post({ _form: 'gone', _kz_locale: 'de' }))).toEqual(['de', t('de', 'lead.unknown_form')]);
    expect(says(await post({ _form: 'contact', _kz_locale: 'de', email: 'ann@example.com' }))).toEqual(['de', t('de', 'lead.rate_limited')]);
    const failed = async (forms?: FormsFile) => says(await post({ _form: 'contact', _kz_locale: 'de', email: 'ann@example.com' }, { batch: async () => { throw new Error('no database'); } }, forms));
    expect(await failed()).toEqual(['de', t('de', 'form.error')]);
    expect(await failed({ ...file, site: { ...file.site, phone: '+49 30 555010' } })).toEqual(['de', t('de', 'form.error_call')]);
    expect(await failed({ ...file, forms: [{ ...file.forms[0]!, failure: { de: 'Bitte schreiben Sie uns.' } }] })).toEqual(['de', 'Bitte schreiben Sie uns.']);
    expect(says(await post({ _form: 'contact', _kz_locale: 'zh-TW', email: 'nope' }))).toEqual(['en', 'Please enter a valid email address.']);
  });

  it('carries the texts of all languages, none of signing in or for a buyer, and stays far below what the free plan takes', async () => {
    const code = await workerBundle();
    for (const id of real) expect(code, id).toContain(JSON.stringify(SITE_TEXTS[id]!['lead.rate_limited']).slice(1, -1));
    expect(code).not.toContain(ACCESS_TEXTS.en['setup.no_key']);
    expect(code).not.toContain(ACCESS_TEXTS.en['shop.mail.private']);
    expect(Buffer.byteLength(code)).toBeLessThan(MAX_BUNDLE_BYTES);
  });
});
