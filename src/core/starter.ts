// Texts that Keelzen itself writes: the page of a new site, a new section in the admin, and the invented businesses of its own
// examples. Creation and validate (code sample_text) both read them here, so the check always knows what creation writes.
// The admin imports this file too: keep it free of imports, but for the texts of the website, which the admin has as well.
import { t, uiLocales } from '../i18n/index.js';

/** The one section of the home page of a new site, in the language of the page. */
export const starterSection = (id: string, siteName: string, locale: string) =>
  `<section data-kz-section="${id}" class="kz-section kz-hero">\n  <div class="kz-container kz-stack">\n    <h1>${siteName.replace(/[<&>]/g, '')}</h1>\n    <p class="kz-lead">${t(locale, 'starter.welcome')}</p>\n  </div>\n</section>\n`;

/** What the admin inserts for a new section on a page in `locale`. */
export const newSection = (locale: string) =>
  `<section class="kz-section">\n  <div class="kz-container kz-stack">\n    <h2>${t(locale, 'starter.title')}</h2>\n    <p>${t(locale, 'starter.text')}</p>\n  </div>\n</section>\n`;

/**
 * Invented businesses for examples in commands, the guide and the setup page. `word` is the made-up part of the name, which no
 * real text holds by chance. Addresses in examples are on example.com or .test, phone numbers are 555-0100 to 555-0199.
 */
export const EXAMPLES = {
  bakery: { word: 'Wrenfield', name: 'Wrenfield Bakery', slug: 'wrenfield-bakery' },
  repair: { word: 'Tockwell', name: 'Tockwell Repair', slug: 'tockwell-repair' },
  dental: { word: 'Ambleford', name: 'Ambleford Dental', slug: 'ambleford-dental' },
} as const;
/** The author in the examples of the blog. */
export const EXAMPLE_AUTHOR = 'Robin Example';

/** The starter texts of all languages. Made when validate asks for them: the admin never does. */
let whole: Set<string> | undefined;
const isWhole = (text: string) => (whole ??= new Set(uiLocales().flatMap((locale) => ['starter.welcome', 'starter.title', 'starter.text'].map((key) => t(locale, key))))).has(text);
const PARTS = [/\blorem ipsum\b/i, ...[...Object.values(EXAMPLES).map((x) => x.word), EXAMPLE_AUTHOR].map((x) => new RegExp(`\\b${x}\\b`, 'i'))];

/** Sample text in `text`, the text of one element with single spaces. Starter texts count only when they are all there is. */
export const sampleTexts = (text: string): string[] =>
  (isWhole(text) ? [text] : PARTS.flatMap((re) => re.exec(text)?.[0] ?? []));
