// Texts of signing in and of invitations, beside those of public pages. The Worker that takes the requests of a static site
// (deploy/cloudflare/worker.ts) carries all of locales/ and has to stay small, so what only Keelzen itself shows is here.
import en from './access/en.json' with { type: 'json' };
import vi from './access/vi.json' with { type: 'json' };
import { MESSAGES, translate } from './index.js';

const DICTS = { en: { ...MESSAGES.en, ...en }, vi: { ...MESSAGES.vi, ...vi } };

/** Like `t` of index.ts, and knows its texts too. */
export const t = (locale: string, key: string, vars?: Record<string, string | number>): string => translate(DICTS, locale, key, vars);
