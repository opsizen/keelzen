// Settings: what has no better place, in groups with a menu beside them on a wide window. Everything is one form with one button to save (site.update,
// a merge patch on the draft). Only the addresses of the website and its deletion act at once, each with its own button.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { api, ApiError, hasScope } from '../lib/api';
import { textOf } from '../lib/business';
import { useSaveKey, useSaveSettings, useTyped, useUnsaved } from '../lib/editing';
import { useLiveMaybe } from '../lib/live';
import { currencies, currencyNames, hostOf, isLanguage, languageNames, LANGUAGES, timeIn, timeZones } from '../lib/places';
import { Said } from '../lib/refused';
import { goSaved, href, useRoute } from '../lib/router';
import { cleanHref } from '../lib/sectionText';
import { useSession, useSite } from '../lib/session';
import { logoGround, pageHtml, stillPage } from '../lib/still';
import { useI18n, useT } from '../i18n';
import { Fold } from '../ui/Fold';
import { useCreate } from '../ui/FormModal';
import { Btn, Field, FieldGroup, Icon, Modal, PageHead, Saver, Tag, fieldErrors, useAction, useConfirm, useLoad, useToast } from '../ui/kit';
import { NotLive } from '../ui/parts';
import { goodHref, leadsNowhere, LinkPick, useTargets } from '../ui/LinkPick';
import { PictureInput } from '../ui/Pictures';
import { Texts } from '../ui/Texts';
import { CloudflarePanel } from './CloudflarePanel';
import { same, type Localized } from './shared';
import { pick, t as siteText, textFor } from '../../../src/i18n';
import './Settings.css';

/** The texts of the page for a wrong address, with the key of the standard one and of the label. */
const NOT_FOUND = [['title', 'not_found.title', 'settings.notFoundTitle'], ['text', 'not_found.body', 'settings.notFoundText'], ['button', 'not_found.back', 'settings.notFoundButton']] as const;
const GROUPS = ['name', 'buttons', 'languages', 'footer', 'pages', 'address', 'cloudflare', 'delete'] as const;
type Group = (typeof GROUPS)[number];
/** The button of the header, or the one of the bar on phones: its text in each language of the site, and where it leads. */
interface Link { texts: Record<string, string>; href: string }
const buttonOf = (x: unknown) => (x as { cta?: { label?: Localized; href?: string } } | undefined)?.cta;
const linkOf = (x: unknown, locales: string[]): Link => { const cta = buttonOf(x); return { texts: Object.fromEntries(locales.map((l) => [l, textFor(cta?.label, l)])), href: cta?.href ?? '' }; };
const FORM = 'settings';

export default function Settings() {
  const { t, lang } = useI18n();
  const s = useSession();
  const site = useSite();
  const live = useLiveMaybe();
  const run = useAction();
  const toast = useToast();
  const { settings: st, domains } = site.info!;
  const canEdit = hasScope(s.me.scopes, 'design');
  const canDelete = s.can('site.delete');
  const canDeploy = s.can('deploy.cloudflare.get') && s.can('deploy.cloudflare.publish');
  const { parts } = useRoute();
  const logo = (st.logo ?? {}) as { src?: string; alt?: string; element?: string };
  const { title = '', text = '', button = '' } = (st.notFound ?? {}) as { title?: Localized; text?: Localized; button?: Localized };
  const main = st.primaryDomain as string | undefined;
  // Texts hold every language, so that choosing another one keeps what was typed. `note` null: the standard line.
  const stored = {
    name: st.name, tagline: (st.tagline ?? '') as Localized, logo: logo.src ?? '', logoAlt: logo.alt ?? '', logoElement: logo.element ?? '', icon: String(st.icon ?? ''),
    locales: st.locales, defaultLocale: st.defaultLocale, timezone: st.timezone, currency: st.currency ?? '',
    note: (st.footer as { note?: Localized } | undefined)?.note ?? null, profiles: ((st.business as { sameAs?: string[] } | undefined)?.sameAs ?? []).join('\n'),
    notFound: { title, text, button }, pageTransitions: !!st.pageTransitions,
    main: main ?? domains[0] ?? '', redirect: !!st.redirectToPrimary, top: linkOf(st.header, st.locales), bar: linkOf(st.dock, st.locales),
  };
  const targets = useTargets();
  // A light logo is made for a dark header, and would not be seen on the paper of this screen.
  const ground = useLoad(async () => { const html = s.can('preview.render') ? await pageHtml(site.call, '/') : undefined; return html ? logoGround(stillPage(html, site.slug)) : undefined; }, [site.slug, site.info!.version]);
  const hasBar = !!(st.dock as { enabled?: boolean } | undefined)?.enabled;
  const { form: f, set, dirty, clash, saved } = useTyped(stored);
  useUnsaved(dirty);
  const update = useSaveSettings(clash);
  const [errs, setErrs] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { if (Object.keys(errs).length) box.current?.querySelector<HTMLElement>('.has-err :is(input,textarea,select,button)')?.focus(); }, [errs]);
  const err = (...names: string[]) => Object.entries(errs).find(([k]) => names.some((n) => k.replace(/^patch\./, '').startsWith(n)))?.[1];

  // A text changed in the open language. The first change on a site with several keeps the text that all of them had for the others.
  const change = (v: Localized | null, x: string): Localized => (st.locales.length < 2 ? x : { ...(typeof v === 'string' ? Object.fromEntries(st.locales.map((l) => [l, v])) : v), [site.locale]: x });
  const written = (v: Localized) => ((typeof v === 'string' ? [v] : Object.values(v)).some((x) => x.trim()) ? v : null);
  const notFound = () => {
    const texts = Object.entries(f.notFound).map(([k, v]) => [k, written(v)] as const);
    return texts.some(([, v]) => v !== null) ? Object.fromEntries(texts) : null;
  };
  /** The patch for a button that changed; without a text in any language of the site it goes. */
  const cta = (part: 'header' | 'dock', now: Link, was: Link) => {
    if (same(now, was)) return {};
    const texts = Object.fromEntries(Object.entries(now.texts).map(([l, x]) => [l, x.trim()])), href = cleanHref(now.href);
    if (!Object.values(texts).some(Boolean)) return { [part]: { cta: null } };
    if (!goodHref(href)) throw new Said(t(href ? 'business.errHref' : 'menus.errLink'), `${part}.cta.href`);
    return { [part]: { cta: { label: textOf(texts, buttonOf(st[part])?.label), href } } };
  };
  const profiles = () => f.profiles.split('\n').map((x) => x.trim()).filter(Boolean).map((address) => {
    const to = cleanHref(address);
    if (!/^https?:\/\/./i.test(to)) throw new Said(t('settings.profilesBad', { address }), 'business.sameAs');
    return to;
  });
  const save = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!dirty || busy) return;
    setBusy(true);
    const r = await run(async () => {
      try {
        const links = profiles();
        return await update({
          name: f.name.trim(), tagline: written(f.tagline), icon: f.icon || null,
          // An element of a script that draws the logo needs the picture, so it goes with it. Nobody chooses one here: one that stays is not sent.
          logo: f.logo ? { src: f.logo, alt: f.logoAlt.trim() || null, ...(f.logoElement ? {} : { element: null }) } : { src: null, alt: null, element: null },
          locales: f.locales, defaultLocale: f.defaultLocale, timezone: f.timezone.trim(), currency: f.currency || null,
          footer: { note: f.note }, business: { sameAs: links.length ? links : null }, notFound: notFound(), pageTransitions: f.pageTransitions || null,
          ...cta('header', f.top, stored.top), ...cta('dock', f.bar, stored.bar),
          ...(f.main !== stored.main || f.redirect !== stored.redirect ? { primaryDomain: f.main || null, redirectToPrimary: f.redirect || null } : {}),
        });
      } catch (x) { setErrs(fieldErrors(x, t)); throw x; }
    }, '');
    setBusy(false);
    if (r) { setErrs({}); saved(f); toast(t('common.saved')); site.reload(); }
  };
  useSaveKey(() => void save());

  const zones = useMemo(timeZones, []);
  const money = useMemo(() => { const name = currencyNames(lang); return [...new Set([...currencies(), ...(st.currency ? [st.currency] : [])])].map((c) => ({ c, name: name(c) })).sort((a, b) => a.name.localeCompare(b.name, lang)); }, [lang, st.currency]);
  const time = timeIn(f.timezone.trim(), lang);
  const language = languageNames(lang);
  const here = language(site.locale);
  const many = st.locales.length > 1;
  const inHere = (label: string) => (many ? t('settings.inLanguage', { label, language: here }) : label);
  const groups = GROUPS.filter((g) => (g !== 'delete' || canDelete) && (g !== 'cloudflare' || canDeploy));
  return (
    <>
      <PageHead title={t('nav.settings')} sub={<>{t('settings.lead')}<NotLive of="settings" /></>} />
      <div className="with-side set" ref={box}>
        <Menu groups={groups} />
        <div className="main-c">
          <form id={FORM} className="set-f" onSubmit={save} noValidate>
            <div className="stack">
              <Part id="name" mark={<NotLive of={['settings:name', 'settings:logo']} />}>
                <fieldset disabled={!canEdit}>
                  <Field label={t('settings.name')} error={err('name')}><input className="inp" required maxLength={120} value={f.name} onChange={(e) => set({ name: e.target.value })} /></Field>
                  <Field label={inHere(t('settings.tagline'))} hint={t('settings.taglineMore')} error={err('tagline')}><input className="inp" value={pick(f.tagline, site.locale, st)} onChange={(e) => set({ tagline: change(f.tagline, e.target.value) })} /></Field>
                  <div className="grid g2">
                    <FieldGroup label={t('settings.logo')} hint={f.logoElement ? t('settings.logoMoves') : t('settings.logoHint')} error={err('logo')}>
                      <PictureInput label={t('settings.logo')} ground={ground.data} readOnly={!canEdit} value={f.logo} onChange={(x) => set({ logo: x, logoElement: '' })} onPick={(p) => { if (p.alt) set({ logoAlt: p.alt }); }} />
                      {f.logo && <input className="inp" aria-label={t('settings.logoAlt')} placeholder={t('settings.logoAlt')} value={f.logoAlt} onChange={(e) => set({ logoAlt: e.target.value })} />}
                    </FieldGroup>
                    <FieldGroup label={t('settings.icon')} hint={t('settings.iconMore')} error={err('icon')}><PictureInput label={t('settings.icon')} types={['image/png', 'image/svg+xml']} readOnly={!canEdit} value={f.icon} onChange={(x) => set({ icon: x })} /></FieldGroup>
                  </div>
                </fieldset>
              </Part>
              <Part id="buttons" mark={<NotLive of={['settings:button', 'settings:dock']} />}>
                <fieldset disabled={!canEdit}>
                  {([['top', 'header.cta', 'area.button', many ? 'settings.buttonHintMany' : 'settings.buttonHint'], ...(hasBar ? [['bar', 'dock.cta', 'area.dock', many ? 'settings.barHintMany' : 'settings.barHint'] as const] : [])] as const).map(([k, field, name, hint]) => { const bad = err(`${field}.href`); return (
                    <FieldGroup key={k} label={t(name)} hint={leadsNowhere(f[k].href, targets) ? <span className="warn-t">{t('menus.lost')}</span> : t(hint)} error={bad ? undefined : err(field)}>
                      <div className="grid g2">
                        <Texts value={f[k].texts} onChange={(texts) => set({ [k]: { ...f[k], texts } })} />
                        <div className={'field' + (bad ? ' has-err' : '')}><span className="lbl" aria-hidden="true">{t('business.link')}</span><LinkPick label={t('business.link')} value={f[k].href} targets={targets} disabled={!canEdit} invalid={!!bad} describedBy={bad && field} onChange={(href) => set({ [k]: { ...f[k], href } })} />{bad && <span id={field} className="err">{bad}</span>}</div>
                      </div>
                    </FieldGroup>
                  ); })}
                </fieldset>
              </Part>
              <Part id="languages">
                <fieldset disabled={!canEdit}>
                  <Languages value={f.locales} main={f.defaultLocale} was={st.locales} error={err('locales')} readOnly={!canEdit} onChange={(locales) => set({ locales })} />
                  <Field label={t('settings.defaultLocale')} hint={t('settings.mainHint')} error={err('defaultLocale')}><select className="inp" value={f.defaultLocale} onChange={(e) => set({ defaultLocale: e.target.value })}>{f.locales.map((l) => <option key={l} value={l}>{language(l)}</option>)}</select></Field>
                  <div className="grid g2">
                    <Field label={t('settings.timezone')} hint={time ? t('settings.timeNow', { time }) : <span className="warn-t">{t('settings.zoneBad')}</span>} error={err('timezone')}>
                      <input className="inp" list="tz-list" value={f.timezone} onChange={(e) => set({ timezone: e.target.value })} />
                      <datalist id="tz-list">{zones.map((z) => <option key={z} value={z} />)}</datalist>
                    </Field>
                    <Field label={t('settings.currency')} hint={t('settings.currencyMore')} error={err('currency')}>
                      <select className="inp" value={f.currency} onChange={(e) => set({ currency: e.target.value })}><option value="">{t('settings.noCurrency')}</option>{money.map(({ c, name }) => <option key={c} value={c}>{name === c ? c : `${name} (${c})`}</option>)}</select>
                    </Field>
                  </div>
                </fieldset>
              </Part>
            </div>
            <div className="stack">
              <Part id="footer">
                <fieldset disabled={!canEdit}>
                  <FieldGroup label={t('settings.closingLine')} error={err('footer')}>
                    <label className="check"><input type="radio" name="closing" checked={f.note === null} onChange={() => set({ note: null })} />{siteText(site.locale, 'rights', { year: new Date().getFullYear(), name: f.name })}</label>
                    <label className="check"><input type="radio" name="closing" checked={f.note !== null} onChange={() => set({ note: f.note ?? stored.note ?? `© {year} ${f.name}` })} />{t('settings.ownLine')}</label>
                    {f.note !== null && <><input className="inp" aria-label={inHere(t('settings.closingLine'))} value={pick(f.note, site.locale, st)} onChange={(e) => set({ note: change(f.note, e.target.value) })} /><span className="hint">{t('settings.ownLineHint')}</span></>}
                  </FieldGroup>
                  <Field label={t('settings.profiles')} hint={t('settings.profilesHint')} error={err('business.sameAs')}><textarea className="inp grows" rows={3} value={f.profiles} onChange={(e) => set({ profiles: e.target.value })} /></Field>
                </fieldset>
              </Part>
              <Part id="pages">
                <fieldset disabled={!canEdit}>
                  <FieldGroup label={inHere(t('settings.notFound'))} hint={t('settings.notFoundMore')} error={err('notFound')}>
                    <div className="stack">{NOT_FOUND.map(([key, standard, label]) => <Field key={key} label={t(label)}><input className="inp" placeholder={siteText(site.locale, standard)} value={textFor(f.notFound[key], site.locale)} onChange={(e) => set({ notFound: { ...f.notFound, [key]: change(f.notFound[key], e.target.value) } })} /></Field>)}</div>
                  </FieldGroup>
                  <label className="check"><input type="checkbox" checked={f.pageTransitions} onChange={(e) => set({ pageTransitions: e.target.checked })} /><span>{t('settings.pageTransitions')}<span className="hint block">{t('settings.pageTransitionsHint')}</span></span></label>
                </fieldset>
              </Part>
            </div>
            <button type="submit" hidden />
          </form>
          <div className="stack">
            <Part id="address">
              <Domains main={f.main} />
              {(domains.length > 1 || !!main) && (
                <fieldset disabled={!canEdit} form={FORM} className="set-main">
                  <Field label={t('settings.domain')} hint={t('settings.domainMore')} error={err('primaryDomain')}><select className="inp" form={FORM} value={f.main} onChange={(e) => set({ main: e.target.value })}>{[...new Set([...domains, ...(main ? [main] : [])])].map((d) => <option key={d}>{d}</option>)}</select></Field>
                  {domains.length > 1 && <label className="check"><input type="checkbox" form={FORM} checked={f.redirect} onChange={(e) => set({ redirect: e.target.checked })} />{t('settings.redirect')}</label>}
                </fieldset>
              )}
            </Part>
            {canDeploy && <Fold id="set-cloudflare" title={t('cf.title')} sub={t('cf.lead')} start={parts[3] === 'cloudflare'}><CloudflarePanel liveSnapshot={live?.live?.id ?? null} /></Fold>}
            {canDelete && <Part id="delete"><Delete /></Part>}
          </div>
          {dirty && canEdit && <Saver text={t('settings.unsaved')} busy={busy} onDrop={() => { setErrs({}); set(stored); }} onSave={() => void save()} />}
        </div>
      </div>
    </>
  );
}

/** One group: a box with a heading that the menu leads to. */
function Part({ id, mark, children }: { id: Group; mark?: ReactNode; children: ReactNode }) {
  const t = useT();
  return <section className="box" id={`set-${id}`} aria-labelledby={`set-${id}-h`}><header className="box-h"><h2 id={`set-${id}-h`} tabIndex={-1}>{t('settings.group.' + id)}{mark}</h2></header><div className="box-b stack">{children}</div></section>;
}

/** The menu beside the groups: it shows where one is and leads there. Buttons, because a link would leave the screen with its unsaved text. */
function Menu({ groups }: { groups: Group[] }) {
  const t = useT();
  const { parts } = useRoute();
  const [at, setAt] = useState<Group>(groups[0]!);
  /** Chosen in the menu: stays marked until somebody scrolls by hand, also when the page ends before the group reaches the top. */
  const held = useRef(false);
  const to = (g: Group, behavior: ScrollBehavior = 'smooth') => {
    held.current = true;
    setAt(g);
    const box = document.getElementById(`set-${g}`);
    if (box instanceof HTMLDetailsElement) box.open = true;
    box?.scrollIntoView({ block: 'start', behavior });
    box?.querySelector<HTMLElement>('h2,summary')?.focus({ preventScroll: true });
  };
  const asked = groups.find((g) => g === parts[3]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (asked) to(asked, 'instant'); }, [asked]);
  useEffect(() => {
    const free = () => { held.current = false; };
    const on = () => {
      if (held.current) return;
      const down = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4;
      // In two columns: the one whose head passed last, and of two at the same height the first.
      const above = groups.map((g) => ({ g, top: document.getElementById(`set-${g}`)?.getBoundingClientRect().top ?? Infinity })).filter((x) => x.top < 200);
      setAt((down && window.scrollY > 0 ? groups.at(-1) : above.sort((a, b) => b.top - a.top)[0]?.g) ?? groups[0]!);
    };
    const hands = ['wheel', 'touchmove', 'keydown'] as const;
    for (const h of hands) window.addEventListener(h, free, { passive: true });
    window.addEventListener('scroll', on, { passive: true });
    return () => { for (const h of hands) window.removeEventListener(h, free); window.removeEventListener('scroll', on); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groups.length]);
  return <nav className="set-m stays" aria-label={t('settings.groups')}>{groups.map((g) => <button key={g} type="button" className={at === g ? 'on' : ''} aria-current={at === g ? 'true' : undefined} onClick={() => to(g)}>{t(g === 'cloudflare' ? 'cf.title' : 'settings.group.' + g)}</button>)}</nav>;
}

/** The languages by name. Leaving one out keeps its pages, but visitors no longer see them. */
function Languages({ value, main, was, error, readOnly, onChange }: { value: string[]; main: string; was: string[]; error?: string; readOnly: boolean; onChange: (v: string[]) => void }) {
  const { t, lang } = useI18n();
  const name = useMemo(() => languageNames(lang), [lang]);
  const [code, setCode] = useState<string>();
  const offered = useMemo(() => LANGUAGES.map((l) => ({ l, name: name(l) })).sort((a, b) => a.name.localeCompare(b.name, lang)), [name, lang]);
  const add = (l: string) => { if (!value.includes(l)) onChange([...value, l]); setCode(undefined); };
  const typed = code?.trim() ?? '';
  return (
    <FieldGroup label={t('settings.locales')} error={error} hint={was.some((l) => !value.includes(l)) ? <span className="warn-t">{t('settings.languageGone')}</span> : value.some((l) => !was.includes(l)) ? t('settings.languageNew') : undefined}>
      <div className="row wrap">
        {value.map((l) => <Tag key={l}>{name(l)}{l !== main && !readOnly && <button type="button" aria-label={t('common.removeOf', { name: name(l) })} onClick={() => onChange(value.filter((x) => x !== l))}><Icon name="x" size={13} /></button>}</Tag>)}
        {!readOnly && <select className="inp sm" aria-label={t('settings.addLanguage')} value="" onChange={(e) => (e.target.value === '?' ? setCode('') : add(e.target.value))}>
          <option value="" disabled>{t('settings.addLanguage')}</option>
          {offered.filter((x) => !value.includes(x.l)).map((x) => <option key={x.l} value={x.l}>{x.name}</option>)}
          <option value="?">{t('settings.otherLanguage')}</option>
        </select>}
      </div>
      {code !== undefined && <div className="row"><input className="inp sm mono" autoFocus size={8} aria-label={t('settings.languageCode')} placeholder="es-MX" value={code} onChange={(e) => setCode(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (isLanguage(typed)) add(typed); } }} /><Btn small disabled={!isLanguage(typed)} onClick={() => add(typed)}>{t('common.add')}</Btn><span className="hint">{t('settings.languageCodeHint')}</span></div>}
    </FieldGroup>
  );
}

/** The addresses that this server answers for the website. They work at once, without a publish. */
function Domains({ main }: { main: string }) {
  const t = useT();
  const s = useSession();
  const site = useSite();
  const run = useAction();
  const toast = useToast();
  const confirm = useConfirm();
  const { errs, busy, create } = useCreate(['domain']);
  const [typed, setTyped] = useState('');
  const { domains } = site.info!;
  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    const domain = hostOf(typed);
    if (!domain) return;
    if (await create(() => site.call('site.domains.add', { domain }), '')) { toast(t('settings.domainAdded', { domain })); setTyped(''); site.reload(); }
  };
  const remove = async (domain: string) => {
    if (!(await confirm(t('settings.askDomain', { domain }), { danger: true, ok: t('common.remove') }))) return;
    if (await run(() => site.call('site.domains.remove', { domain }), t('settings.domainGone', { domain }))) site.reload();
  };
  return (
    <>
      <p className="sub">{t(domains.length ? 'settings.addressLead' : 'settings.addressNone')}</p>
      {domains.length > 0 && <ul className="rows flush">{domains.map((d) => <li key={d}><Icon name="globe" /><a className="grow wrap-any" href={`https://${d}`} target="_blank" rel="noopener noreferrer">{d}</a>{domains.length > 1 && d === main && <Tag>{t('settings.domain')}</Tag>}{s.can('site.domains.remove') && <button type="button" className="icon-btn" aria-label={t('common.removeOf', { name: d })} onClick={() => remove(d)}><Icon name="trash" size={17} /></button>}</li>)}</ul>}
      {s.can('site.domains.add') ? (
        <form className="row set-add" onSubmit={add}>
          <Field label={t('settings.addDomain')} hint={t('settings.addDomainHint')} error={errs.domain ?? errs.form}><input className="inp" value={typed} autoComplete="off" spellCheck={false} placeholder="www.example.com" onChange={(e) => setTyped(e.target.value)} /></Field>
          <Btn type="submit" busy={busy} disabled={!typed.trim()}>{t('common.add')}</Btn>
        </form>
      ) : <p className="hint">{t('settings.domainAdmin')}</p>}
    </>
  );
}

/** Deleting asks for the id of the website, so that nobody does it by a slip. */
function Delete() {
  const t = useT();
  const site = useSite();
  const { errs, busy, create } = useCreate();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState('');
  const { slug } = site;
  const go = async (e: React.FormEvent) => {
    e.preventDefault();
    if (typed.trim() === slug && await create(() => api.call('site.delete', { slug, confirm: slug }), t('sites.deleted'))) goSaved(href('sites'));
  };
  return (
    <>
      <p>{t('settings.deleteText')}</p>
      <div><Btn kind="bad" icon="trash" onClick={() => { setTyped(''); setOpen(true); }}>{t('settings.group.delete')}</Btn></div>
      {open && (
        <Modal title={t('sites.deleteTitle', { site: site.info!.settings.name })} onClose={() => setOpen(false)} footer={<><Btn onClick={() => setOpen(false)}>{t('common.cancel')}</Btn><Btn kind="bad" icon="trash" type="submit" form="delete-site" busy={busy} disabled={typed.trim() !== slug}>{t('settings.deleteNow')}</Btn></>}>
          <form id="delete-site" className="form" onSubmit={go}>
            {errs.form && <p className="note bad" role="alert"><Icon name="warn" /><span>{errs.form}</span></p>}
            <p>{t('settings.deleteText')}</p>
            <Field label={t('sites.typeSlug', { slug })}><input className="inp mono" autoFocus autoComplete="off" autoCapitalize="off" spellCheck={false} value={typed} onChange={(e) => setTyped(e.target.value)} /></Field>
          </form>
        </Modal>
      )}
    </>
  );
}
