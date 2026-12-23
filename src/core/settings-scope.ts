// Which settings a key with the scope "content" may change: what a shop owner changes most, the facts of the business and the line at the
// top of every page. Every other setting needs "design". site.update asks here, and undo, so that who may save something may take it back.
import type { Settings } from './schema.js';
import { stableJson } from './util.js';

const FACTS = ['type', 'phone', 'phoneDisplay', 'email', 'address', 'geo', 'directionsUrl', 'mapEmbed', 'hours', 'hoursUnlisted'];
/** The same in words, for descriptions and errors. */
export const CONTENT_SETTINGS = `announcement and, in business, ${FACTS.join(', ')}`;

/** The first setting with a change that needs more than the scope "content", as a path; undefined: there is none. */
export function beyondContent(before: Settings, after: Settings): string | undefined {
  const rest = ({ announcement: _, business, ...others }: Settings): Map<string, unknown> =>
    new Map([...Object.entries(others), ...Object.entries(business).filter(([k]) => !FACTS.includes(k)).map(([k, v]) => [`business.${k}`, v] as const)]);
  const a = rest(before), b = rest(after);
  return [...a.keys(), ...b.keys()].find((k) => stableJson(a.get(k)) !== stableJson(b.get(k)));
}
