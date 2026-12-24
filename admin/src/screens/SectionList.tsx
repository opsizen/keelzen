// The sections of a page in their order: open one, move it with the pointer or with the arrow keys, and what else can be done with it.
import { useRef, useState } from 'react';
import type { Change } from '../lib/log';
import { siteHref } from '../lib/router';
import { useSite } from '../lib/session';
import { useT } from '../i18n';
import { Grip, Icon, Tag } from '../ui/kit';
import { Drop } from '../ui/parts';
import { moveItem } from './shared';

export interface SectionRow { id: string; name: string; hidden: boolean; missing: boolean; shared: boolean; unsaved: boolean; change?: Change }
export type SectionAct = 'up' | 'down' | 'below' | 'copy' | 'hide' | 'show' | 'off' | 'delete';
export interface Can { move: boolean; add: boolean; change: boolean; delete: boolean }

/** The menu of a section, in the list and at the head of the open one. */
export function SectionMenu({ row, at, of, can, act }: { row: SectionRow; at: number; of: number; can: Can; act: (what: SectionAct, id: string) => void }) {
  const t = useT();
  const items: [SectionAct, string, boolean][] = [
    ['up', 'up', can.move && at > 0], ['down', 'down', can.move && at < of - 1], ['below', 'plus', can.add], ['copy', 'copy', can.add && !row.missing],
    [row.hidden ? 'show' : 'hide', 'eye', can.change && !row.missing], ['off', 'x', can.move && row.shared], ['delete', 'trash', can.delete],
  ];
  const have = items.filter((x) => x[2]);
  if (!have.length) return null;
  return (
    <Drop className="icon-btn" label={<><Icon name="dots" /><span className="vh">{t('sections.more', { name: row.name })}</span></>}>
      {(close) => have.map(([what, icon]) => <button key={what} type="button" className={'drop-i' + (what === 'delete' ? ' bad' : '')} onClick={() => { close(); act(what, row.id); }}><Icon name={icon} size={17} />{t('sections.do.' + what)}</button>)}
    </Drop>
  );
}

export function SectionList({ page, rows, can, onOpen, onOrder, act, onPoint, onChanges }: { page: string; rows: SectionRow[]; can: Can; onOpen: (id: string) => void; onOrder: (ids: string[], id: string, later?: boolean) => void; act: (what: SectionAct, id: string) => void; onPoint: (id?: string) => void; onChanges: (key: string) => void }) {
  const t = useT();
  const { slug } = useSite();
  const box = useRef<HTMLOListElement>(null);
  /** The order while something is dragged. */
  const [drag, setDrag] = useState<{ id: string; ids: string[] }>();
  const [said, setSaid] = useState('');
  const ids = rows.map((r) => r.id);
  const over = (y: number) => {
    if (!drag) return;
    const others = [...box.current!.children].filter((li) => (li as HTMLElement).dataset.id !== drag.id);
    const to = others.filter((li) => { const r = li.getBoundingClientRect(); return y > r.top + r.height / 2; }).length;
    const next = drag.ids.filter((x) => x !== drag.id);
    next.splice(to, 0, drag.id);
    if (next.join() !== drag.ids.join()) setDrag({ ...drag, ids: next });
  };
  const drop = () => {
    if (drag && drag.ids.join() !== ids.join()) onOrder(drag.ids, drag.id);
    setDrag(undefined);
  };
  const key = (e: React.KeyboardEvent, r: SectionRow, i: number) => {
    if (drag && e.key === 'Escape') { e.preventDefault(); return setDrag(undefined); }
    const by = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0;
    if (!by) return;
    e.preventDefault();
    const next = moveItem(ids, i, by);
    if (next === ids) return;
    setSaid(t('sections.nowAt', { name: r.name, at: i + by + 1, of: ids.length }));
    onOrder(next, r.id, true);
  };
  return (
    <>
      <ol ref={box} className={'rows secs' + (drag ? ' dragging' : '')} onMouseLeave={() => onPoint()}>
        {rows.map((r, i) => (
          // While it is dragged, only the look changes: an element that moves in the page would let go of the pointer.
          <li key={r.id} data-id={r.id} style={drag && { order: drag.ids.indexOf(r.id) }} className={(r.hidden ? 'off' : '') + (drag?.id === r.id ? ' held' : '')} onMouseEnter={() => onPoint(r.id)}>
            {can.move && <button type="button" className="mid grab" title={t('sections.grab')} aria-label={t('sections.grabOf', { name: r.name })} onKeyDown={(e) => key(e, r, i)}
              onPointerDown={(e) => { if (e.button === 0) { e.currentTarget.setPointerCapture(e.pointerId); setDrag({ id: r.id, ids }); } }} onPointerMove={(e) => over(e.clientY)} onPointerUp={drop} onPointerCancel={() => setDrag(undefined)}><Grip /></button>}
            <a className="grow" href={siteHref(slug, 'pages', page, 'sections', r.id)} onClick={(e) => { if (e.metaKey || e.ctrlKey || e.shiftKey) return; e.preventDefault(); onOpen(r.id); }}>
              <b className="clamp">{r.name}</b>
              {(r.missing || r.hidden || r.unsaved) && <span className="row wrap">{r.missing && <Tag kind="bad">{t('sections.missing')}</Tag>}{r.hidden && <Tag>{t('sections.hidden')}</Tag>}{r.unsaved && <Tag kind="warn">{t('write.unsaved')}</Tag>}</span>}
            </a>
            {r.change && <button type="button" className="not-live dot" title={t(r.change.act === 'added' ? 'state.notLive' : 'state.waits')} aria-label={t('sections.notLiveOf', { name: r.name })} onClick={() => onChanges(r.change!.key)} />}
            <SectionMenu row={r} at={i} of={rows.length} can={can} act={act} />
          </li>
        ))}
      </ol>
      <p className="vh" aria-live="polite">{said}</p>
    </>
  );
}
