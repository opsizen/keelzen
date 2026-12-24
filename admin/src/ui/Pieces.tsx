// What somebody changed, piece by piece, with the old and the new value and the way to take it back. The panel of changes shows with it what is not
// live yet, the history what each version brought.
import { useState, type ReactNode } from 'react';
import { hasScope } from '../lib/api';
import { langName, upper } from '../lib/langs';
import { blocks, type Change, type Detail } from '../lib/log';
import { useSession, useSite } from '../lib/session';
import type { Who } from '../lib/who';
import { useI18n, useT } from '../i18n';
import { Icon, Tag } from './kit';
import { Diff, Face, Tile, useWho } from './parts';
import './Pieces.css';

const KEYS = new Set(['log.title', 'log.shown', 'log.date', 'log.order', 'log.address']);
/** These have no title, only a name of their own, which stands after what they are: "Component: hero". */
const BY_NAME = new Set(['component', 'type', 'form', 'redirect', 'font', 'script']);
const FEW = 5;
/** The colours that make a site look the way it does come first. */
const FIRST = ['primary', 'accent', 'surface-dark', 'surface-alt', 'ink', 'border'];
const rank = (d: Detail) => (FIRST.indexOf(d.label ?? '') + 1 || 99);

export function usePieceName() {
  const t = useT();
  return (p: Pick<Change, 'title' | 'area' | 'key'>) => {
    const area = t('area.' + (p.area ?? 'settings'));
    return p.title ?? (BY_NAME.has(p.area!) ? t('common.pair', { label: area, value: p.key.slice(p.key.indexOf(':') + 1) }) : area);
  };
}
/** Whether this person may take the change back. */
export function useMayUndo() {
  const s = useSession();
  return (p: Change) => (p.patch ? s.can('site.update') : p.undo !== undefined && s.can('revisions.revert')) && hasScope(s.me.scopes, p.needs ?? 'content');
}

/** The old and the new values of one change. */
export function Details({ of, name = '' }: { of: Detail[]; name?: string }) {
  const t = useT();
  const colours = of.filter((d) => d.as === 'colour').sort((a, b) => rank(a) - rank(b)).slice(0, 6);
  const label = (d: Detail) => (d.key ? t(d.key) : d.label && KEYS.has(d.label) ? t(d.label) : d.label);
  return (
    <>
      {of.filter((d) => d.as !== 'colour').map((d, i) => <div key={i} className="ch-d">{label(d) && label(d) !== name && <small>{label(d)}</small>}{(d.before ?? d.after) !== undefined && <Diff detail={d} />}</div>)}
      {colours.length > 0 && (
        <div className="sw-row">{(['before', 'after'] as const).map((side) => <span key={side} role="img" aria-label={colours.map((d) => String(d[side] ?? '')).join(' ')}>{colours.map((d, i) => <i key={i} title={t('common.pair', { label: d.label ?? '', value: String(d[side] ?? '') })} style={{ background: String(d[side] ?? 'none') }} />)}</span>)}</div>
      )}
    </>
  );
}

/**
 * `undo`: takes one back; `undoText` says what comes instead. `fresh`: somebody saved it after the list was made that was on the screen before.
 * `undone`: it was taken back here and still stands in its place, with the way to put it back in place of the arrow. `busy`: one is on its way.
 */
interface How<P extends Change> { undo?: (p: P) => void; undoText?: string; fresh?: (p: P) => boolean; undone?: (p: P) => (() => void) | undefined; busy?: boolean }

function Row<P extends Change>({ p, mark, undo, undoText, fresh, undone, busy }: How<P> & { p: P; mark?: boolean }) {
  const { t, lang } = useI18n();
  const { locales, defaultLocale } = useSite().info!.settings;
  const name = usePieceName()(p);
  const may = useMayUndo()(p);
  const again = undone?.(p);
  const short = !again && p.details.length === 1 && p.details[0]!.as === 'money';
  return (
    <li className={'ch' + (short ? ' short' : '') + (again ? ' gone' : '')}>
      {mark && <Tile kind={p.kind} icon={p.area === 'hours' ? 'clock' : p.area === 'redirect' ? 'turn' : p.area === 'menu' ? 'menu' : undefined} size={30} />}
      <div className="ch-b">
        <p className="ch-t"><span>{name}</span>{p.locale && locales.length > 1 && p.locale !== defaultLocale && <small>{upper(langName(p.locale, lang), lang)}</small>}{p.act !== 'changed' && <small>{t('pending.' + p.act)}</small>}{fresh?.(p) && <Tag kind="info">{t('pending.sinceReview')}</Tag>}</p>
        {again ? <p className="row wrap" role="status"><span className="sub">{t('panel.undone')}.</span><button type="button" className="link" disabled={busy} aria-label={t('panel.againOf', { what: name })} onClick={again}>{t('panel.again')}</button></p> : <Details of={p.details} name={short ? p.details[0]!.label : undefined} />}
      </div>
      {undo && may && !again && <button type="button" className="icon-btn" disabled={busy} title={undoText ?? t('publish.undo')} aria-label={t('panel.undoOf', { what: name })} onClick={() => undo(p)}><Icon name="undo" size={17} /></button>}
    </li>
  );
}

/** Changes of one person in blocks: records of one list together. A long block shows its first lines. */
export function Pieces<P extends Change>({ of, ...how }: How<P> & { of: P[] }) {
  return <>{blocks(of).map((b) => <Block key={b.type?.id ?? b.list[0]!.key} type={b.type?.name} list={b.list as P[]} {...how} />)}</>;
}
function Block<P extends Change>({ type, list, ...how }: How<P> & { type?: string; list: P[] }) {
  const t = useT();
  const [all, setAll] = useState(false);
  const shown = all || list.length <= FEW + 1 ? list : list.slice(0, FEW);
  return (
    <div className="blk">
      {type && <p className="row blk-h"><Tile kind={list[0]!.kind} size={30} /><b>{type}</b></p>}
      <ul className={type ? 'typed' : 'alone'}>{shown.map((p) => <Row key={p.key} p={p} mark={!type} {...how} />)}</ul>
      {shown.length < list.length && <button type="button" className="link" onClick={() => setAll(true)}>{t('hist.moreOf', { n: list.length - shown.length })}</button>}
    </div>
  );
}

/** The changes of one person or assistant in a box: who, when, and `more` at the end of that line. */
export function Story({ who, at, more, children }: { who?: Who; at?: string; more?: ReactNode; children: ReactNode }) {
  const name = useWho();
  return <section className="box story"><header className="row"><Face who={who} size={34} /><div className="grow"><h3>{name(who)}</h3><p className="sub">{at}</p></div>{more}</header>{children}</section>;
}
