// All of one entry of a list, in a dialog: also what does not fit into the sheet, like a picture or a long text, and its place among the others.
import { useState } from 'react';
import { ApiError } from '../lib/api';
import { articleForm, articleInput, sameForm, type ArticleForm } from '../lib/article';
import { updateEntry } from '../lib/editing';
import { useSiteFmt } from '../lib/fmt';
import { batch, nests, place, slugOfNewEntry, sortOf, type Shown } from '../lib/records';
import { useSession, useSite } from '../lib/session';
import { useT } from '../i18n';
import { AddressField } from '../ui/AddressField';
import { DateInput } from '../ui/DateInput';
import { FieldInput } from '../ui/FieldInput';
import { FormModal, useCreate } from '../ui/FormModal';
import { Btn, Field, Switch, useAction, useConfirm, useToast } from '../ui/kit';
import { StillShown } from '../ui/parts';
import type { Entry, ItemType } from './shared';

const WIDE = new Set(['richtext', 'image', 'ref']);
/** As blog.setup writes it. The categories of a blog that is older than this field get it with the first one that stands below another. */
const PARENT: ItemType['fields'][number] = { name: 'parent', label: 'Parent category', type: 'ref', to: 'category' };
const lacksParent = (type: ItemType) => type.id === PARENT.to && type.kind === 'category' && !type.fields.some((f) => f.name === PARENT.name);

/** `all`: the entries of the list in their order. `typed` and `shown`: what the sheet has for this entry and did not save. `elsewhere`: the same entry in the languages where visitors see it too. */
export default function RecordForm({ type: stored, entry, all, typed, elsewhere, shown = 'published', onClose, onDone, onDelete }: { type: ItemType; entry?: Entry; all: Entry[]; typed?: Entry; elsewhere: Entry[]; shown?: Shown; onClose: () => void; onDone: () => void; onDelete?: () => void }) {
  const t = useT();
  const s = useSession();
  const site = useSite();
  const fmt = useSiteFmt();
  const run = useAction();
  const toast = useToast();
  const confirm = useConfirm();
  const older = lacksParent(stored) && s.can('types.set');
  const type = older ? { ...stored, fields: [...stored.fields, { ...PARENT, label: t('blog.field.parent') }] } : stored;
  const { errs, busy, create } = useCreate(['title', 'slug', 'path', 'date', ...type.fields.map((f) => `fields.${f.name}`)]);
  const tz = site.info!.settings.timezone;
  const [base] = useState<ArticleForm>(() => (entry ? articleForm(type, entry, tz) : { ...articleForm(type, null, tz), status: 'published', date: '' }));
  const [form, setForm] = useState<ArticleForm>(() => ({ ...(typed ? articleForm(type, typed, tz) : base), status: shown }));
  const others = all.filter((e) => e.id !== entry?.id);
  const [start] = useState(() => (entry ? all.findIndex((e) => e.id === entry.id) : others.length));
  const [at, setAt] = useState(start);
  const can = s.can(entry ? 'entries.update' : 'entries.create');
  const dirty = !sameForm(form, base) || at !== start;
  const set = (patch: Partial<ArticleForm>) => setForm((f) => ({ ...f, ...patch }));
  const input = (f: ItemType['fields'][number]) => <FieldInput key={f.name} field={f} locale={site.locale} readOnly={!can} below={f.name === PARENT.name && nests(type) ? entry?.group ?? '' : undefined} value={form.fields[f.name]} error={errs[`fields.${f.name}`]} onChange={(v) => setForm((x) => ({ ...x, fields: { ...x.fields, [f.name]: v } }))} />;
  /** The field for `parent`. As the site stores the list: here it has its names in the language of the person. */
  const addParent = async () => {
    const { id, entries: _, usedOn: __, ...def } = (await site.call<{ types: ItemType[] }>('types.list')).types.find((x) => x.id === type.id)!;
    if (lacksParent({ id, ...def })) await site.call('types.set', { id, def: { ...def, fields: [...def.fields, PARENT] } });
    await site.renew();
  };
  const mayOverwrite = (now: Entry) => confirm(t('items.confirmOverwrite', { when: fmt.date(now.updatedAt) }), { danger: true, ok: t('common.overwrite') });
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!dirty && entry) return onClose();
    const list = others.map(({ id, order }) => ({ id, order }));
    list.splice(at, 0, { id: '', order: entry?.order ?? 0 });
    const { '': order, ...rest } = at !== start || (!entry && sortOf(type) === 'order') ? place(list, at) : ({} as Record<string, number>);
    const what: Record<string, unknown> = { ...articleInput(type, form, entry ? base : null), ...(order === undefined ? {} : { order }) };
    const saved = await create(async () => {
      if (older && (what.fields as Entry['fields'] | undefined)?.parent) await addParent();
      return entry ? updateEntry(site.call, entry.id, entry.updatedAt, what, mayOverwrite) : site.call<Entry>('entries.create', { type: type.id, locale: site.locale, ...what });
    }, '');
    if (!saved) return;
    // The entry is stored. What goes with it, its neighbours in the order and its other languages, may be refused: then that is told, and the list shows how it stands.
    const also = [...Object.entries(rest).map(([id, order]) => ({ id, order })), ...(form.status === 'draftAll' ? elsewhere : []).map(({ id }) => ({ id, status: 'draft' }))];
    const whole = await run(async () => {
      const bad = (await batch(site.call, also.map((input) => ({ cmd: 'entries.update', input })))).find((r) => !r.ok);
      if (bad && !bad.ok) throw new ApiError(bad.error);
      return true;
    }, '');
    if (whole) toast(t('list.saved'));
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
          <div className="rec-on">
            <label className="row between"><span><b className="block">{t('list.shown')}</b><span className="hint">{t('list.shownHint')}</span></span><Switch on={form.status === 'published'} disabled={!can} onChange={(on) => set({ status: on ? 'published' : 'draft' })} /></label>
            <StillShown at={elsewhere} is={form.status} onChange={(status) => set({ status })} />
          </div>
          <details open={!!(errs.slug || errs.path || errs.date) || undefined}>
            <summary>{t('list.more')}</summary>
            <div className="grid g2">
              {sortOf(type) === 'order' && others.length > 0 && <Field label={t('list.place')}><select className="inp" value={at} onChange={(e) => setAt(Number(e.target.value))}><option value={0}>{t('list.first')}</option>{others.map((e, i) => <option key={e.id} value={i + 1}>{t('list.behind', { name: e.title })}</option>)}</select></Field>}
              {(type.url || type.template) && <AddressField type={type} entry={entry} locale={site.locale} slug={slugOfNewEntry(type, form.title, all)} form={form} set={set} errs={errs} />}
              <Field label={t('blog.date')} hint={t('items.dateHint')} error={errs.date}><DateInput value={form.date} onChange={(e) => set({ date: e.target.value })} /></Field>
            </div>
          </details>
        </fieldset>
      </form>
    </FormModal>
  );
}
