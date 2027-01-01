// What the admin writes into the picture of a page has to be what the server makes of it after saving: head, foot, line at the top, hours, contact.
import { describe, expect, it } from 'vitest';
import { PARTS_CSS, writeContact, writeFooter, writeHeader, writeHours, writeLine, type Contact } from '../src/lib/chrome';
import { formOf } from '../src/lib/business';
import { rowSign } from '../src/lib/langs';
import { LANGS } from '../src/i18n';
import type { MenuItem } from '../src/screens/shared';
import { postalAddress } from '../../src/core/address';
import { baseCss } from '../../src/core/css';
import { SettingsSchema } from '../../src/core/schema';
import { listSign } from '../../src/i18n';
import { announcementHtml, footerHtml, headerHtml } from '../../src/render/chrome';

const HOURS = [{ days: ['Mo', 'Tu'], opens: '09:00', closes: '12:00' }, { days: ['Mo'], opens: '13:30', closes: '18:00' }, { days: ['Su'], closed: true }];
const BUSINESS = { type: 'Store', phone: '+15555550123', phoneDisplay: '(555) 555-0123', email: 'ask@example.com', address: { street: '1 Main Street', locality: 'Springfield', region: 'IL', postalCode: '60000' }, hours: HOURS };
const item = (label: string, ...children: string[]): MenuItem => ({ label, href: '/' + label.toLowerCase(), ...(children.length ? { children: children.map((x) => item(x)) } : {}) });
const MENUS: Record<string, MenuItem[]> = {
  none: [], one: [item('About')], groups: [item('Services', 'Cut', 'Colour'), item('About'), { label: 'More', children: [item('Jobs')] }, item('Imprint')],
  wide: [item('A', 'B'), item('C', 'D'), item('E', 'F'), item('G', 'H'), item('I')], deep: [{ ...item('A', 'B'), children: [item('B', 'C')] }],
};
/** The parts of a page as the server writes them, in a document of their own. */
function server(items: MenuItem[], more: Record<string, unknown> = {}, locale = 'en'): Document {
  const settings = SettingsSchema.parse({ name: 'Shop', locales: [locale], defaultLocale: locale, header: { cta: { label: 'Book', href: '/book' } }, business: BUSINESS, ...more });
  const ctx = { data: { settings, menus: new Map([[`main:${locale}`, items], [`footer:${locale}`, items]]) }, locale: settings.defaultLocale, now: new Date('2026-12-01'), table: { targetOf: () => undefined, href: (to: string) => to, hrefIn: (to: string) => to, hrefOn: (to: string) => to } } as unknown as Parameters<typeof headerHtml>[0];
  const doc = document.implementation.createHTMLDocument('');
  doc.body.innerHTML = announcementHtml(ctx) + headerHtml(ctx) + '<main></main>' + footerHtml(ctx);
  return doc;
}
/** What somebody sees of it: without names for screen readers, icons and the time when the line ends. */
function seen(doc: Document): string {
  doc.querySelectorAll('svg').forEach((x) => x.remove());
  doc.querySelectorAll('*').forEach((x) => { for (const a of ['aria-label', 'role', 'tabindex', 'data-until']) x.removeAttribute(a); x.classList.remove('is-open'); });
  return doc.body.innerHTML.replace(/></g, '>\n<');
}
const names = Object.keys(MENUS);
const pairs = names.flatMap((a) => names.filter((b) => b !== a).map((b) => [a, b] as const));

describe('the picture of a page', () => {
  it.each(pairs)('menus: from "%s" to "%s"', (a, b) => {
    const store = { type: 'Store' }, search = '/blog', cta = { label: 'Book', href: '/book' };
    for (const more of [{ business: BUSINESS }, { business: store }, { business: { ...store, hours: HOURS } }, { business: store, header: { search } }, { business: BUSINESS, header: { search, cta } }]) {
      const doc = server(MENUS[a]!, more);
      writeHeader(doc, MENUS[b]!, 0);
      writeFooter(doc, MENUS[b]!, MENUS[a]!);
      expect(seen(doc)).toBe(seen(server(MENUS[b]!, more)));
    }
  });

  it('the line at the top: new, changed, without a link, gone', () => {
    const line = (text: string, href?: string) => ({ announcement: { text, href, until: '2099-01-01T00:00:00Z' } });
    const cases: [Record<string, unknown>, string, string][] = [[{}, 'Closed today', '/hours'], [line('Old', '/old'), 'New', ''], [line('Old'), 'Old', '/old'], [line('Old'), '', '']];
    for (const [before, text, href] of cases) {
      const doc = server(MENUS.one!, before);
      writeLine(doc, text, href);
      expect(seen(doc)).toBe(seen(server(MENUS.one!, text ? line(text, href || undefined) : {})));
    }
  });

  it.each(['en', 'de', 'ja'])('hours and contact, also when there were none, in the language of the site: %s', (locale) => {
    const contact = (b: Partial<typeof BUSINESS>): Contact => ({ phone: b.phone ?? '', shown: b.phoneDisplay ?? b.phone ?? '', email: b.email ?? '', address: postalAddress(b.address, locale) });
    const other = { ...BUSINESS, phoneDisplay: '555 0199', email: 'new@example.com', address: { street: '神宮前1-2-3', locality: '渋谷区', region: '東京都', postalCode: '150-0001', country: 'JP' }, hours: [{ days: ['Fr'], opens: '10:00', closes: '14:00' }] };
    for (const [a, b] of [[BUSINESS, other], [other, BUSINESS], [{ type: 'Store', phone: '+1555', phoneDisplay: '555' }, { type: 'Store', phone: '+1555', phoneDisplay: '555', hours: HOURS }], [BUSINESS, { ...BUSINESS, hours: [] }]] as Partial<typeof BUSINESS>[][]) {
      const doc = server(MENUS.groups!, { business: a }, locale);
      writeHours(doc, formOf({ name: 'Shop', locales: [locale], defaultLocale: locale, business: b } as never).days, locale);
      writeContact(doc, contact(a!), contact(b!));
      const text = (d: Document) => [...d.querySelectorAll('.kzf,.kzh')].map((x) => x.textContent);
      expect(text(doc)).toEqual(text(server(MENUS.groups!, { business: b }, locale)));
    }
  });

  it('the admin joins values as the site does', () => {
    for (const { id } of LANGS) expect([id, rowSign(id)]).toEqual([id, listSign(id)]);
  });

  it('has rules only as the platform writes them', () => {
    const base = baseCss();
    for (const rule of PARTS_CSS) expect(base).toContain(rule);
  });
});
