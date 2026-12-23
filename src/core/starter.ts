// Texts that Keelzen itself writes: the page of a new site, a new section in the admin, and the invented businesses of its own
// examples. Creation and validate (code sample_text) both read them here, so the check always knows what creation writes.
// The admin imports this file too: keep it free of imports.

const WELCOME = 'Welcome.';
const NEW_TITLE = 'New section';
const NEW_TEXT = 'Write the content here.';

/** The one section of the home page of a new site. */
export const starterSection = (id: string, siteName: string) =>
  `<section data-kz-section="${id}" class="kz-section kz-hero">\n  <div class="kz-container kz-stack">\n    <h1>${siteName.replace(/[<&>]/g, '')}</h1>\n    <p class="kz-lead">${WELCOME}</p>\n  </div>\n</section>\n`;

/** What the admin inserts for a new section. */
export const newSection = (id: string) =>
  `<section data-kz-section="${id}" class="kz-section">\n  <div class="kz-container kz-stack">\n    <h2>${NEW_TITLE}</h2>\n    <p>${NEW_TEXT}</p>\n  </div>\n</section>\n`;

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

const WHOLE = [WELCOME, NEW_TITLE, NEW_TEXT];
const PARTS = [/\blorem ipsum\b/i, ...[...Object.values(EXAMPLES).map((x) => x.word), EXAMPLE_AUTHOR].map((x) => new RegExp(`\\b${x}\\b`, 'i'))];

/** Sample text in `text`, the text of one element with single spaces. Starter texts count only when they are all there is. */
export const sampleTexts = (text: string): string[] =>
  (WHOLE.includes(text) ? [text] : PARTS.flatMap((re) => re.exec(text)?.[0] ?? []));
