// Search engines and networks look for a <meta> tag with a code on the home page to know whose website it is (settings.seo.verification). Each of them shows its
// tag to the owner, who can paste it as it is.

/** The name of the tag that each of them looks for. */
export const VERIFIERS = {
  google: 'google-site-verification', bing: 'msvalidate.01', pinterest: 'p:domain_verify', yandex: 'yandex-verification', facebook: 'facebook-domain-verification',
} as const;
export type Verifier = keyof typeof VERIFIERS;
const NAMES = Object.entries(VERIFIERS) as [Verifier, string][];

/** What somebody pasted: the code alone, a whole tag, or "name=code". `of`: whose it is, when it says so; without `code` there is none in it, or it is a tag for something else. */
export function pastedCode(text: string): { code?: string; of?: Verifier } {
  const code = (/\bcontent\s*=\s*["'“”„«»]?([^"'“”„«»\s>]*)/i.exec(text)?.[1] ?? text.trim().replace(/^[a-z.:_\d-]+=(?=[^=])/i, ''));
  const of = NAMES.find(([, name]) => text.toLowerCase().includes(name))?.[0];
  return { ...(/^[\w=-]{1,200}$/.test(code) && (of || !/\bname\s*=/i.test(text)) ? { code } : {}), ...(of ? { of } : {}) };
}

/** The tags for the home page. */
export const verificationTags = (codes: Partial<Record<Verifier, string>> = {}): string[] => NAMES.flatMap(([who, name]) => (codes[who] ? [`<meta name="${name}" content="${codes[who]}">`] : []));
