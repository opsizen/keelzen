// Design: colours, fonts, corners and spacing, and beside them a real page of the site that follows every change at once. Nothing is sent before
// Save; until then every step can be taken back. Texts that are hard to read are named with a colour that repairs them. Below: the fonts and the
// scripts of the site, and at the end the stylesheet, for whoever knows CSS.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useClash } from '../lib/clash';
import { useSaveKey, useUnsaved } from '../lib/editing';
import { toMarked } from '../lib/focus';
import { useSiteFmt } from '../lib/fmt';
import { AIR, facesOf, faultsOf, FONT_ROLES, isColour, lookCss, meet, near, PAIRS, patchOfLook, repaired, SHAPES, spaceOf, type Font, type FontRole, type Shape, type Tokens } from '../lib/look';
import { componentName } from '../lib/own';
import { remarksOf } from '../lib/refused';
import { useSession, useSite } from '../lib/session';
import { useSteps } from '../lib/steps';
import { useT } from '../i18n';
import { Btn, Card, ErrorBox, Field, fieldErrors, Icon, Loading, PageHead, Saver, Support, Tag, useLoad, useToast } from '../ui/kit';
import { useTargets } from '../ui/LinkPick';
import { LivePage, useStillPage } from '../ui/LivePage';
import { Tabs } from '../ui/Tabs';
import { useUndoBar } from '../ui/UndoBar';
import { Waiting } from '../ui/Waiting';
import { contrastRatio, same } from './shared';
import { FontFiles, Scripts, useFontFaces } from './SiteFiles';
import { MOTION } from '../../../src/core/motion';
import { Fold } from '../ui/Fold';
import './Design.css';

interface Preset { id: string; name: string; note?: string; colors: Record<string, string>; fonts?: Tokens['fonts'] }
interface Look { tokens: Tokens; css: string }
interface Loaded extends Look { presets: Preset[]; fonts: Font[]; components: { name: string; description?: string; bytes: number }[] }
/** The colours that somebody changes first; the others stand behind "More colors". */
const FIRST = ['primary', 'accent', 'ink', 'surface', 'surface-alt', 'surface-dark'];
type Set = (next: (t: Tokens) => Tokens, name?: string) => void;

export default function Design() {
  const { slug } = useSite();
  return <Editor key={slug} />;
}

function Editor() {
  const t = useT();
  const fmt = useSiteFmt();
  const s = useSession();
  const site = useSite();
  const toast = useToast();
  const mayOverwrite = useClash();
  const data = useLoad(async (): Promise<Loaded> => {
    const [tok, css, presets, fonts, comps] = await Promise.all([
      site.call<{ tokens: Tokens }>('tokens.get'),
      site.call<{ css?: string }>('theme.getCss').catch(() => ({ css: '' })),
      site.call<{ presets: Preset[] }>('tokens.presets').catch(() => ({ presets: [] })),
      site.call<{ fonts: Font[] }>('fonts.list').catch(() => ({ fonts: [] })),
      site.call<{ components: Loaded['components'] }>('components.list').catch(() => ({ components: [] })),
    ]);
    return { tokens: tok.tokens, css: css.css ?? '', presets: presets.presets, fonts: fonts.fonts, components: comps.components };
  }, [site.slug]);
  const steps = useSteps<Look | null>(null);
  const { start } = steps;
  const stored = data.data;
  const now = steps.now;
  // What was read again shows, but never over something that is not saved.
  const base = useRef<Look>(undefined);
  useEffect(() => {
    if (!stored) return;
    const next = { tokens: stored.tokens, css: stored.css };
    if (!now || same(now, base.current)) start(next);
    base.current = next;
  }, [stored]); // eslint-disable-line react-hooks/exhaustive-deps
  const dirty = !!now && !!stored && !(same(now.tokens, stored.tokens) && now.css === stored.css);
  useUnsaved(dirty);
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState<'colors' | 'fonts' | 'shape'>('colors');
  const [errs, setErrs] = useState<Record<string, string>>({}), [error, setError] = useState<unknown>();
  const [warnings, setWarnings] = useState<string[]>([]);
  const [version, setVersion] = useState(0);
  const { command, bar } = useUndoBar(() => { data.reload(); setVersion((n) => n + 1); });
  const canEdit = s.can('tokens.update');
  useLayoutEffect(() => { if (Object.keys(errs).length) toMarked(document); }, [errs]);

  const save = async () => {
    if (!dirty || busy || !canEdit || !now || !stored) return;
    const bad = Object.keys(now.tokens.colors).find((k) => !isColour(now.tokens.colors[k]));
    if (bad) { setTab('colors'); setErrs({ [bad]: t('design.errColor') }); return; }
    setErrs({});
    setError(undefined);
    setBusy(true);
    try {
      // Neither command knows of a version, so what is stored now is compared with what this screen read.
      const [tok, css] = await Promise.all([site.call<{ tokens: Tokens }>('tokens.get'), site.call<{ css?: string }>('theme.getCss')]);
      const patch = patchOfLook(now.tokens, stored.tokens) as Record<string, unknown>;
      const newCss = now.css !== stored.css;
      if (meet(patchOfLook(tok.tokens, stored.tokens), patch) && !(await mayOverwrite('tokens'))) return;
      if (newCss && (css.css ?? '') !== stored.css && css.css !== now.css && !(await mayOverwrite('settings'))) return;
      const r = Object.keys(patch).length ? await site.call<{ tokens: Tokens }>('tokens.update', { patch }) : tok;
      // From here on the look is stored, also when the stylesheet is refused.
      data.set({ ...stored, tokens: r.tokens });
      start({ tokens: r.tokens, css: newCss ? now.css : css.css ?? '' });
      const c = newCss ? await site.call<{ warnings?: string[] }>('theme.setCss', { css: now.css }) : { warnings: [] };
      setWarnings(c.warnings ?? []);
      data.set({ ...stored, tokens: r.tokens, css: newCss ? now.css : css.css ?? '' });
      setVersion((n) => n + 1);
      toast(t('list.saved'));
    } catch (e) {
      setErrs(Object.fromEntries(Object.entries(fieldErrors(e, t)).map(([k, v]) => [k.replace(/^patch\.(colors\.)?/, ''), v])));
      setError(e);
    } finally { setBusy(false); }
  };
  useSaveKey(() => void save());

  if (data.error || !stored || !now) return <><PageHead title={t('nav.design')} sub={t('design.sub')} />{data.error ? <ErrorBox error={data.error} onRetry={data.reload} /> : <Loading />}</>;
  const set: Set = (next, name) => steps.set((x) => x && { ...x, tokens: next(x.tokens) }, name);
  const faults = faultsOf(now.tokens.colors);
  const placed = Object.keys(errs).some((k) => k === 'css' || k in now.tokens.colors);
  return (
    <>
      <PageHead title={t('nav.design')} sub={<>{t('design.sub')} <Waiting of={['tokens']} /></>} actions={canEdit && (steps.canUndo || steps.canRedo) && <>
        <Btn small icon="undo" disabled={!steps.canUndo} onClick={steps.undo}>{t('body.undo')}</Btn>
        <Btn small icon="redo" disabled={!steps.canRedo} onClick={steps.redo}>{t('body.redo')}</Btn>
      </>} />
      <div className="design">
        <div className="stack">
          <Tabs label={t('nav.design')} panel="look" on={tab} onChange={setTab} tabs={[{ id: 'colors', text: <>{t('design.colors')}{faults.length > 0 && <> <Tag kind="warn">{faults.length}</Tag></>}</> }, { id: 'fonts', text: t('design.typography') }, { id: 'shape', text: t('design.spacingRadius') }]} />
          <fieldset disabled={!canEdit} role="tabpanel" id="look" aria-labelledby={`look-${tab}`}>
            {tab === 'colors' && <Colours tokens={now.tokens} set={set} presets={stored.presets} errs={errs} />}
            {tab === 'fonts' && <Fonts tokens={now.tokens} set={set} fonts={stored.fonts} />}
            {tab === 'shape' && <Shapes tokens={now.tokens} set={set} />}
          </fieldset>
          {error && !placed ? <ErrorBox error={error} /> : null}
        </div>
        <Page look={now} stored={stored} fonts={stored.fonts} version={version} />
      </div>
      <div className="grid g2 design-2">
        <FontFiles fonts={stored.fonts} used={FONT_ROLES.flatMap((r) => now.tokens.fonts[r]?.family ?? [])} onChange={(fonts) => data.set({ ...stored, fonts })} command={command} />
        <Scripts version={version} command={command} />
      </div>
      <Fold title={t('design.expert')} start={!!errs.css}>
        <div className="box-b stack">
          <Field label={t('design.css')} hint={t('design.cssHint')} error={errs.css}><textarea className="inp mono grows" rows={10} spellCheck={false} readOnly={!s.can('theme.setCss')} value={now.css} onChange={(e) => steps.set((x) => x && { ...x, css: e.target.value }, 'css')} /></Field>
          {remarksOf({ warnings }, t).map((x) => <div key={x.text} className="note warn"><Icon name="warn" /><div>{x.text}{x.details && <Support text={x.details} />}</div></div>)}
          <h3>{t('design.components')}</h3>
          {stored.components.length === 0 ? <p className="hint">{t('design.noComponentsHint')}</p> : <ul className="rows flush">{stored.components.map((c) => <li key={c.name}><span className="grow"><b className="block">{componentName(t, c.name, c.description)}</b><code className="sub">{c.name}</code></span><span className="sub nowrap">{fmt.bytes(c.bytes)}</span></li>)}</ul>}
        </div>
      </Fold>
      {!dirty && bar}
      {dirty && canEdit && <Saver text={t('sections.unsaved')} busy={busy} onDrop={() => { setErrs({}); setError(undefined); start({ tokens: stored.tokens, css: stored.css }); data.reload(); }} onSave={() => void save()} />}
    </>
  );
}

// ---- the page beside it ----
function Page({ look, stored, fonts, version }: { look: Look; stored: Look; fonts: Font[]; version: number }) {
  const t = useT();
  const { info } = useSite();
  const pages = useTargets()?.filter((p) => p.kind === 'page' && p.locale === info?.settings.defaultLocale) ?? [];
  const [path, setPath] = useState('/');
  const [phone, setPhone] = useState(() => innerWidth < 700);
  const [live, setLive] = useState(false);
  const page = useStillPage(path, version, live ? 'live' : undefined);
  const css = useMemo(() => {
    // While somebody types a colour, the page keeps the one from before.
    const colors = Object.fromEntries(Object.entries(look.tokens.colors).map(([k, v]) => [k, isColour(v) ? v : stored.tokens.colors[k]!]));
    return lookCss({ ...look.tokens, colors }, fonts);
  }, [look.tokens, stored.tokens, fonts]);
  const faces = useMemo(() => FONT_ROLES.flatMap((r) => fonts.filter((f) => f.site && f.id === look.tokens.fonts[r]?.family).flatMap(facesOf)), [look.tokens.fonts, fonts]);
  const pick = <T,>(of: [T, string, string?][], on: T, choose: (v: T) => void, label: string, className = '') => <div className={'seg ' + className} role="group" aria-label={label}>{of.map(([v, text, icon]) => <button key={text} type="button" className={v === on ? 'on' : ''} aria-pressed={v === on} aria-label={icon ? t(text) : undefined} title={icon ? t(text) : undefined} onClick={() => choose(v)}>{icon ? <Icon name={icon} size={16} /> : t(text)}</button>)}</div>;
  return (
    <section className="look design-p" aria-label={t('design.page')}>
      <div className="row pv-bar">
        <select className="inp sm" aria-label={t('design.page')} value={path} onChange={(e) => setPath(e.target.value)}>{(pages.length ? pages : [{ path: '/', title: info?.settings.name as string }]).map((p) => <option key={p.path} value={p.path}>{p.title}</option>)}</select>
        {pick([[false, 'design.computer', 'monitor'], [true, 'design.phone', 'phone']], phone, setPhone, t('design.width'), 'no-phone')}
        {info?.published != null && pick([[false, 'design.new'], [true, 'design.live']], live, setLive, t('design.which'))}
      </div>
      <div className={'design-f' + (phone ? ' narrow' : '')}><LivePage fill page={page} width={phone ? 390 : 1280} title={t('design.page')} css={live ? '' : css} faces={live ? undefined : faces} own={live ? undefined : [stored.css, look.css]} /></div>
    </section>
  );
}

// ---- colours ----
function Colours({ tokens, set, presets, errs }: { tokens: Tokens; set: Set; presets: Preset[]; errs: Record<string, string> }) {
  const t = useT();
  const c = tokens.colors;
  const known = (key: string, own: string) => { const text = t(key); return text === key ? own : text; };
  const name = (role: string) => known('design.color.' + role, role);
  const put = (role: string, v: string) => set((x) => ({ ...x, colors: { ...x.colors, [role]: v } }), 'color:' + role);
  const faults = faultsOf(c);
  const row = (role: string) => (
    <div key={role} className={'row wrap hue' + (errs[role] ? ' has-err' : '')}>
      <label className="row"><input type="color" value={isColour(c[role]) ? c[role] : '#000000'} onChange={(e) => put(role, e.target.value)} /><span>{name(role)}</span></label>
      <input className="inp sm mono" value={c[role]} maxLength={7} spellCheck={false} aria-label={t('design.code', { name: name(role) })} aria-invalid={!!errs[role] || undefined} onChange={(e) => put(role, e.target.value.trim())} />
      {errs[role] && <span className="err">{errs[role]}</span>}
    </div>
  );
  const rest = Object.keys(c).filter((r) => !FIRST.includes(r));

  return (
    <>
      {presets.length > 0 && <div className="presets" role="group" aria-label={t('design.presets')}>{presets.map((p) => {
        const on = same(p.colors, Object.fromEntries(Object.keys(p.colors).map((k) => [k, c[k]])));
        return <button key={p.id} type="button" className={'choice' + (on ? ' on' : '')} aria-pressed={on} onClick={() => set((x) => ({ ...x, preset: p.id, colors: { ...p.colors }, ...(p.fonts ? { fonts: { ...p.fonts } } : {}) }))}><span className="swatches" aria-hidden="true">{['primary', 'accent', 'ink', 'surface-alt', 'surface-dark'].map((r) => <i key={r} style={{ background: p.colors[r] }} />)}</span><span>{known('design.preset.' + p.id, p.name)}</span></button>;
      })}</div>}
      {faults.length === 0 ? <p className="row sub"><span className="ok-dot"><Icon name="check" size={13} /></span>{t('design.readable')}</p> : (
        <div className="note warn faults">
          <ul className="stack">{faults.map((f) => (
            <li key={f.text + f.ground} className="row wrap">
              <span className="grow">{t('design.fault', { text: name(f.text), ground: name(f.ground) })}</span>
              <Sample text={f.text === 'white' ? '#ffffff' : c[f.text]!} ground={c[f.ground]!} /><Icon name="chev" size={14} /><Sample text={f.text === 'white' ? '#ffffff' : f.to} ground={f.text === 'white' ? f.to : c[f.ground]!} />
              <button type="button" className="link" onClick={() => put(f.role, f.to)}>{t('design.repair')}</button>
            </li>
          ))}</ul>
          {faults.length > 1 && <Btn small onClick={() => set((x) => ({ ...x, colors: repaired(x.colors) }))}>{t('design.repairAll')}</Btn>}
        </div>
      )}
      <div>{FIRST.filter((r) => r in c).map(row)}</div>
      <details open={rest.some((r) => errs[r]) || undefined}><summary>{t('design.moreColors')}</summary><div>{rest.map(row)}</div></details>
      <details><summary>{t('design.contrast')}</summary>
        <p className="hint">{t('design.contrastHint')}</p>
        <ul className="rows flush">{PAIRS.filter(([a, b]) => isColour(c[a]) && isColour(c[b])).map(([a, b]) => { const r = contrastRatio(c[a]!, c[b]!); return <li key={a + b}><Sample text={c[a]!} ground={c[b]!} /><span className="grow">{t('design.on', { text: name(a), ground: name(b) })}</span><Tag kind={r >= 4.5 ? 'ok' : 'warn'}>{r}:1</Tag></li>; })}</ul>
      </details>
    </>
  );
}
const Sample = ({ text, ground }: { text: string; ground: string }) => <span className="mid sample" aria-hidden="true" style={{ color: text, background: ground }}>Aa</span>;

// ---- fonts ----
function Fonts({ tokens, set, fonts }: { tokens: Tokens; set: Set; fonts: Font[] }) {
  const t = useT();
  useFontFaces(fonts);
  const put = (role: FontRole, font?: Font) => set((x) => ({ ...x, fonts: { ...x.fonts, [role]: font && { ...x.fonts[role], family: font.id, ...(x.fonts[role]?.weight ? { weight: near(font.weights, x.fonts[role]!.weight!) } : {}) } } }));
  const heading = fonts.find((f) => f.id === tokens.fonts.heading.family);
  const inOrder = [...fonts.filter((f) => f.site), ...fonts.filter((f) => !f.site)];
  return (
    <>
      {FONT_ROLES.map((role) => {
        const cur = tokens.fonts[role], font = fonts.find((f) => f.id === cur?.family);
        const option = (f?: Font) => (
          <label key={f?.id ?? ''} className="check font-i"><input type="radio" name={`font-${role}`} checked={cur?.family === f?.id} onChange={() => put(role, f)} /><span style={f && { fontFamily: `"kz-${f.id}"`, fontWeight: near(f.weights, cur?.weight ?? (role === 'heading' ? 700 : 400)) }}>{f ? f.family : t('design.noFont')}</span>{f?.site && <Tag>{t('design.ownFont')}</Tag>}</label>
        );
        return (
          <details key={role} className="font" open={role === 'heading' || undefined}>
            <summary><span className="grow"><small>{t('design.font.' + role)}</small><b style={font && { fontFamily: `"kz-${font.id}"`, fontWeight: near(font.weights, cur?.weight ?? (role === 'heading' ? 700 : 400)) }}>{font?.family ?? cur?.family ?? t('design.noFont')}</b></span></summary>
            <div role="radiogroup" aria-label={t('design.font.' + role)}>{role === 'accent' && option()}{inOrder.map(option)}</div>
          </details>
        );
      })}
      {heading && heading.weights.length > 1 && <Field label={t('design.weight')}><select className="inp" value={near(heading.weights, tokens.fonts.heading.weight ?? 700)} onChange={(e) => set((x) => ({ ...x, fonts: { ...x.fonts, heading: { ...x.fonts.heading, weight: Number(e.target.value) } } }))}>{heading.weights.map((w) => <option key={w} value={w}>{w}</option>)}</select></Field>}
    </>
  );
}

// ---- corners, spacing, movement ----
function Shapes({ tokens, set }: { tokens: Tokens; set: Set }) {
  const t = useT();
  const number = (part: 'space' | 'radius' | 'motion', k: string, o: { min?: number; max?: number; step: number }, label = k) => (
    <Field key={k} label={label}><input className="inp sm" type="number" {...o} value={part === 'motion' ? tokens.motion?.[k as 'duration'] ?? MOTION[k as 'duration'] : (tokens[part] as Record<string, number>)[k]} onChange={(e) => { if (e.target.value !== '') set((x) => ({ ...x, [part]: { ...x[part], [k]: Number(e.target.value) } }), `${part}:${k}`); }} /></Field>
  );
  return (
    <>
      {(['button', 'card', 'input'] as const).map((k) => (
        <div key={k} className="field" role="radiogroup" aria-label={t('design.shape.' + k)}><span className="lbl">{t('design.shape.' + k)}</span>
          <div className="corners">{SHAPES.map((r: Shape) => <label key={r} className="choice" title={t('design.round.' + r)}><input type="radio" name={`shape-${k}`} aria-label={t('design.round.' + r)} checked={tokens.shape[k] === r} onChange={() => set((x) => ({ ...x, shape: { ...x.shape, [k]: r } }))} /><i style={{ borderStartStartRadius: Math.min(tokens.radius[r], 28) }} /></label>)}</div>
        </div>
      ))}
      <div className="field"><span className="lbl">{t('design.air')}</span>
        <div className="row"><div className="seg" role="group" aria-label={t('design.air')}>{(Object.keys(AIR) as (keyof typeof AIR)[]).map((a) => { const on = same(tokens.space, { ...tokens.space, ...spaceOf(a) }); return <button key={a} type="button" className={on ? 'on' : ''} aria-pressed={on} onClick={() => set((x) => ({ ...x, space: { ...x.space, ...spaceOf(a) } }))}>{t('design.air.' + a)}</button>; })}</div></div>
      </div>
      <details><summary>{t('design.motion')}</summary>
        <p className="hint">{t('design.motionHint')}</p>
        <div className="grid g3">{([['duration', 0, 5000, 50], ['distance', 0, 200, 2], ['stagger', 0, 1000, 10]] as const).map(([k, min, max, step]) => number('motion', k, { min, max, step }, t('design.motion.' + k)))}</div>
      </details>
      <details><summary>{t('design.exact')}</summary>
        <fieldset><legend>{t('design.spaces')}</legend><div className="grid g2 num-grid">{Object.keys(tokens.space).map((k) => number('space', k, { step: 0.05 }))}</div></fieldset>
        <fieldset><legend>{t('design.radii')}</legend><div className="grid g2 num-grid">{Object.keys(tokens.radius).map((k) => number('radius', k, { step: 1 }))}</div></fieldset>
      </details>
    </>
  );
}
