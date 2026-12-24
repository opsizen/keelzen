// Choose the targets of a ref field (categories, author) and add a new one by name. Values are translation groups.
import { useState } from 'react';
import { useSession, useSite } from '../lib/session';
import { useT } from '../i18n';
import type { Entry, TypeField } from '../screens/shared';
import { Btn, ErrorBox, Loading, useAction, useLoad } from './kit';

export function RefPicker({ field, label, value, onChange, locale, readOnly }: { field: TypeField; label: string; value: string[]; onChange: (v: string[]) => void; locale: string; readOnly?: boolean }) {
  const t = useT();
  const s = useSession();
  const site = useSite();
  const run = useAction();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const targets = useLoad(() => site.call<{ entries: Entry[] }>('entries.list', { type: field.to, limit: 1000 }), [site.slug, field.to]);
  if (targets.error) return <ErrorBox error={targets.error} onRetry={targets.reload} />;
  if (!targets.data) return <Loading />;
  // An entry that does not exist in this language can be chosen, but the page will not show it: its language is named.
  const options = new Map<string, string>();
  for (const e of targets.data.entries) if (!options.has(e.group) || e.locale === locale) options.set(e.group, e.locale === locale ? e.title : `${e.title} (${e.locale.toUpperCase()})`);
  const add = async () => {
    const title = name.trim();
    if (!title || busy) return;
    setBusy(true);
    const e = await run(() => site.call<Entry>('entries.create', { type: field.to, title, locale }), t('blog.added', { name: title }));
    setBusy(false);
    if (!e) return;
    setName('');
    targets.set({ entries: [...targets.data!.entries, e] });
    onChange(field.many ? [...value, e.group] : [e.group]);
  };
  return (
    <>
      {field.many ? (
        <div className="checks">
          {[...options].map(([group, title]) => <label key={group} className="check"><input type="checkbox" checked={value.includes(group)} onChange={(e) => onChange(e.target.checked ? [...value, group] : value.filter((x) => x !== group))} />{title}</label>)}
        </div>
      ) : (
        <select className="inp" aria-label={label} value={value[0] ?? ''} onChange={(e) => onChange(e.target.value ? [e.target.value] : [])}>
          <option value="">—</option>
          {[...options].map(([group, title]) => <option key={group} value={group}>{title}</option>)}
        </select>
      )}
      {!readOnly && s.can('entries.create') && (
        <div className="row">
          <input className="inp sm grow" aria-label={t('blog.newName', { field: label })} placeholder={t('blog.newName', { field: label })} value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void add(); } }} />
          <Btn small icon="plus" busy={busy} disabled={!name.trim()} aria-label={t('common.addTo', { name: label })} onClick={add}>{t('common.add')}</Btn>
        </div>
      )}
    </>
  );
}
