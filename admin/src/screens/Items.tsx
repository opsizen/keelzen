// Item types and entries: a generic table and a form generated from the type's field declarations (per content language).
// Articles open in the editor of the Blog screen.
import { useState } from 'react';
import { useSession, useSite } from '../lib/session';
import { useSiteFmt } from '../lib/fmt';
import { updateEntry, useTyped } from '../lib/editing';
import { go, siteHref } from '../lib/router';
import { useT } from '../i18n';
import { FormModal } from '../ui/FormModal';
import { Btn, Card, Empty, ErrorBox, Field, FieldGroup, Loading, PageHead, Tag, fieldErrors, useAction, useConfirm, useLoad, useToast } from '../ui/kit';
import { PictureInput } from '../ui/Pictures';
import { coerceField, dayIn, loc, type Entry, type ItemType, type TypeField } from './shared';

export default function Items({ type }: { type?: string }) {
  const t = useT();
  const site = useSite();
  const types = useLoad(() => site.call<{ types: ItemType[] }>('types.list'), [site.slug]);
  if (types.error) return <ErrorBox error={types.error} onRetry={types.reload} />;
  if (!types.data) return <Loading />;
  const list = types.data.types;
  const cur = list.find((x) => x.id === type) ?? list[0];
  return (
    <>
      <PageHead title={t('nav.items')} sub={t('items.sub')} />
      {list.length === 0 ? <Card><Empty icon="box" title={t('items.empty')} action={site.types?.length === 0 && <a className="btn" href={siteHref(site.slug, 'blog')}>{t('blog.setUp')}</a>}>{t('items.emptyHint')}</Empty></Card> : (
        <>
          <div className="tabs" role="tablist">
            {list.map((x) => <a key={x.id} role="tab" aria-selected={x.id === cur?.id} className={x.id === cur?.id ? 'on' : ''} href={siteHref(site.slug, 'items', x.id)}>{x.name} <span className="sub">{x.entries ?? ''}</span></a>)}
          </div>
          {cur && <Entries key={cur.id + site.locale} type={cur} onChange={types.reload} />}
        </>
      )}
    </>
  );
}

function fieldText(f: TypeField, v: unknown, fmt: ReturnType<typeof useSiteFmt>, locale: string): string {
  if (v === undefined || v === null || v === '') return '—';
  if (f.type === 'money' && typeof v === 'number') return fmt.money(v);
  if (f.type === 'number' && typeof v === 'number') return fmt.number(v);
  if (f.type === 'bool') return v ? '✓' : '—';
  if (f.type === 'select') return loc(f.options?.find((o) => o.slug === v)?.name, locale) || String(v);
  if (f.type === 'richtext') return String(v).replace(/<[^>]+>/g, ' ').slice(0, 80);
  return Array.isArray(v) ? v.join(', ') : String(v);
}

/** Choose the targets of a ref field. The value is the translation group, so an entry of any language can be the target. */
function RefInput({ field, value, onChange }: { field: TypeField; value: string; onChange: (v: string) => void }) {
  const site = useSite();
  const targets = useLoad(() => site.call<{ entries: Entry[] }>('entries.list', { type: field.to, limit: 1000 }), [site.slug, field.to]);
  if (targets.error) return <ErrorBox error={targets.error} onRetry={targets.reload} />;
  if (!targets.data) return <Loading />;
  const names = new Map<string, string>();
  for (const e of targets.data.entries) if (!names.has(e.group) || e.locale === site.locale) names.set(e.group, e.title);
  const chosen = value ? value.split(',') : [];
  return (
    <select className="inp" multiple={!!field.many} value={field.many ? chosen : value} onChange={(e) => onChange([...e.target.selectedOptions].map((x) => x.value).join(','))}>
      {!field.many && <option value="">—</option>}
      {[...names].map(([group, title]) => <option key={group} value={group}>{title}</option>)}
    </select>
  );
}

function Entries({ type, onChange }: { type: ItemType; onChange: () => void }) {
  const t = useT();
  const s = useSession();
  const site = useSite();
  const fmt = useSiteFmt();
  const run = useAction();
  const confirm = useConfirm();
  const entries = useLoad(() => site.call<{ entries: Entry[] }>('entries.list', { type: type.id, locale: site.locale }), [site.slug, type.id, site.locale]);
  const [edit, setEdit] = useState<Entry | 'new' | null>(null);
  const open = (e: Entry | 'new') => {
    if (type.kind !== 'article') setEdit(e);
    else go(e === 'new' ? siteHref(site.slug, 'blog', 'new') + `?type=${type.id}` : siteHref(site.slug, 'blog', 'edit', e.id));
  };
  const cols = type.fields.filter((f) => f.type !== 'richtext' && f.type !== 'image').slice(0, 4);
  const del = async (e: Entry) => {
    if (!(await confirm(t('items.confirmDelete', { title: e.title }), { danger: true, ok: t('common.delete') }))) return;
    if (await run(() => site.call('entries.delete', { id: e.id }), t('items.deleted'))) { entries.reload(); onChange(); }
  };
  return (
    <Card title={<>{type.name} <span className="sub">· {site.locale.toUpperCase()}</span></>} pad={false}
      actions={s.can('entries.create') && <Btn small kind="pri" icon="plus" onClick={() => open('new')}>{t('items.new')}</Btn>}>
      <details className="type-def card-b">
        <summary>{t('items.fields', { n: type.fields.length })}{type.url ? <> · <code>{type.url}</code></> : null}</summary>
        <ul className="simple">{type.fields.map((f) => <li key={f.name}><code>{f.name}</code><span className="grow">{f.label}</span><Tag>{f.type}</Tag>{f.required && <Tag kind="warn">{t('common.required')}</Tag>}</li>)}</ul>
        <p className="hint">{t('items.typeHint')}</p>
      </details>
      {entries.error ? <ErrorBox error={entries.error} onRetry={entries.reload} /> : !entries.data ? <Loading /> : entries.data.entries.length === 0 ? <Empty icon="box" title={t('items.noEntries')}>{t('dash.askAgent')}</Empty> : (
        <div className="tbl-wrap">
          <table className="tbl">
            <thead><tr><th>{t('items.title')}</th>{cols.map((c) => <th key={c.name} className={c.type === 'money' || c.type === 'number' ? 'num' : ''}>{c.label}</th>)}<th>{t('common.status')}</th><th /></tr></thead>
            <tbody>
              {entries.data.entries.map((e) => (
                <tr key={e.id}>
                  <td><button type="button" className="link" onClick={() => open(e)}><b>{e.title}</b></button>{e.path && <div className="sub mono">{e.path}</div>}</td>
                  {cols.map((c) => <td key={c.name} className={c.type === 'money' || c.type === 'number' ? 'num' : ''}>{fieldText(c, e.fields[c.name], fmt, site.locale)}</td>)}
                  <td><Tag kind={e.status === 'published' ? 'ok' : 'mute'}>{t('status.' + e.status)}</Tag></td>
                  <td className="num">{s.can('entries.delete') && <Btn small kind="ghost" icon="trash" aria-label={t('common.delete') + ' ' + e.title} onClick={() => del(e)} />}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {edit && <EntryForm type={type} entry={edit === 'new' ? undefined : edit} onClose={() => setEdit(null)} onDone={() => { setEdit(null); entries.reload(); onChange(); }} />}
    </Card>
  );
}

const entryForm = (type: ItemType, e: Entry | undefined, tz: string) => ({
  title: e?.title ?? '', slug: e?.slug ?? '', status: e?.status ?? 'published', order: String(e?.order ?? 0), date: e?.date ? dayIn(e.date, tz) : '',
  vals: Object.fromEntries(type.fields.map((f) => {
    const v = e?.fields[f.name];
    return [f.name, f.type === 'bool' ? !!v : v === undefined || v === null ? '' : String(v)];
  })) as Record<string, string | boolean>,
});

function EntryForm({ type, entry, onClose, onDone }: { type: ItemType; entry?: Entry; onClose: () => void; onDone: () => void }) {
  const t = useT();
  const s = useSession();
  const site = useSite();
  const run = useAction();
  const fmt = useSiteFmt();
  const toast = useToast();
  const confirm = useConfirm();
  const mayOverwrite = (now: Entry) => confirm(t('items.confirmOverwrite', { when: fmt.date(now.updatedAt) }), { danger: true, ok: t('common.overwrite') });
  const canSave = s.can(entry ? 'entries.update' : 'entries.create');
  const stored = entryForm(type, entry, site.info!.settings.timezone);
  const { form: { title, slug, status, order, date, vals }, set: change, dirty } = useTyped(stored);
  const [errs, setErrs] = useState<Record<string, string>>({});
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const fields = Object.fromEntries(type.fields.map((f) => [f.name, coerceField(f, vals[f.name] ?? '')]));
    // A stored date may hold a time; it stays unless another day is chosen.
    const base = { title, status, order: Number(order) || 0, ...(slug ? { slug } : {}), ...(date !== stored.date ? { date: date || null } : {}) };
    const r = await run(async () => {
      try {
        if (entry) return await updateEntry(site.call, entry.id, entry.updatedAt, { ...base, fields }, mayOverwrite);
        return await site.call('entries.create', { type: type.id, locale: site.locale, ...base, fields: Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== null)) });
      } catch (x) { setErrs(fieldErrors(x)); throw x; }
    }, '');
    if (r) { toast(t('common.saved')); onDone(); }
  };
  const input = (f: TypeField) => {
    const v = vals[f.name];
    const set = (x: string | boolean) => change({ vals: { ...vals, [f.name]: x } });
    switch (f.type) {
      case 'bool': return <input type="checkbox" checked={!!v} onChange={(e) => set(e.target.checked)} />;
      case 'richtext': return <textarea className="inp mono" rows={5} value={String(v)} onChange={(e) => set(e.target.value)} />;
      case 'select': return <select className="inp" value={String(v)} onChange={(e) => set(e.target.value)}><option value="">—</option>{f.options?.map((o) => <option key={o.slug} value={o.slug}>{loc(o.name, site.locale)}</option>)}</select>;
      case 'ref': return <RefInput field={f} value={String(v)} onChange={set} />;
      case 'number': case 'money': return <input className="inp" type="number" step="any" value={String(v)} onChange={(e) => set(e.target.value)} />;
      case 'date': return <input className="inp" type="date" value={String(v).slice(0, 10)} onChange={(e) => set(e.target.value)} />;
      case 'image': return <PictureInput value={String(v)} label={f.label} readOnly={!canSave} onChange={set} />;
      case 'url': return <input className="inp mono" value={String(v)} placeholder="https://… or /page" onChange={(e) => set(e.target.value)} />;
      default: return <input className="inp" value={String(v)} onChange={(e) => set(e.target.value)} />;
    }
  };
  return (
    <FormModal wide dirty={dirty} title={entry ? entry.title : t('items.newOf', { type: type.name })} onClose={onClose} footer={canSave && <Btn kind="pri" type="submit" form="entry-form">{t('common.save')}</Btn>}>
      <form id="entry-form" className="form" onSubmit={submit}>
        <fieldset disabled={!canSave}>
          <div className="grid g2">
            <Field label={t('items.title')} error={errs.title}><input className="inp" required autoFocus value={title} onChange={(e) => change({ title: e.target.value })} /></Field>
            <Field label={t('pages.slug')} error={errs.slug}><input className="inp mono" value={slug} placeholder={t('items.slugAuto')} onChange={(e) => change({ slug: e.target.value })} /></Field>
            <Field label={t('common.status')}><select className="inp" value={status} onChange={(e) => change({ status: e.target.value as Entry['status'] })}><option value="published">{t('status.published')}</option><option value="draft">{t('status.draft')}</option></select></Field>
            <Field label={t('items.order')}><input className="inp" type="number" value={order} onChange={(e) => change({ order: e.target.value })} /></Field>
            <Field label={t('blog.date')} hint={t('items.dateHint')} error={errs.date}><input className="inp" type="date" value={date} onChange={(e) => change({ date: e.target.value })} /></Field>
          </div>
          <div className="grid g2">
            {type.fields.map((f) => (f.type === 'image' ? <FieldGroup key={f.name} label={f.label + (f.required ? ' *' : '')} error={errs[`fields.${f.name}`]}>{input(f)}</FieldGroup> :
              <Field key={f.name} label={<>{f.label}{f.required ? ' *' : ''} <span className="sub">{f.type}</span></>} error={errs[`fields.${f.name}`]} wide={f.type === 'richtext'}>{input(f)}</Field>
            ))}
          </div>
        </fieldset>
      </form>
    </FormModal>
  );
}
