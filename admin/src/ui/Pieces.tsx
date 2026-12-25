// What somebody changed, piece by piece, with the old and the new value and the way to take it back. The panel of changes shows with it what is not
// live yet, the history what each version brought.
import { useState, type ReactNode } from 'react';
import { hasScope } from '../lib/api';
import { langName, upper } from '../lib/langs';
import { areaKey, saves, type Detail } from '../lib/details';
import { blocks, wordOf, type Change } from '../lib/log';
import { shownMenus } from '../lib/menu';
import { useSession, useSite } from '../lib/session';
import type { Who } from '../lib/who';
import { useI18n, useT } from '../i18n';
import { Icon, Tag } from './kit';
import { Diff, Face, Tile, useWho } from './parts';
import './Pieces.css';

/** Their names say little alone and stand after what they are: "Script: A bell", "Menu: At the top". */
const BEHIND = new Set(['component', 'script', 'redirect', 'menu']);
const FEW = 5, COLOURS = 6;
/** The colours that make a site look the way it does come first. */
const FIRST = ['primary', 'accent', 'surface-dark', 'surface-alt', 'ink', 'border'].map((role) => `design.color.${role}`);
const rank = (d: Detail) => (FIRST.indexOf(d.key ?? '') + 1 || 99);

/** One thing can stand there more than once: as taken back, and with what was changed before or after that. */
const rowKey = (p: Pick<Change, 'key' | 'act' | 'at'>) => `${p.key}:${p.act}:${p.at}`;
/** What a change is about, in words; a record that has only an id is called by what it is. */
export function usePieceName() {
  const t = useT();
  const { top, foot } = shownMenus(useSite().info?.settings);
  return (p: Pick<Change, 'title' | 'called' | 'area' | 'key' | 'act' | 'section'>) => {
    const area = t(areaKey(p.area));
    if (p.area === 'section' && p.act !== 'changed' && p.title) return p.section ? t('log.sectionOf', { name: p.section, page: p.title }) : t('log.someSection', { page: p.title });
    const menu = p.area === 'menu' && p.key.split(':')[1];
    const own = menu ? (menu === top ? t('menus.top') : menu === foot ? t('menus.foot') : undefined) : p.called ? t(p.called) : p.title;
    return !own ? area : BEHIND.has(p.area!) ? t('common.pair', { label: area, value: own }) : own;
  };
}
/** Whether this person may take the change back. */
export function useMayUndo() {
  const s = useSession();
  return (p: Change) => (p.patch ? s.can(saves(p.patch)[0]) : p.undo !== undefined && s.can('revisions.revert')) && hasScope(s.me.scopes, p.needs ?? 'content');
}

/** The old and the new values of one change. */
export function Details({ of, name = '' }: { of: Detail[]; name?: string }) {
  const { t, lang } = useI18n();
  const many = useSite().info!.settings.locales.length > 1;
  const colours = of.filter((d) => d.as === 'colour').sort((a, b) => rank(a) - rank(b));
  const dot = (v: unknown) => <i role="img" aria-label={String(v ?? '')} style={{ background: String(v ?? 'none') }} />;
  const label = (d: Detail) => {
    const own = d.key ? t(d.key) : d.label, language = many && d.locale && upper(langName(d.locale, lang), lang);
    return own && language ? t('settings.inLanguage', { label: own, language }) : own || language;
  };
  return (
    <>
      {of.filter((d) => d.as !== 'colour').map((d, i) => <div key={i} className="ch-d">{label(d) && label(d) !== name && <small>{label(d)}</small>}{(d.before ?? d.after) !== undefined && <Diff detail={d} />}</div>)}
      {colours.length > 0 && (
        <div className="sw-row">{colours.slice(0, COLOURS).map((d) => <span key={d.key}>{dot(d.before)}{dot(d.after)}{label(d)}</span>)}{colours.length > COLOURS && <span className="sub">{t('log.more', { n: colours.length - COLOURS })}</span>}</div>
      )}
    </>
  );
}

/**
 * `undo`: takes one back; `undoText` says what comes instead. `fresh`: somebody saved it after the list was made that was on the screen before.
 * `undone`: it was taken back here and still stands in its place, with the way to put it back in place of the arrow, or the text that says why not.
 * `busy`: one is on its way.
 */
interface How<P extends Change> { undo?: (p: P) => void; undoText?: string; fresh?: (p: P) => boolean; undone?: (p: P) => (() => void) | string | undefined; busy?: boolean }

function Row<P extends Change>({ p, mark, undo, undoText, fresh, undone, busy }: How<P> & { p: P; mark?: boolean }) {
  const { t, lang } = useI18n();
  const { locales, defaultLocale } = useSite().info!.settings;
  const name = usePieceName()(p);
  const may = useMayUndo()(p);
  const again = undone?.(p);
  const word = wordOf(p), details = p.turned ? p.details.filter((d) => d.key !== 'log.shown') : p.details; // the word says it
  const short = !again && details.length === 1 && details[0]!.as === 'money';
  return (
    <li className={'ch' + (short ? ' short' : '') + (again ? ' gone' : '')}>
      {mark && <Tile kind={p.kind} icon={p.area === 'hours' ? 'clock' : p.area === 'redirect' ? 'turn' : p.area === 'menu' ? 'menu' : undefined} size={30} />}
      <div className="ch-b">
        <p className="ch-t"><span>{name}</span>{p.locale && locales.length > 1 && p.locale !== defaultLocale && <small>{upper(langName(p.locale, lang), lang)}</small>}{word !== 'changed' && <small>{t('pending.' + word)}</small>}{fresh?.(p) && <Tag kind="info">{t('pending.sinceReview')}</Tag>}</p>
        {again ? <p className="row wrap" role="status"><span className="sub">{t('panel.undone')}{typeof again === 'string' && ` ${again}`}</span>{typeof again !== 'string' && <button type="button" className="link" disabled={busy} aria-label={t('panel.againOf', { what: name })} onClick={again}>{t('panel.again')}</button>}</p> : <Details of={details} name={short ? details[0]!.label : undefined} />}
      </div>
      {undo && may && !again && <button type="button" className="icon-btn" disabled={busy} title={p.act === 'removed' ? t('undo.one.comes', { name }) : undoText ?? t('publish.undo')} aria-label={t('panel.undoOf', { what: name })} onClick={() => undo(p)}><Icon name="undo" size={17} /></button>}
    </li>
  );
}

/** Changes of one person in blocks: records of one list together. A long block shows its first lines. */
export function Pieces<P extends Change>({ of, ...how }: How<P> & { of: P[] }) {
  return <>{blocks(of).map((b) => <Block key={b.type?.id ?? rowKey(b.list[0]!)} type={b.type?.name} list={b.list as P[]} {...how} />)}</>;
}
function Block<P extends Change>({ type, list, ...how }: How<P> & { type?: string; list: P[] }) {
  const t = useT();
  const [all, setAll] = useState(false);
  const shown = all || list.length <= FEW + 1 ? list : list.slice(0, FEW);
  return (
    <div className="blk">
      {type && <p className="row blk-h"><Tile kind={list[0]!.kind} size={30} /><b>{type}</b></p>}
      <ul className={type ? 'typed' : 'alone'}>{shown.map((p) => <Row key={rowKey(p)} p={p} mark={!type} {...how} />)}</ul>
      {shown.length < list.length && <button type="button" className="link" onClick={() => setAll(true)}>{t('hist.moreOf', { n: list.length - shown.length })}</button>}
    </div>
  );
}

/** The changes of one person or assistant in a box: who, when, and `more` at the end of that line. */
export function Story({ who, at, more, children }: { who?: Who; at?: string; more?: ReactNode; children: ReactNode }) {
  const name = useWho();
  return <section className="box story"><header className="row"><Face who={who} size={34} /><div className="grow"><h3>{name(who)}</h3><p className="sub">{at}</p></div>{more}</header>{children}</section>;
}
