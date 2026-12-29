// Texts of signing in, of invitations and of what a buyer gets, beside those of public pages. The Worker that takes the requests of a static site
// (deploy/cloudflare/worker.ts) carries all of locales/ and has to stay small, so what only Keelzen itself shows is here.
import { translate } from './index.js';
import { ACCESS_TEXTS, SITE_TEXTS } from './languages.js';

/** Like `t` of index.ts, and knows its texts too. */
export const t = (locale: string, key: string, vars?: Record<string, string | number>): string => translate(key in ACCESS_TEXTS.en ? ACCESS_TEXTS : SITE_TEXTS, locale, key, vars);
