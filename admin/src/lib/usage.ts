// What uses what, as the server knows it: who names a record, and would stay without it when it goes.
import { ApiError } from './api';
import { placeOf, type Around } from './issues';
import type { T } from './refused';
import type { SiteState } from './session';

export interface Named { entity: string; id: string; title?: string }
/**
 * Who names what goes away: an entry with its `type`, a page with the `section` that shows it. `as`, of a page and a section on it: "hidden" when it
 * stays there and visitors no longer see it, "back" when it was deleted and is there again.
 */
export interface UsedBy extends Named { type?: string; section?: string; gone: Named; as?: 'hidden' | 'back' }
export const keyOf = (x: Named) => `${x.entity}:${x.id}`;
/** Without those that are among `known`. */
export const unknown = (uses: UsedBy[], known: UsedBy[]): UsedBy[] => uses.filter((x) => !known.some((y) => keyOf(x) === keyOf(y) && keyOf(x.gone) === keyOf(y.gone) && x.as === y.as));
/** Without the page where the person sees it: that a section is hidden there needs no words. */
export const elsewhere = (uses: UsedBy[], here: string | undefined): UsedBy[] => uses.filter((x) => !(x.as && keyOf(x) === here));

/** For a batch with `ifUnchanged`: whom the server named when it did nothing, because something is used elsewhere. */
export const usedIn = (e: unknown): UsedBy[] => { if (e instanceof ApiError && e.code === 'used_elsewhere') return (e.data as { uses: UsedBy[] }).uses; throw e; };
/** Who names these records by now, each like "media:photos/door.jpg". */
export const usersOf = (call: SiteState['call'], records: string[]): Promise<UsedBy[]> =>
  call('batch', { ifUnchanged: { revision: 0, records: [], goes: records }, ops: [{ cmd: 'revisions.list', input: { limit: 1 } }] }).then(() => [], usedIn);

/** The address of the screen that changes it. */
export function screenOf({ entity, id, title, type, section }: Omit<UsedBy, 'gone'>, around: Around, t: T): string | undefined {
  const [name = '', locale] = id.split(':');
  const at = entity === 'page' || entity === 'entry' ? { kind: entity, id, title, type, section } as const : entity === 'menu' ? { kind: entity, id: name, locale } as const : undefined;
  return placeOf({ where: `${entity}:${id}`, data: { at } }, around, t)?.to;
}
