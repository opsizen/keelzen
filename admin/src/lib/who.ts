// Who did something. The server names them: a person or a key by their id, an app like ChatGPT with the person it works for.
import { actorName } from '../screens/shared';

/** `by` of revisions.list. Missing for a change from before Keelzen kept it. `ended`: an app or a key that has no access any more. */
export interface MadeBy { id: string | null; kind: 'person' | 'token' | 'app' | 'cli' | 'system'; name: string; ended?: boolean; for?: { id: string; name: string } }
/** `bot`: an assistant did it, through an app or a key that is used over MCP. */
export interface Who { id?: string; name: string; bot?: boolean }

export const sameWho = (a: Who | undefined, b: Who | undefined) => (a?.id && b?.id ? a.id === b.id : a?.name === b?.name);

/** The people and assistants that the journal and the revisions know, to tell who stands behind a name that comes without an id. */
export function directory(entries: { actor: string; via?: string }[], made: { actor: string; by?: MadeBy }[]) {
  const ids = new Map<string, Set<string>>();
  const bots = new Set<string>();
  const note = (name: string, id: string | null | undefined) => { if (id) ids.set(name, (ids.get(name) ?? new Set()).add(id)); };
  for (const e of entries) {
    const id = /\(((?:tok|app|per)_[^)]*)\)\s*$/.exec(e.actor)?.[1];
    note(actorName(e.actor), id);
    if (e.via === 'mcp' || id?.startsWith('app_')) bots.add(id ?? actorName(e.actor));
  }
  for (const r of made) if (r.by) { note(r.by.name, r.by.id); if (r.by.kind === 'app' && r.by.id) bots.add(r.by.id); }
  return (actor: string, by?: MadeBy): Who => {
    const name = by?.name ?? actorName(actor);
    const known = ids.get(name);
    const id = by?.id ?? (known?.size === 1 ? [...known][0] : undefined);
    return { name, ...(id ? { id } : {}), ...(bots.has(id ?? name) || (!id && bots.has(name)) ? { bot: true } : {}) };
  };
}

/** Keelzen itself, which adds redirects at a publish: it is nobody, so it has the sign of the program and stands last. */
export const isProgram = (w?: Who) => w?.name === 'Keelzen' && !w.id;
