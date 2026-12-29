// What a buyer reads about the seller, on every page of a purchase (http/shop-page.ts) and in the emails about it (shop-mail.ts): whom to ask, the pages with privacy and terms, and the name
// of the website behind a subject. Always from the published website, which is the one that the buyer knows.
import { telHref } from '../render/expand.js';
import { businessEmail } from './form-data.js';
import type { Settings } from './schema.js';
import type { SiteData } from './site.js';
import type { UrlTable } from './urls.js';

/** The two pages of the site that its owner chooses for buyers (settings.legal), in the order in which they stand there. */
export const LEGAL = ['privacy', 'terms'] as const;
export type Legal = (typeof LEGAL)[number];

/** Whom a buyer asks. `text`: as it is read. */
export interface Contact { kind: 'email' | 'phone'; text: string; href: string }
export function contactOf(s: Settings): Contact | undefined {
  const email = businessEmail(s).trim(), { phone = '', phoneDisplay } = s.business;
  // The address is free text: a "?" or "&" in it would begin the fields of the message.
  if (email) return { kind: 'email', text: email, href: `mailto:${encodeURIComponent(email).replaceAll('%40', '@')}` };
  return /\d/.test(phone) ? { kind: 'phone', text: phoneDisplay?.trim() || phone.trim(), href: telHref(phone) } : undefined;
}

/** Such a page as visitors can open it: its translation in the language, else the one in the main language. Undefined when nobody chose one, or it is not published. */
export function legalPage(d: SiteData, table: UrlTable, which: Legal, locale: string): { title: string; path: string } | undefined {
  const group = d.settings.legal?.[which], one = group === undefined ? undefined : d.pages.find((p) => p.group === group && table.pathOf('page', p.id) !== undefined);
  const all = one ? table.alternates(table.route(table.pathOf('page', one.id)!)!) : [], route = [locale, d.settings.defaultLocale].map((L) => all.find((r) => r.locale === L)).find(Boolean);
  return route && { title: d.pages.find((p) => p.id === route.id)!.navTitle || route.title, path: route.path };
}

/** A letter, a digit or a mark of a script that puts spaces between words, which Chinese and Japanese do not. */
const IN_WORD = '(?:(?![\\p{scx=Han}\\p{scx=Hira}\\p{scx=Kana}])[\\p{L}\\p{N}\\p{M}])';
const plain = (s: string) => s.normalize('NFC').toUpperCase().normalize('NFC').replace(/\s+/g, ' ').trim();
/** Whether a text has a name in it, as whole words, whatever its capitals. In Chinese and Japanese it is enough that the name stands there. */
function names(text: string, name: string): boolean {
  const is = plain(name), ends = (at: string) => new RegExp(at, 'u').test(is);
  return new RegExp(`${ends(`^${IN_WORD}`) ? `(?<!${IN_WORD})` : ''}${is.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&')}${ends(`${IN_WORD}$`) ? `(?!${IN_WORD})` : ''}`, 'u').test(plain(text));
}
/** The subject of an email to a buyer, or the title of a page: with the name of the website behind it, unless it names the website already. */
export const withSiteName = (text: string, site: string): string => (names(text, site) ? text : `${text} | ${site}`);
