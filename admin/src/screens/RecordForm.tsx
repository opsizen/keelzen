// All of one entry of a list, in a dialog: also what does not fit into the sheet, like a picture or a long text, and its place among the others.
import { useState } from 'react';
import type { OpResult } from '../lib/api';
import { articleForm, articleInput, sameForm, type ArticleForm } from '../lib/article';
import { updateEntry } from '../lib/editing';
import { useSiteFmt } from '../lib/fmt';
import { addressOfEntry, place, slugOfNewEntry, sortOf } from '../lib/records';
import { useSession, useSite } from '../lib/session';
import { useT } from '../i18n';
import { DateInput } from '../ui/DateInput';
import { FieldInput } from '../ui/FieldInput';
import { FormModal, useCreate } from '../ui/FormModal';
import { Btn, Field, Switch, useAction, useConfirm, useToast } from '../ui/kit';
import type { Entry, ItemType } from './shared';

const WIDE = new Set(['richtext', 'image', 'ref']);

/** `all`: the entries of the list in their order. `typed`: what the sheet has for this entry and did not save. */
export default function RecordForm({ type, entry, all, typed, onClose, onDone, onDelete }: { type: ItemType; entry?: Entry; all: Entry[]; typed?: Entry; onClose: () => void; onDone: () => void; onDelete?: () => void }) {
  const t = useT();
  const s = useSession();
  const site = useSite();
  const fmt = useSiteFmt();
  const run = useAction();
  const toast = useToast();
  const confirm = useConfirm();
  const { errs, busy, create } = useCreate(['title', 'slug', 'date', ...type.fields.map((f) => `fields.${f.name}`)]);
  const tz = site.info!.settings.timezone;
  const [base] = useState<ArticleForm>(() => (entry ? articleForm(type, entry, tz) : { ...articleForm(type, null, tz), status: 'published', date: '' }));
  const [form, setForm] = useState<ArticleForm>(() => (typed ? articleForm(type, typed, tz) : base));
  const others = all.filter((e) => e.id !== entry?.id);
  const [start] = useState(() => (entry ? all.findIndex((e) => e.id === entry.id) : others.length));
  const [at, setAt] = useState(start);
  const can = s.can(entry ? 'entries.update' : 'entries.create');
  const dirty = !sameForm(form, base) || at !== start;
  const set = (patch: Partial<ArticleForm>) => setForm((f) => ({ ...f, ...patch }));
  const input = (f: ItemType['fields'][number]) => <FieldInput key={f.name} field={f} locale={site.locale} readOnly={!can} value={form.fields[f.name]} error={errs[`fields.${f.name}`]} onChange={(v) => setForm((x) => ({ ...x, fields: { ...x.fields, [f.name]: v } }))} />;
  const mayOverwrite = (now: Entry) => confirm(t('items.confirmOverwrite', { when: fmt.date(now.updatedAt) }), { danger: true, ok: t('common.overwrite') });
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!dirty && entry) return onClose();
    const list = others.map(({ id, order }) => ({ id, order }));
    list.splice(at, 0, { id: '', order: entry?.order ?? 0 });
    const { '': order, ...rest } = at !== start || (!entry && sortOf(type) === 'order') ? place(list, at) : ({} as Record<string, number>);
    const what = { ...articleInput(type, form, entry ? base : null), ...(order === undefined ? {} : { order }) };
    const saved = await create(() => (entry ? updateEntry(site.call, entry.id, entry.updatedAt, what, mayOverwrite) : site.call<Entry>('entries.create', { type: type.id, locale: site.locale, ...what })), '');
    if (!saved) return;
    const ops = Object.entries(rest).map(([id, order]) => ({ cmd: 'entries.update', input: { id, order } }));
    for (let i = 0; i < ops.length; i += 200) await run(() => site.call<{ results: OpResult[] }>('batch', { ops: ops.slice(i, i + 200) }), '');
    toast(t('list.saved'));
    onDone();
  };
  const [short, wide] = [type.fields.filter((f) => !WIDE.has(f.type)), type.fields.filter((f) => WIDE.has(f.type))];
  return (
    <FormModal wide dirty={dirty} title={entry ? entry.title : t('list.new')} onClose={onClose} errs={errs}
      start={onDelete && <Btn kind="bad" icon="trash" onClick={onDelete}>{t('common.delete')}</Btn>}
      footer={can && <Btn kind="pri" type="submit" form="entry-form" busy={busy}>{t('common.save')}</Btn>}>
      <form id="entry-form" className="form" onSubmit={submit}>
        <fieldset disabled={!can}>
          <Field label={t('list.name')} error={errs.title}><input className="inp" required autoFocus maxLength={200} value={form.title} onChange={(e) => set({ title: e.target.value })} /></Field>
          {short.length > 0 && <div className="grid g2">{short.map(input)}</div>}
          {wide.map(input)}
          <label className="row between rec-on"><span><b className="block">{t('list.shown')}</b><span className="hint">{t('list.shownHint')}</span></span><Switch on={form.status === 'published'} disabled={!can} onChange={(on) => set({ status: on ? 'published' : 'draft' })} /></label>
          <details open={!!(errs.slug || errs.date) || undefined}>
            <summary>{t('list.more')}</summary>
            <div className="grid g2">
              {sortOf(type) === 'order' && others.length > 0 && <Field label={t('list.place')}><select className="inp" value={at} onChange={(e) => setAt(Number(e.target.value))}><option value={0}>{t('list.first')}</option>{others.map((e, i) => <option key={e.id} value={i + 1}>{t('list.behind', { name: e.title })}</option>)}</select></Field>}
              {type.url && <Field label={t('blog.address')} hint={entry ? undefined : t('pages.addressNew', { address: addressOfEntry(type, site.locale, site.info!.settings.defaultLocale, slugOfNewEntry(type, form.title, all)) })} error={errs.slug}><input className="inp" value={form.slug} placeholder={entry?.slug} onChange={(e) => set({ slug: e.target.value })} /></Field>}
              <Field label={t('blog.date')} hint={t('items.dateHint')} error={errs.date}><DateInput value={form.date} onChange={(e) => set({ date: e.target.value })} /></Field>
            </div>
          </details>
        </fieldset>
      </form>
    </FormModal>
  );
}
