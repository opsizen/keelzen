// Choose the targets of a ref field (categories, tags, author) and add a new one by name. Values are translation groups. Categories that stand
// below others are shown so. A long list scrolls: those chosen come first, and what is typed for a new one leaves what is like it.
import { useState } from 'react';
import { plain } from '../../../src/core/util';
import { asTree } from '../lib/records';
import { useSession, useSite } from '../lib/session';
import { useT } from '../i18n';
import type { Entry, TypeField } from '../screens/shared';
import { Btn, ErrorBox, Loading, useAction, useLoad } from './kit';

/** `below`: the field puts an entry below another one of its list. The group of that entry, "" for a new one: it and what stands below it are no choice. */
export function RefPicker({ field, label, value, onChange, locale, readOnly, below }: { field: TypeField; label: string; value: string[]; onChange: (v: string[]) => void; locale: string; readOnly?: boolean; below?: string }) {
  const t = useT();
  const s = useSession();
  const site = useSite();
  const run = useAction();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  /** What comes first: chosen when the list opened, or by its name since. Nothing moves under the pointer. */
  const [first, setFirst] = useState(value);
  const targets = useLoad(() => site.call<{ entries: Entry[] }>('entries.list', { type: field.to, limit: 1000 }), [site.slug, field.to]);
  if (targets.error) return <ErrorBox error={targets.error} onRetry={targets.reload} />;
  if (!targets.data) return <Loading />;
  // An entry that does not exist in this language can be chosen, but the page will not show it: its language is named.
  const all = new Map<string, Entry>();
  for (const e of targets.data.entries) if (!all.has(e.group) || e.locale === locale) all.set(e.group, e);
  const options = asTree([...all.values()], below).map(({ entry: e, depth }) => ({ group: e.group, depth, name: e.title, title: e.locale === locale ? e.title : `${e.title} (${e.locale.toUpperCase()})` }));
  const long = options.length > 10, typed = name.trim();
  /** Each one that stands below no other, with all below it. */
  const branches: (typeof options)[] = [];
  for (const x of options) if (x.depth) branches.at(-1)!.push(x); else branches.push([x]);
  const chosen = (branch: typeof options) => branch.some((x) => first.includes(x.group));
  const shown = !long ? options : typed ? options.filter((x) => plain(x.name).includes(plain(typed))) : [...branches.filter(chosen), ...branches.filter((x) => !chosen(x))].flat();
  const take = (group: string) => {
    const now = field.many ? [...new Set([...value, group])] : [group];
    setName('');
    setFirst(now);
    onChange(now);
  };
  const add = async () => {
    if (!typed || busy) return;
    // One of that name is taken: a second one would be an empty page beside it.
    const there = options.find((x) => x.name.toLowerCase() === typed.toLowerCase());
    if (there) return take(there.group);
    setBusy(true);
    const e = await run(() => site.call<Entry>('entries.create', { type: field.to, title: typed, locale }), t('blog.added', { name: typed }));
    setBusy(false);
    if (!e) return;
    targets.set({ entries: [...targets.data!.entries, e] });
    take(e.group);
  };
  return (
    <>
      {field.many ? (
        <div className={long ? 'checks' : undefined}>
          {shown.map(({ group, title, depth }) => <label key={group} className="check" style={long && typed ? undefined : { paddingInlineStart: depth * 24 }}><input type="checkbox" checked={value.includes(group)} onChange={(e) => onChange(e.target.checked ? [...value, group] : value.filter((x) => x !== group))} />{title}</label>)}
        </div>
      ) : (
        <select className="inp" aria-label={label} value={value[0] ?? ''} onChange={(e) => onChange(e.target.value ? [e.target.value] : [])}>
          <option value="">—</option>
          {options.map(({ group, title, depth }) => <option key={group} value={group}>{'\u2003'.repeat(depth) + title}</option>)}
        </select>
      )}
      {!readOnly && below === undefined && s.can('entries.create') && (
        <div className="row">
          <input className="inp sm grow" aria-label={t('blog.newName', { field: label })} placeholder={t('blog.newName', { field: label })} value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void add(); } }} />
          <Btn small icon="plus" busy={busy} disabled={!typed} aria-label={t('common.addTo', { name: label })} onClick={add}>{t('common.add')}</Btn>
        </div>
      )}
    </>
  );
}
