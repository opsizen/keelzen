// The page on which buyers get their downloads again, as something to link to and to pass on: its address and its name in each language of the website.
import { DOWNLOADS, downloadsPath, localePrefix, MY_DOWNLOADS } from '../../../src/core/urls';
import { t as siteText } from '../../../src/i18n';
import type { SiteInfo, SiteState } from './session';

/** As shop.get has it. `taken`: the languages in which something of the website stands at the easy address; `inDraft`: those in which something of the draft does, which goes first after the next publish. */
export interface Downloads { path: string; short: string | null; taken: string[]; inDraft: string[] }
export const easyPath = (locale: string, main: string): string => localePrefix(locale, main) + MY_DOWNLOADS;
/** The easy address in a language, or the long one where the website has something of its own there. */
export const downloadsAt = (locale: string, main: string, taken: readonly string[]): string => (!taken.includes(locale) ? easyPath(locale, main) : locale === main ? DOWNLOADS : downloadsPath(locale));

/** undefined while nothing is sold, and for whoever may not read it: then no link is offered, and nothing else is missing. */
export const readDownloads = async ({ call, info }: Pick<SiteState, 'call' | 'info'>): Promise<Downloads | undefined> =>
  (info?.products ? call<{ downloads?: Downloads }>('shop.get').then((r) => r.downloads, () => undefined) : undefined);

/** The page as something to link to, in the main language first. A link goes live with the draft, so the easy address has to be free now and after the next publish. */
export function downloadLinks(info: SiteInfo | undefined, at: Downloads | undefined): { path: string; title: string; locale: string }[] {
  if (!info || !at) return [];
  const { locales, defaultLocale: main } = info.settings, taken = [...at.taken, ...at.inDraft];
  return [main, ...locales.filter((l) => l !== main)].map((locale) => ({ path: downloadsAt(locale, main, taken), title: siteText(locale, 'downloads_again'), locale }));
}
