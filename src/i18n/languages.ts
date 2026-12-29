// The languages that Keelzen speaks, and which of them a language tag means. To add one, put its two files beside the English ones,
// then add a line with their imports here and its name to both lists. tests/languages.test.ts checks the rest.
import en from './locales/en.json' with { type: 'json' }; import enAccess from './access/en.json' with { type: 'json' };
import vi from './locales/vi.json' with { type: 'json' }; import viAccess from './access/vi.json' with { type: 'json' };
import es from './locales/es.json' with { type: 'json' }; import esAccess from './access/es.json' with { type: 'json' };
import fr from './locales/fr.json' with { type: 'json' }; import frAccess from './access/fr.json' with { type: 'json' };
import de from './locales/de.json' with { type: 'json' }; import deAccess from './access/de.json' with { type: 'json' };
import nb from './locales/nb.json' with { type: 'json' }; import nbAccess from './access/nb.json' with { type: 'json' };
import ja from './locales/ja.json' with { type: 'json' }; import jaAccess from './access/ja.json' with { type: 'json' };
import zh from './locales/zh.json' with { type: 'json' }; import zhAccess from './access/zh.json' with { type: 'json' };
import hi from './locales/hi.json' with { type: 'json' }; import hiAccess from './access/hi.json' with { type: 'json' };

/** English has every text; each other language has the same ones. */
interface Texts<Key extends string> { en: Record<Key, string>; [id: string]: Record<Key, string> }
export type MessageKey = keyof typeof en;

/** The texts of public pages, forms and email. */
export const SITE_TEXTS: Texts<MessageKey> = { en, vi, es, fr, de, nb, ja, zh, hi };
/**
 * The texts of signing in, invitations, the setup and what a buyer gets. Two lists, because the Worker that takes the requests of a static site
 * (deploy/cloudflare/worker.ts) needs only the first and the bundler leaves out what nobody reads.
 */
export const ACCESS_TEXTS: Texts<keyof typeof enAccess> = {
  en: enAccess, vi: viAccess, es: esAccess, fr: frAccess, de: deAccess, nb: nbAccess, ja: jaAccess, zh: zhAccess, hi: hiAccess,
};

export const uiLocales = () => Object.keys(SITE_TEXTS);

/** Who reads one of these reads another language of the list better than English. "no" is Norwegian without saying which of its two forms. */
const NEAR: Record<string, string> = { no: 'nb', nn: 'nb' };
/** Chinese in traditional characters: by its name, else by the place where they are written. */
export const isTraditional = (tag: string) => /^zh-(?!hans\b)(?:[a-z0-9-]*-)?(?:hant|tw|hk|mo)\b/i.test(tag);
/** Written from right to left: Arabic, Hebrew, Persian, Urdu and the smaller ones in their letters. */
export const isRightToLeft = (tag: string) => /^(?:ar|he|iw|fa|ur|ps|sd|ug|ckb|dv|yi|syr)\b/i.test(tag);

/**
 * The language of the list for a tag of a site or a browser: "de-CH" → de, "nn" → nb, "zh-Hans-SG" → zh. Undefined: Keelzen does not
 * speak it, and its texts are English. That is so for traditional Chinese too, which is more than other characters for the same words;
 * whoever adds it names its files zh-Hant.
 */
export function uiLocale(tag: string): string | undefined {
  if (Object.hasOwn(SITE_TEXTS, tag)) return tag;
  const low = tag.trim().toLowerCase(), lang = low.split('-')[0]!;
  const names = isTraditional(low) ? ['zh-hant'] : [low, lang, NEAR[lang]];
  for (const name of names) for (const id of uiLocales()) if (id.toLowerCase() === name) return id;
  return undefined;
}

/** The tag for `lang`. "zh" alone does not say which characters, and the browser picks their shapes by it. */
export const langTag = (id: string) => (id === 'zh' ? 'zh-Hans' : id);

/**
 * The tag that a text goes by when all of it is Keelzen's own, for its dates and for `lang`: the one asked for while Keelzen speaks that
 * language ("en-GB" keeps its dates), else that of the language the words come in.
 */
export function textLocale(tag: string): string {
  const id = uiLocale(tag) ?? 'en';
  return tag.includes('-') && tag.toLowerCase().split('-')[0] === id.toLowerCase().split('-')[0] ? tag : langTag(id);
}

/** The fonts that the systems bring for a script, those of Apple, Windows, then Android and Linux. In single quotes, so they fit into a style attribute. */
const SYSTEM_FONTS: Record<string, string> = {
  ja: "'Hiragino Sans','Hiragino Kaku Gothic ProN','Yu Gothic UI',Meiryo,'Noto Sans JP','Noto Sans CJK JP'",
  zh: "'PingFang SC','Microsoft YaHei UI','Microsoft YaHei','Noto Sans SC','Noto Sans CJK SC'",
  hi: "'Kohinoor Devanagari','Nirmala UI','Noto Sans Devanagari'",
};
/**
 * Font family for a text in `locale` that brings no font of its own. The fonts for its script stand before `others`: the usual ones are
 * those of the language of the device, and on a Chinese one they show Japanese in Chinese shapes.
 */
export const systemFonts = (locale: string, others = 'system-ui,sans-serif') => [SYSTEM_FONTS[uiLocale(locale) ?? ''], others].filter(Boolean).join(',');
