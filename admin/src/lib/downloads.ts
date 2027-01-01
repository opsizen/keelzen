// The page on which buyers get their downloads again, as something to link to and to pass on: its address and its name in each language of the website.
import { DOWNLOADS, downloadsPath, localePrefix, MY_DOWNLOADS } from '../../../src/core/urls';
import { t as siteText } from '../../../src/i18n';
import type { SiteInfo, SiteState } from './session';

/** As shop.get has it. `taken`: the languages in which something of the website stands at the easy address; `inDraft`: those in which something of the draft does, which goes first after the next publish. */
export interface Downloads { path: string; short: string | null; taken: string[]; inDraft: string[] }
export const easyPath = (locale: string, main: string): string => localePrefix(locale, main) + MY_DOWNLOADS;
/** The address in a language that is there in any case. */
const longPath = (locale: string, main: string): string => (locale === main ? DOWNLOADS : downloadsPath(locale));
/** The easy address in a language, to pass on to buyers, or the long one where the website has something of its own there. */
export const downloadsAt = (locale: string, main: string, taken: readonly string[]): string => (taken.includes(locale) ? longPath : easyPath)(locale, main);

/** undefined while nothing is sold, and for whoever may not read it: then no link is offered, and nothing else is missing. */
export const readDownloads = async ({ call, info }: Pick<SiteState, 'call' | 'info'>): Promise<Downloads | undefined> =>
  (info?.products ? call<{ downloads?: Downloads }>('shop.get').then((r) => r.downloads, () => undefined) : undefined);

/**
 * The page as something to link to, in the main language first. `path`, which a link stores, is the long address: the easy one can get a page or a redirect at any time, also in another tab after this
 * was read, and the link would lead there. `easy`: that one, while nothing of the website stands there, now or after the next publish; a link that somebody wrote with it leads to the page too.
 */
export function downloadLinks(info: SiteInfo | undefined, at: Downloads | undefined): { path: string; easy?: string; title: string; locale: string }[] {
  if (!info || !at) return [];
  const { locales, defaultLocale: main } = info.settings, taken = [...at.taken, ...at.inDraft];
  return [main, ...locales.filter((l) => l !== main)].map((locale) => ({ path: longPath(locale, main), ...(taken.includes(locale) ? {} : { easy: easyPath(locale, main) }), title: siteText(locale, 'downloads_again'), locale }));
}
