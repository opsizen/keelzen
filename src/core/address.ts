// The address of a business on one line, the way people write it in its country. What is stored stays in fields, which schema.org names one by one.

export interface PostalAddress { street?: string; locality?: string; region?: string; postalCode?: string; country?: string }
const PARTS = { S: 'street', C: 'locality', R: 'region', Z: 'postalCode' } as const;
type Letter = keyof typeof PARTS;
export type AddressPart = (typeof PARTS)[Letter];

// S the street with its number, C the city, R the region, Z the postal code, and what stands between them.
/** For every country that has no line of its own below. */
const USUAL = 'S, C, R Z';
/** Where a form has no region, nobody writes it there: it is shown only when it is all there is besides the street. */
const BY_COUNTRY: Record<string, string> = {};
for (const [form, countries] of Object.entries({
  'S, Z C': 'AD AL AT BA BE BG CH CY CZ DE DK DZ EE FI FO FR GL GR HR IS LI LT LU MA MC ME MK NL NO PL PT RO RS SE SI SK SM TN XK',
  'S, Z C (R)': 'ES IT',
  'S, Z C, R': 'AR MX MY',
  'S, Z C/R': 'TR',
  'Z C, S': 'HU',
  'S, C - R, Z': 'BR',
  'S, C R Z': 'AU',
  'S, C Z': 'NZ SG',
  'S, C, R – Z': 'IN',
})) for (const country of countries.split(' ')) BY_COUNTRY[country] = form;
/** From the largest part to the smallest, as long as the address is in the script of the country. In Latin letters it goes the usual way. */
const LARGE_FIRST: Record<string, string> = { JP: 'Z RCS', CN: 'RCS Z', HK: 'RCS Z', MO: 'RCS Z', TW: 'ZRCS', KR: 'R C S (Z)' };

/** The code of a country that is stored as a code or by its name, in English or in `locale`; '' for one that has no form of its own. */
function countryCode(country: string, locale: string): string {
  if (/^[a-z]{2}$/i.test(country)) return country.toUpperCase();
  if (!country) return '';
  try {
    const names = [...new Set([locale, 'en'])].map((L) => new Intl.DisplayNames([L], { type: 'region' }));
    return [...Object.keys(LARGE_FIRST), ...Object.keys(BY_COUNTRY)].find((code) => names.some((n) => n.of(code)?.toLowerCase() === country.toLowerCase())) ?? '';
  } catch {
    return ''; // a language that the runtime does not know
  }
}

/** The parts in the order in which people of the country write them, for the fields of a form. The country itself is none of them. */
export function addressOrder(country = '', locale = 'en'): AddressPart[] {
  const code = countryCode(country.trim(), locale), form = LARGE_FIRST[code] ?? BY_COUNTRY[code] ?? USUAL;
  const order = [...form].filter((c): c is Letter => Object.hasOwn(PARTS, c)).map((c) => PARTS[c]);
  return [...order, ...Object.values(PARTS).filter((p) => !order.includes(p))];
}

/** The address on one line, without the country. `locale`: the language in which somebody may have named the country. */
export function postalAddress(address: PostalAddress | undefined, locale = 'en'): string {
  const [S, C, R, Z, country] = [address?.street, address?.locality, address?.region, address?.postalCode, address?.country].map((x) => x?.trim() ?? '') as [string, string, string, string, string];
  const code = countryCode(country, locale), all = S + C + R;
  // Without a country the script says which one it is, and between Chinese characters the postal code.
  const own = /\p{Script=Hangul}/u.test(all) ? 'KR' : /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(all) ? (/^〒|^\d{3}-\d{4}$/.test(Z) ? 'JP' : 'CN') : '';
  const form = (own && LARGE_FIRST[code || own]) || BY_COUNTRY[code] || USUAL;
  const value: Record<Letter, string> = { S, C, R, Z };
  if (form === LARGE_FIRST.JP && Z) value.Z = `〒${Z.replace(/^〒\s*/, '')}`;
  // 上海市 is a region and a city, and so are Madrid and Milano: once is enough.
  if (form !== USUAL && C.startsWith(R)) value.R = '';
  if (!form.includes('R') && !C) value.C = R;
  let line = '', between = '';
  for (const [, before, letter] of form.matchAll(/([^SCRZ]*)([SCRZ])/g) as Iterable<[string, string, Letter]>) {
    // A space does not take the place of the comma that a missing part left.
    if (before.trim() || !between.trim()) between = before || between;
    const text = value[letter];
    if (!text) continue;
    line += line ? between + text + (between.endsWith('(') ? ')' : '') : text;
    between = '';
  }
  return line;
}
