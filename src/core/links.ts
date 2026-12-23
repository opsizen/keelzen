// Links in the settings: which kinds of address each of them can have. The schema only says that they are text, because settings that
// were stored before have to stay readable.
import { fail } from './errors.js';
import { bareUrl, dangerousUrl } from './html/safe.js';
import type { Settings } from './schema.js';

/** The scheme of an address as a browser reads it: "https", "javascript"; undefined for a path. */
const schemeOf = (value: string) => /^([a-z][a-z0-9+.-]*):/.exec(bareUrl(value))?.[1];
const isWeb = (value: string) => ['http', 'https'].includes(schemeOf(value) ?? '');
/** A path of the site, an address on the web, or what else may stand in <img src>. */
const isPicture = (value: string) => schemeOf(value) === undefined || isWeb(value) || (schemeOf(value) === 'data' && !dangerousUrl(value, { allowDataImage: true }));

const LINKS: { field: string; of: (s: Settings) => (string | undefined)[]; ok: (value: string) => boolean; fix: string }[] = [
  { field: 'business.sameAs', of: (s) => s.business.sameAs ?? [], ok: isWeb, fix: 'Send the full address of the profile, starting with https://.' },
  { field: 'logo.src', of: (s) => [s.logo.src], ok: isPicture, fix: 'Upload the picture with media.upload and send its /media/… path.' },
  { field: 'seo.image', of: (s) => [s.seo.image], ok: (x) => schemeOf(x) === undefined || isWeb(x), fix: 'Upload the picture with media.upload and send its /media/… path, or send an https address.' },
];

/** Refuse links that a visitor could not or must not follow, like javascript:. What was in the settings before the change can stay. */
export function checkSettingsLinks(before: Settings | undefined, after: Settings): void {
  for (const { field, of, ok, fix } of LINKS) {
    const had = before ? of(before) : [];
    const bad = of(after).find((x) => x && !had.includes(x) && !ok(x));
    if (bad) fail('invalid_link', `${field} cannot have the address "${bad.slice(0, 100)}".`, fix, `patch.${field}`);
  }
}
