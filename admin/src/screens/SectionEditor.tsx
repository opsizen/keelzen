// One section of a page as plain fields: its texts, links and pictures in the order of the page. Its HTML is the second view.
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, type ReactNode } from 'react';
import type { Issue } from '../lib/issues';
import { componentName, formName, idAsWords } from '../lib/own';
import { siteHref } from '../lib/router';
import { sectionTexts, textPatch, type TextField, type TextGroup } from '../lib/sectionText';
import { sourcesOf, type Source, type Stored } from '../lib/sections';
import { useSession, useSite } from '../lib/session';
import { useT } from '../i18n';
import { Notes, useNotes } from '../ui/Issues';
import { Empty, ErrorBox, Icon, Loading, useLoad } from '../ui/kit';
import { LinkPick, type Target } from '../ui/LinkPick';
import { PictureInput } from '../ui/Pictures';
import { Tile } from '../ui/parts';

const CodeEditor = lazy(() => import('../ui/CodeEditor'));

/** What is typed in a section, over the version `base` of it. With `code` its HTML is open, else its fields. */
export interface Work { base: Stored; edits: Record<string, string>; code?: string }

const read = new Map<string, TextGroup[]>();
/** The fields of a section. The same HTML gives the same groups, so that nothing is drawn anew for them. */
export function groupsOf(html: string): TextGroup[] {
  let g = read.get(html);
  if (!g) { if (read.size > 300) read.clear(); read.set(html, (g = sectionTexts(html))); }
  return g;
}
/** How many things of a section are typed and not saved. */
export const changesIn = (w: Work | undefined): number => (!w ? 0 : w.code !== undefined ? Number(w.code !== w.base.html) : textPatch(groupsOf(w.base.html), w.edits).length);

interface Props {
  id: string; head: ReactNode; stored: Stored; work?: Work; readOnly: boolean; targets?: Target[]; error?: unknown; issues: Issue[]; stops: boolean;
  /** The titles of the other pages that show this section. */
  also: string[];
  sourceName: (x: Source) => string;
  onEdit: (key: string, v: string) => void; onCode: (v: string) => void;
  onView: (to: 'text' | 'html') => void;
  onField: (key?: string) => void;
  /** The field to go to, with a number that counts the clicks. */
  goTo?: { key: string; n: number };
}

export function SectionPanel({ id, head, stored, work, readOnly, targets, error, issues, stops, also, sourceName, onEdit, onCode, onView, onField, goTo }: Props) {
  const t = useT();
  const html = work?.base.html ?? stored.html;
  const groups = groupsOf(html);
  const sources = useMemo(() => sourcesOf(html), [html]);
  const code = work?.code;
  const notes = useNotes(issues);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!goTo) return;
    const at = box.current?.querySelector<HTMLElement>(`[data-key="${CSS.escape(goTo.key)}"]`);
    if (!at) return;
    at.scrollIntoView({ block: 'center', behavior: 'instant' });
    // With a finger the focus would bring up the keyboard over half of the screen before anybody has read the field.
    if (matchMedia('(pointer:fine)').matches) (at.matches('input,textarea') ? at : at.querySelector<HTMLElement>('button,input'))?.focus({ preventScroll: true });
  }, [goTo]);
  return (
    <section className="box stack sec" aria-label={t('kind.section')}>
      {head}
      <div className="tabs" role="tablist">
        {(['text', 'html'] as const).map((x) => { const on = (code !== undefined) === (x === 'html'); return <button key={x} type="button" role="tab" aria-selected={on} className={on ? 'on' : ''} onClick={() => { if (!on) onView(x); }}>{t('sections.' + x)}</button>; })}
      </div>
      {error ? <ErrorBox error={error} /> : null}
      {also.length > 0 && <p className="note"><Icon name="layers" /><span>{t('sections.also', { pages: also })}</span></p>}
      {notes.length > 0 && <div className={'note ' + (stops ? 'bad' : 'warn')}><Icon name="warn" /><Notes of={notes} here /></div>}
      {code !== undefined
        ? <><Suspense fallback={<Loading />}><CodeEditor value={code} onChange={onCode} label={t('sections.htmlLabel')} readOnly={readOnly} /></Suspense><p className="hint"><code>{id}</code> {t('sections.help')}</p></>
        : (
          <div ref={box} className="stack fields" onFocus={(e) => onField((e.target as Element).closest<HTMLElement>('[data-key]')?.dataset.key)} onBlur={() => onField(undefined)}>
            {groups.map((g, i) => <Group key={g.key} group={g} first={groups[i - 1]?.kind !== g.kind} edits={work?.edits ?? {}} targets={targets} readOnly={readOnly} set={onEdit} />)}
            {!groups.length && !sources.length && <Empty icon="edit" title={t('text.none')}>{t('text.noneHint')}</Empty>}
            {sources.length > 0 && <Sources list={sources} nameOf={sourceName} />}
          </div>
        )}
    </section>
  );
}

/** Calls what a section shows from elsewhere by the name it has there. `used`: all of the page, because forms and shared parts are read only where there are some. */
export function useSourceName(used: Source[]): (x: Source) => string {
  const t = useT();
  const s = useSession();
  const site = useSite();
  const [forms, parts] = ([['form', 'forms.list'], ['part', 'components.list']] as const).map(([kind, cmd]) => used.some((x) => x.kind === kind) && s.can(cmd));
  const { data } = useLoad(async () => {
    const [f, c] = await Promise.all([
      forms ? site.call<{ forms: { id: string; kind: string }[] }>('forms.list').then((r) => r.forms, () => []) : [],
      parts ? site.call<{ components: { name: string; description?: string }[] }>('components.list').then((r) => r.components, () => []) : [],
    ]);
    return new Map([...f.map((x) => [`form:${x.id}`, x.kind] as const), ...c.map((x) => [`part:${x.name}`, x.description] as const)]);
  }, [site.slug, forms, parts]);
  return useCallback((x) => {
    if (x.kind === 'business') return t('nav.business');
    if (x.kind === 'list') return site.types?.find((y) => y.id === x.name)?.name ?? idAsWords(x.name);
    const known = data?.get(`${x.kind}:${x.name}`);
    if (x.kind === 'part') return t('sections.fromPart', { name: componentName(t, x.name, known) });
    return known && known !== 'custom' ? formName(t, x.name, known) : t('sections.fromForm', { name: formName(t, x.name) });
  }, [data, site.types, t]);
}

/** What the section shows from elsewhere, with the way there. */
function Sources({ list, nameOf }: { list: Source[]; nameOf: (x: Source) => string }) {
  const t = useT();
  const site = useSite();
  return (
    <div>
      <p className="lbl">{t('sections.from')}</p>
      <ul className="rows flush">{list.map((x) => {
        const article = x.kind === 'list' && site.types?.find((y) => y.id === x.name)?.kind === 'article', text = nameOf(x);
        const [tile, icon, to] = x.kind === 'list' ? ([article ? 'article' : 'item', undefined, article ? ['blog'] : ['items', x.name]] as const)
          : x.kind === 'form' ? (['design', 'form', ['forms']] as const) : x.kind === 'business' ? (['site', 'clock', ['business']] as const) : (['design', 'layers', undefined] as const);
        return <li key={x.kind + text}><Tile kind={tile} icon={icon} size={30} />{to ? <><a className="grow whole" href={siteHref(site.slug, ...to)}><b>{text}</b></a><Icon name="chev" size={16} /></> : <b>{text}</b>}</li>;
      })}</ul>
    </div>
  );
}

/** `first`: another kind stood before it. In a row of the same kind only the first one shows what it is. */
function Group({ group: g, first, edits, set, targets, readOnly }: { group: TextGroup; first: boolean; edits: Record<string, string>; set: (key: string, v: string) => void; targets?: Target[]; readOnly: boolean }) {
  const t = useT();
  const site = useSite();
  const name = t(g.kind === 'heading' ? 'text.headline' : 'text.' + g.kind);
  const val = (f: TextField) => edits[f.key] ?? f.value;
  // The address of a button or link comes after its text, also when the link sits in the middle of a paragraph.
  const parts = [...g.fields.filter((f) => f.kind !== 'href'), ...g.fields.filter((f) => f.kind === 'href')];
  const on = (f: TextField) => ({ 'data-key': f.key, readOnly, value: val(f), onChange: (e: { target: { value: string } }) => set(f.key, e.target.value) });
  return (
    <div className={`field fg f-${g.kind}` + (first ? ' first' : '')} role="group" aria-label={name}>
      {first && <span className="lbl">{name}</span>}
      {parts.map((f) => {
        if (f.kind === 'href') return <div key={f.key} data-key={f.key}><LinkPick label={t('text.href')} disabled={readOnly} targets={targets} locale={site.locale} value={val(f)} onChange={(v) => set(f.key, v)} /></div>;
        if (f.kind === 'src') {
          const alt = g.fields.find((x) => x.kind === 'alt')!;
          return <div key={f.key} data-key={f.key}><PictureInput url required readOnly={readOnly} label={name} value={val(f)} onChange={(v) => set(f.key, v)} onPick={(p) => { if (p.alt) set(alt.key, p.alt); }} /></div>;
        }
        if (f.kind === 'alt') return <label key={f.key} className="field"><span className="hint">{t('pic.alt')}</span><input className="inp" {...on(f)} /></label>;
        return g.kind === 'heading' || g.kind === 'button' || (f.value.length < 50 && g.kind !== 'paragraph')
          ? <input key={f.key} className="inp" aria-label={name} {...on(f)} />
          : <textarea key={f.key} className="inp grows" rows={Math.min(8, 1 + Math.ceil(f.value.length / 70))} aria-label={name} {...on(f)} />;
      })}
    </div>
  );
}
