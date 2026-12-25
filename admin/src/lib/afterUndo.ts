// What became of a change that was taken back, told from the revisions, so that a screen can say at once whether it can still be put back. The server
// decides that in the end (targetsOf in src/core/undo.ts). No imports: tests/undo.test.ts holds this against what the server does.

/** What this needs of a revision. */
interface Row { id: number; entity: string; entityId: string; change: string; step?: string; before?: string | null; after?: string | null }
type Body = string | null | undefined;

const json = (body: Body): Record<string, any> | undefined => (body?.startsWith('{') ? JSON.parse(body) : undefined);
/** The record without the times of saving, to compare its content; `other`: values in place of its own. */
export const content = (body: Body, other?: object): string | null => { const v = json(body); return v ? JSON.stringify({ ...v, ...other, updatedAt: undefined, createdAt: undefined }) : body ?? null; };
/** The sections of a page or an entry. */
export const listed = (body: Body): string[] => json(body)?.sections ?? [];
const listing = (r: Row) => r.entity === 'page' || r.entity === 'entry';
const isOf = (a: Row, b: Row) => a.entity === b.entity && a.entityId === b.entityId;
const inStep = (a: Row, b: Row) => !!a.step && a.step === b.step;

/** How it stands with the record of one of the revisions `undos`. `all`: newest first. */
function standsOf(undo: Row, undos: Row[], all: Row[]): 'undone' | 'back' | 'later' {
  const { before, after, entityId: id } = undo, nowOf = (r: Row) => all.find((x) => isOf(x, r))!.after ?? null, now = nowOf(undo);
  if (listing(undo) && now !== null && before != null) {
    // A page that is there keeps the sections that were made or deleted since, but for those that the undo itself put there or took off. The order of
    // the others counts when the undo changed it.
    const itsOwn = (s: string, made: Row[]) => after != null && listed(before).includes(s) !== listed(after).includes(s) && made.every((x) => x.id > undo.id && !undos.some((y) => inStep(x, y)));
    const since = (s: string) => { const made = all.filter((x) => x.entity === 'section' && x.entityId === s && x.change !== 'update' && (x.id > undo.id || inStep(x, undo))); return made.length > 0 && !itsOwn(s, made); };
    const along = (s: string) => undos.some((x) => x.entity === 'section' && x.entityId === s);
    const own = (body: Body, also = false) => listed(body).filter((s) => !since(s) || (also && along(s))), moved = own(before).join() !== own(after).join();
    const text = (body: Body, also?: boolean) => (body == null ? null : content(body, { sections: moved ? own(body, also) : undefined }));
    return text(now, true) === text(before, true) ? 'back' : text(now) === text(after) ? 'undone' : 'later';
  }
  if (content(now) !== content(before)) return content(now) === content(after) ? 'undone' : 'later';
  // A section that a page brought back for itself is still missing where the undo took it off, unless it was there again since.
  const has = (r: Row) => listed(r.after).includes(id), had = (r: Row) => listed(r.before).includes(id);
  const misses = (r: Row) => inStep(r, undo) && listing(r) && had(r) && !has(r) && nowOf(r) !== null && !all.some((x) => x.id > undo.id && isOf(x, r) && has(x) && !had(x));
  return undo.entity === 'section' && after == null && all.some(misses) ? 'undone' : 'back';
}
/**
 * How it stands with a change that the revisions `by` took back: still "undone", all of it "back", or changed again "later", so that putting it back
 * would lose something and the server refuses. `all`: every revision since, newest first; those that are not among them say nothing.
 */
export function afterUndo(by: number[], all: Row[]): 'undone' | 'back' | 'later' {
  const undos = all.filter((r) => by.includes(r.id)), stands = undos.map((r) => standsOf(r, undos, all));
  return stands.includes('later') ? 'later' : stands.length && stands.every((x) => x === 'back') ? 'back' : 'undone';
}
