// Menus per content language: items with label + link and one level of children; reorder, save, delete.
import { useEffect, useRef, useState } from 'react';
import { useUnsaved } from '../lib/editing';
import { useSession, useSite } from '../lib/session';
import { useT } from '../i18n';
import { Btn, Card, Empty, ErrorBox, Icon, Loading, PageHead, Tag, fieldErrors, useAction, useConfirm, useLoad } from '../ui/kit';
import { moveItem, same, type MenuItem } from './shared';

interface Menu { name: string; locale: string; items: MenuItem[] }

export default function Menus() {
  const t = useT();
  const s = useSession();
  const site = useSite();
  const run = useAction();
  const confirm = useConfirm();
  const data = useLoad(() => site.call<{ menus: Menu[] }>('menus.list'), [site.slug]);
  const [name, setName] = useState('main');
  /** Changed items by language and menu, so that another tab or another language does not lose them. */
  const [edits, setEdits] = useState<Record<string, MenuItem[]>>({});
  const [errs, setErrs] = useState<Record<string, string>>({});
  const menus = (data.data?.menus ?? []).filter((m) => m.locale === site.locale);
  const names = [...new Set(['main', 'footer', ...(data.data?.menus ?? []).map((m) => m.name), ...Object.keys(edits).map((key) => key.split('/')[1]!)])];
  const current = menus.find((m) => m.name === name);
  const at = `${site.locale}/${name}`;
  const items = edits[at] ?? current?.items ?? [];
  /** The row that was just added: its label takes the focus, so that what somebody types next goes there and not to the button. */
  const added = useRef('');
  const setItems = (next: MenuItem[]) => setEdits((e) => ({ ...e, [at]: next }));
  useEffect(() => setErrs({}), [at]);
  const unsaved = (key: string) => key in edits && !same(edits[key], data.data?.menus.find((m) => `${m.locale}/${m.name}` === key)?.items ?? []);
  const dirty = unsaved(at);
  useUnsaved(Object.keys(edits).some(unsaved));
  if (data.error) return <ErrorBox error={data.error} onRetry={data.reload} />;
  if (!data.data) return <Loading />;
  const canEdit = s.can('menus.set');
  const save = async () => {
    const r = await run(async () => {
      try { return await site.call<Menu>('menus.set', { name, locale: site.locale, items }); } catch (e) { setErrs(fieldErrors(e, t)); throw e; }
    });
    if (!r) return;
    setErrs({});
    data.set({ menus: current ? data.data!.menus.map((m) => (m === current ? r : m)) : [...data.data!.menus, r] });
    // What was changed while it was saved stays.
    setEdits((e) => { const { [at]: now, ...rest } = e; return now === items ? rest : e; });
    data.reload();
  };
  const del = async () => {
    if (!(await confirm(t('menus.confirmDelete', { name }), { danger: true, ok: t('common.delete') }))) return;
    if (await run(() => site.call('menus.delete', { name, locale: site.locale }), t('menus.deleted'))) { setEdits(({ [at]: _gone, ...rest }) => rest); data.reload(); }
  };
  const addMenu = () => {
    const n = prompt(t('menus.newName'))?.trim().toLowerCase().replace(/[^a-z0-9-]+/g, '-');
    if (n) setName(n);
  };
  const update = (path: number[], patch: Partial<MenuItem> | null) => {
    const next = structuredClone(items);
    const list = path.length === 2 ? (next[path[0]!]!.children ??= []) : next;
    const i = path[path.length - 1]!;
    if (patch === null) list.splice(i, 1); else list[i] = { ...list[i]!, ...patch };
    if (path.length === 2 && next[path[0]!]!.children!.length === 0) delete next[path[0]!]!.children;
    setItems(next);
  };
  const move = (path: number[], dir: -1 | 1) => {
    const next = structuredClone(items);
    if (path.length === 2) next[path[0]!]!.children = moveItem(next[path[0]!]!.children!, path[1]!, dir);
    else return setItems(moveItem(next, path[0]!, dir));
    setItems(next);
  };
  const row = (it: MenuItem, path: number[], siblings: number) => (
    <div className={'menu-row' + (path.length === 2 ? ' child' : '')}>
      <input ref={(el) => { if (el && added.current === path.join('.')) { added.current = ''; el.focus(); } }} className="inp sm" value={it.label} aria-label={t('menus.label')} placeholder={t('menus.label')} onChange={(e) => update(path, { label: e.target.value })} readOnly={!canEdit} />
      <input className={'inp sm mono' + (errs[`items.${path.join('.children.')}.href`] ? ' bad' : '')} value={it.href ?? ''} aria-label={t('menus.href')} placeholder={it.children ? t('menus.noHref') : '/page'} onChange={(e) => update(path, { href: e.target.value || undefined })} readOnly={!canEdit} />
      {canEdit && <>
        <button type="button" className="icon-btn" disabled={path[path.length - 1] === 0} aria-label={t('common.moveUp')} onClick={() => move(path, -1)}><Icon name="up" size={15} /></button>
        <button type="button" className="icon-btn" disabled={path[path.length - 1] === siblings - 1} aria-label={t('common.moveDown')} onClick={() => move(path, 1)}><Icon name="down" size={15} /></button>
        {path.length === 1 && <button type="button" className="icon-btn" aria-label={t('menus.addChild')} title={t('menus.addChild')} onClick={() => { added.current = `${path[0]}.${it.children?.length ?? 0}`; update(path, { children: [...(it.children ?? []), { label: '', href: '/' }] }); }}><Icon name="plus" size={15} /></button>}
        <button type="button" className="icon-btn" aria-label={t('common.remove')} onClick={() => update(path, null)}><Icon name="trash" size={15} /></button>
      </>}
    </div>
  );
  return (
    <>
      <PageHead title={t('nav.menus')} sub={t('menus.sub', { locale: site.locale.toUpperCase() })} actions={canEdit && <>
        <Btn icon="plus" onClick={addMenu}>{t('menus.new')}</Btn>
        <Btn kind="pri" icon="check" disabled={!dirty} onClick={save}>{t('common.save')}</Btn>
      </>} />
      <div className="tabs" role="tablist">
        {names.map((n) => <button key={n} type="button" role="tab" aria-selected={n === name} className={n === name ? 'on' : ''} onClick={() => setName(n)}>{n}{unsaved(`${site.locale}/${n}`) ? <> <Tag kind="warn">{t('sections.unsaved')}</Tag></> : !menus.some((m) => m.name === n) && <> <Tag>{t('menus.notSet')}</Tag></>}</button>)}
      </div>
      <Card actions={canEdit && current && s.can('menus.delete') ? <Btn small kind="ghost" icon="trash" onClick={del}>{t('common.delete')}</Btn> : undefined} title={name}>
        <p className="hint">{t('menus.subHint')}</p>
        {Object.keys(errs).length > 0 && <p className="err">{Object.values(errs)[0]}</p>}
        {items.length === 0 ? <Empty icon="menu" title={t('menus.empty')}>{t('menus.emptyHint')}</Empty> : (
          <div className="menu-edit">
            {items.map((it, i) => (
              <div key={i}>
                {row(it, [i], items.length)}
                {it.children?.map((c, j) => <div key={j}>{row(c, [i, j], it.children!.length)}</div>)}
              </div>
            ))}
          </div>
        )}
        {canEdit && <Btn small icon="plus" onClick={() => { added.current = String(items.length); setItems([...items, { label: '', href: '/' }]); }}>{t('menus.addItem')}</Btn>}
      </Card>
    </>
  );
}
