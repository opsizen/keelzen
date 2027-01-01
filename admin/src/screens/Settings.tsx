// Settings: what has no better place, in groups with a menu beside them on a wide window. Everything is one form with one button to save (site.update,
// a merge patch on the draft). Only the addresses of the website, the switch for refunds and the deletion act at once, each by itself.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { opensAt } from '../lib/address';
import { api, ApiError, hasScope } from '../lib/api';
import { textOf } from '../lib/business';
import { useSaveKey, useSettingsForm, useUnsaved, type SettingsInput, type SettingsSaved } from '../lib/editing';
import { toMarked } from '../lib/focus';
import { langName } from '../lib/langs';
import { useLiveMaybe } from '../lib/live';
import { currencies, currencyNames, hostOf, isLanguage, languageNames, LANGUAGES, timeIn, timeZones } from '../lib/places';
import { Said } from '../lib/refused';
import { goSaved, href, siteHref, useRoute } from '../lib/router';
import { cleanHref } from '../lib/sectionText';
import { useSession, useSite, type SiteInfo } from '../lib/session';
import { logoGround, pageHtml, stillPage } from '../lib/still';
import type { UsedBy } from '../lib/usage';
import { useI18n, useT } from '../i18n';
import { Fold } from '../ui/Fold';
import { useCreate } from '../ui/FormModal';
import { Btn, ErrorBox, Field, FieldGroup, Icon, Loading, Modal, PageHead, Saver, Switch, Tag, fieldErrors, useAction, useConfirm, useLoad, useRemarks, useToast } from '../ui/kit';
import { NotLive } from '../ui/parts';
import { goodHref, leadsNowhere, LinkPick, targetOf, useTargets } from '../ui/LinkPick';
import { PictureInput } from '../ui/Pictures';
import { Allowed, useKept } from '../ui/Shop';
import { Texts } from '../ui/Texts';
import { useRemoveAddress } from '../ui/useRemoveAddress';
import { few, useNamed } from '../ui/useTakeBack';
import { CloudflarePanel } from './CloudflarePanel';
import { same, typedIn, written, type Localized, type PageSummary } from './shared';
import { noDomain } from '../../../src/core/domain';
import { pick, t as siteText, textFor } from '../../../src/i18n';
import './Settings.css';

/** The texts of the page for a wrong address, and of the one where something was removed for good, with the key of the standard one and of the label. */
const TEXTS = {
  notFound: [['title', 'not_found.title', 'settings.notFoundTitle'], ['text', 'not_found.body', 'settings.notFoundText'], ['button', 'not_found.back', 'settings.notFoundButton']],
  gone: [['title', 'gone.title', 'settings.notFoundTitle'], ['text', 'gone.body', 'settings.notFoundText']],
} as const;
/** Those that are stored, and as they are sent: null where there is none. */
const textsOf = (of: keyof typeof TEXTS, x: unknown): Record<string, Localized> => Object.fromEntries(TEXTS[of].map(([k]) => [k, (x as Record<string, Localized> | undefined)?.[k] ?? '']));
const sentTexts = (x: Record<string, Localized>) => { const all = Object.entries(x).map(([k, v]) => [k, written(v)] as const); return all.some(([, v]) => v !== null) ? Object.fromEntries(all) : null; };
const GROUPS = ['name', 'buttons', 'languages', 'footer', 'pages', 'address', 'sell', 'cloudflare', 'delete'] as const;
type Group = (typeof GROUPS)[number];
/** The button of the header, or the one of the bar on phones: its text in each language of the site, and where it leads. */
interface Link { texts: Record<string, string>; href: string }
const buttonOf = (x: unknown) => (x as { cta?: { label?: Localized; href?: string } } | undefined)?.cta;
const linkOf = (x: unknown, locales: string[]): Link => { const cta = buttonOf(x); return { texts: Object.fromEntries(locales.map((l) => [l, textFor(cta?.label, l)])), href: cta?.href ?? '' }; };
/** Of each page one language: the main one, else the first that it has. */
const onePerPage = (pages: PageSummary[], main: string): PageSummary[] => [...pages.reduce((all, x) => (all.has(x.group) && x.locale !== main ? all : all.set(x.group, x)), new Map<string, PageSummary>()).values()];
const FORM = 'settings';

/** Texts hold every language, so that choosing another one keeps what was typed. `note` null: the standard line. `main` '': nobody chose the main address. */
function formOf({ settings: st }: SiteInfo) {
  const logo = (st.logo ?? {}) as { src?: string; alt?: string; element?: string }, legal = (st.legal ?? {}) as { privacy?: string; terms?: string };
  return {
    name: st.name, tagline: (st.tagline ?? '') as Localized, logo: logo.src ?? '', logoAlt: logo.alt ?? '', logoElement: logo.element ?? '', icon: String(st.icon ?? ''),
    locales: st.locales, defaultLocale: st.defaultLocale, timezone: st.timezone, currency: st.currency ?? '',
    note: (st.footer as { note?: Localized } | undefined)?.note ?? null, profiles: ((st.business as { sameAs?: string[] } | undefined)?.sameAs ?? []).join('\n'),
    notFound: textsOf('notFound', st.notFound), gone: textsOf('gone', st.gone), notFoundPage: (st.notFoundPage as string | undefined) ?? '', privacy: legal.privacy ?? '', terms: legal.terms ?? '', pageTransitions: !!st.pageTransitions,
    main: st.primaryDomain ?? '', redirect: !!st.redirectToPrimary, slash: !!st.trailingSlash, top: linkOf(st.header, st.locales), bar: linkOf(st.dock, st.locales),
    search: (st.header as { search?: string } | undefined)?.search ?? '',
  };
}
type Form = ReturnType<typeof formOf>;
const profilesOf = (text: string) => text.split('\n').map((x) => x.trim()).filter(Boolean);
/** The main address in a form: the first one as long as nobody chose, and when the chosen one is no address of the website any more. */
const mainOf = (x: Form, { settings: st, domains }: SiteInfo) => (x.main && (domains.includes(x.main) || x.main === st.primaryDomain) ? x.main : domains[0] ?? '');
function patchOf(x: Form, info: SiteInfo) {
  /** Without a text in any language of the site the button goes. */
  const button = (now: Link, was: unknown) => {
    const texts = Object.fromEntries(Object.entries(now.texts).map(([l, text]) => [l, text.trim()]));
    return { cta: Object.values(texts).some(Boolean) ? { label: textOf(texts, buttonOf(was)?.label), href: cleanHref(now.href) } : null };
  };
  const st = info.settings, profiles = profilesOf(x.profiles).map(cleanHref);
  return {
    name: x.name.trim(), tagline: written(x.tagline), icon: x.icon || null,
    // An element of a script that draws the logo needs the picture, so it goes with it.
    logo: x.logo ? { src: x.logo, alt: x.logoAlt.trim() || null, element: x.logoElement || null } : { src: null, alt: null, element: null },
    locales: x.locales, defaultLocale: x.defaultLocale, timezone: x.timezone.trim(), currency: x.currency || null,
    footer: { note: x.note }, business: { sameAs: profiles.length ? profiles : null }, notFound: sentTexts(x.notFound), gone: sentTexts(x.gone), notFoundPage: x.notFoundPage || null, legal: x.privacy || x.terms ? { privacy: x.privacy || null, terms: x.terms || null } : null, pageTransitions: x.pageTransitions || null,
    header: { ...button(x.top, st.header), search: x.search || null }, dock: button(x.bar, st.dock), trailingSlash: x.slash || null,
    // Others lead to the main address only when it was chosen.
    primaryDomain: x.main || x.redirect ? mainOf(x, info) || null : null, redirectToPrimary: x.redirect || null,
  };
}

export default function Settings() {
  const { t, lang } = useI18n();
  const s = useSession();
  const site = useSite();
  const live = useLiveMaybe();
  const run = useAction();
  const toast = useToast();
  const remarks = useRemarks();
  const confirm = useConfirm();
  const named = useNamed();
  const info = site.info!, { settings: st, domains } = info;
  const canEdit = hasScope(s.me.scopes, 'design');
  const canDelete = s.can('site.delete');
  /** Once there is a product the menu leads to it, and here is the switch for refunds. */
  const maySell = !info.products && s.can('products.set'), sells = !!info.products && s.can('shop.get');
  const canDeploy = s.can('deploy.cloudflare.get') && s.can('deploy.cloudflare.publish');
  const { parts } = useRoute();
  const targets = useTargets();
  // A light logo is made for a dark header, and would not be seen on the paper of this screen.
  const ground = useLoad(async () => { const html = s.can('preview.render') ? await pageHtml(site.call, '/') : undefined; return html ? logoGround(stillPage(html, site.slug)) : undefined; }, [site.slug, info.version]);
  const { data: pages, reload: readPages } = useLoad(() => site.call<{ pages: PageSummary[] }>('pages.list').then((r) => r.pages, () => []), [site.slug]);
  // Of those that one chooses here each reader gets the translation: the page with the results of the search, the one for wrong addresses, which no home page can be, and the two for buyers.
  const found = onePerPage((pages ?? []).filter((x) => x.search && x.path), st.defaultLocale), lost = onePerPage((pages ?? []).filter((x) => x.slug || x.parent), st.defaultLocale);
  const hasBar = !!(st.dock as { enabled?: boolean } | undefined)?.enabled;
  const { form: f, base, set, dirty: typed, save: store, drop } = useSettingsForm(formOf, patchOf);
  const main = mainOf(f, info), twin = main.startsWith('www.') ? main.slice(4) : `www.${main}`;
  /** What somebody chose for what is written in a language that is not on the list, or not any more. */
  const [chosen, setChosen] = useState<Record<string, string>>({});
  // When the main language goes and nothing is there in the new one yet, the server takes it that the language was wrong. Otherwise nobody sees it.
  const inLang = (l: string) => (pages ?? []).filter((x) => x.locale === l);
  const former = [...new Set((pages ?? []).map((x) => x.locale))].filter((l) => !f.locales.includes(l)).map((l) => {
    // Not into a language that has a translation of one of these pages.
    const of = inLang(l), into = f.locales.filter((to) => !inLang(to).some((x) => of.some((y) => y.group === x.group))), to = chosen[l];
    return { l, of, into, is: to === 'hide' || into.includes(to ?? '') ? to! : l === st.defaultLocale && !inLang(f.defaultLocale).length ? f.defaultLocale : 'hide' };
  });
  // What the form says of itself is sent too: the server looks at entries as well, and would ask about something else.
  const said = Object.fromEntries(former.filter((x) => chosen[x.l] || x.is !== 'hide').map((x) => [x.l, x.is]));
  /** A language goes of which the form does not say what becomes of its pages; one comes that has none. */
  const gone = st.locales.some((l) => !f.locales.includes(l) && !former.some((x) => x.l === l)), empty = f.locales.some((l) => !st.locales.includes(l) && !inLang(l).length && !former.some((x) => x.is === l));
  const dirty = typed || Object.keys(said).length > 0;
  useUnsaved(dirty);
  const [errs, setErrs] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { if (Object.keys(errs).length) toMarked(box.current); }, [errs]);
  const err = (...names: string[]) => Object.entries(errs).find(([k]) => names.some((n) => k.replace(/^patch\./, '').startsWith(n)))?.[1];

  const change = (v: Localized | null, x: string) => typedIn(v, site.locale, x, st.locales);
  const textFields = (of: keyof typeof TEXTS) => TEXTS[of].map(([key, standard, label]) => <Field key={key} label={t(label)}><input className="inp" placeholder={siteText(site.locale, standard)} value={textFor(f[of][key], site.locale)} onChange={(e) => set({ [of]: { ...f[of], [key]: change(f[of][key]!, e.target.value) } })} /></Field>);
  /** Stops at a mistake in what was changed. */
  const check = () => {
    const bad = same(f.profiles, base.profiles) ? undefined : profilesOf(f.profiles).find((x) => !/^https?:\/\/./i.test(cleanHref(x)));
    if (bad !== undefined) throw new Said(t('settings.profilesBad', { address: bad }), 'business.sameAs');
    for (const [part, k] of [['header', 'top'], ['dock', 'bar']] as const) {
      const href = cleanHref(f[k].href);
      if (!same(f[k], base[k]) && Object.values(f[k].texts).some((x) => x.trim()) && !goodHref(href)) throw new Said(t(href ? 'business.errHref' : 'menus.errLink'), `${part}.cta.href`);
    }
  };
  /** Whether nobody shall see what is written in a language that goes. The server knows all of it, the pages are only what is known here. */
  const send = async (input: SettingsInput): Promise<SettingsSaved | null> => {
    const update = (formerLocales: Record<string, string>) => site.call<SettingsSaved>('site.update', { ...input, ...(Object.keys(formerLocales).length ? { formerLocales } : {}) });
    try { return await update(said); } catch (x) {
      if (!(x instanceof ApiError) || x.code !== 'language_in_use') throw x;
      const { locales, uses } = x.data as { locales: string[]; uses: UsedBy[] };
      const text = t('settings.languageUsed', { language: locales.map((l) => langName(l, lang)), where: few(t, uses.map(named)) });
      return (await confirm(text, { danger: true, ok: t('settings.languageOff') })) ? update({ ...said, ...Object.fromEntries(locales.map((l) => [l, 'hide'])) }) : null;
    }
  };
  const save = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!dirty || busy) return;
    setBusy(true);
    const r = await run(async () => { try { check(); return await store(send, Object.keys(said).length > 0); } catch (x) { setErrs(fieldErrors(x, t)); throw x; } }, '');
    setBusy(false);
    if (r) { setErrs({}); setChosen({}); toast(t('common.saved')); remarks(r); readPages(); }
  };
  useSaveKey(() => void save());
  const searchAt = found.find((x) => x.group === targetOf(f.search, targets)?.group)?.path;

  const zones = useMemo(timeZones, []);
  const money = useMemo(() => { const name = currencyNames(lang); return [...new Set([...currencies(), ...(st.currency ? [st.currency] : [])])].map((c) => ({ c, name: name(c) })).sort((a, b) => a.name.localeCompare(b.name, lang)); }, [lang, st.currency]);
  const time = timeIn(f.timezone.trim(), lang);
  const language = languageNames(lang);
  const offered = useMemo(() => [...new Set([...LANGUAGES, st.defaultLocale])].map((l) => ({ l, name: languageNames(lang)(l) })).sort((a, b) => a.name.localeCompare(b.name, lang)), [lang, st.defaultLocale]);
  const here = language(site.locale);
  const many = st.locales.length > 1;
  const inHere = (label: string) => (many ? t('settings.inLanguage', { label, language: here }) : label);
  const groups = GROUPS.filter((g) => (g !== 'delete' || canDelete) && (g !== 'cloudflare' || canDeploy) && (g !== 'sell' || maySell || sells));
  return (
    <>
      <PageHead unsavedIn={[]} title={t('nav.settings')} sub={<>{t('settings.lead')}<NotLive of="settings" /></>} />
      <div className="with-side set" ref={box}>
        <Menu groups={groups} />
        <div className="main-c">
          <form id={FORM} className="set-f" onSubmit={save} noValidate>
            <div className="stack">
              <Part id="name" mark={<NotLive of={['settings:name', 'settings:logo']} />}>
                <fieldset disabled={!canEdit}>
                  <Field label={t('settings.name')} error={err('name')}><input className="inp" required maxLength={120} value={f.name} onChange={(e) => set({ name: e.target.value })} /></Field>
                  <Field label={inHere(t('settings.tagline'))} hint={t('settings.taglineMore')} error={err('tagline')}>
                    {/* Where the chosen language has none, what its visitors read instead stands behind the empty field. */}
                    <input className="inp" value={textFor(f.tagline, site.locale)} placeholder={pick(f.tagline, site.locale, st)} onChange={(e) => set({ tagline: change(f.tagline, e.target.value) })} />
                  </Field>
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
                    <FieldGroup key={k} label={t(name)} hint={leadsNowhere(f[k].href, targets, info) ? <span className="warn-t">{t('menus.lost')}</span> : t(hint)} error={bad ? undefined : err(field)}>
                      <div className="grid g2">
                        <Texts value={f[k].texts} onChange={(texts) => set({ [k]: { ...f[k], texts } })} />
                        <div className={'field' + (bad ? ' has-err' : '')}><span className="lbl" aria-hidden="true">{t('business.link')}</span><LinkPick label={t('business.link')} value={f[k].href} targets={targets} disabled={!canEdit} invalid={!!bad} describedBy={bad && field} onChange={(href) => set({ [k]: { ...f[k], href } })} />{bad && <span id={field} className="err">{bad}</span>}</div>
                      </div>
                    </FieldGroup>
                  ); })}
                  <Field label={t('settings.search')} error={err('header.search')} hint={!f.search || searchAt || !targets?.length ? t(pages && !found.length ? 'settings.searchNoPage' : 'settings.searchHint') : <span className="warn-t">{leadsNowhere(f.search, targets) ? t('menus.lost') : t('check.search', { to: f.search })}</span>}>
                    <select className="inp" disabled={!found.length && !f.search} value={searchAt ?? f.search} onChange={(e) => set({ search: e.target.value })}>
                      <option value="">{t('settings.searchNone')}</option>
                      {found.map((x) => <option key={x.id} value={x.path!}>{x.title}</option>)}
                      {f.search && !searchAt && <option>{f.search}</option>}
                    </select>
                  </Field>
                </fieldset>
              </Part>
              <Part id="languages">
                <fieldset disabled={!canEdit}>
                  <Languages value={f.locales} main={f.defaultLocale} offered={offered} hint={gone ? <span className="warn-t">{t('settings.languageGone')}</span> : empty ? t('settings.languageNew') : undefined} error={err('locales')} readOnly={!canEdit} onChange={(locales) => set({ locales })} />
                  <Field label={t('settings.defaultLocale')} hint={t('settings.mainHint')} error={err('defaultLocale')}>
                    {/* A website with one language gets another one in its place. */}
                    <select className="inp" value={f.defaultLocale} onChange={({ target: { value } }) => set({ defaultLocale: value, ...(f.locales.length < 2 ? { locales: [value] } : {}) })}>{(f.locales.length < 2 ? offered.map((x) => x.l) : f.locales).map((l) => <option key={l} value={l}>{language(l)}</option>)}</select>
                  </Field>
                  {former.map(({ l, of, into, is }) => (
                    <Field key={l} label={t('settings.former', { language: langName(l, lang) })} error={err(`formerLocales.${l}`)} hint={<>{t('settings.formerPages', { n: of.length, where: few(t, of.map((x) => x.title)) })}{is !== 'hide' && <span className="block">{t('settings.formerStays')}</span>}</>}>
                      <select className="inp" value={is} onChange={(e) => setChosen((x) => ({ ...x, [l]: e.target.value }))}>
                        <option value="hide">{t('settings.formerHide')}</option>
                        {into.map((to) => <option key={to} value={to}>{t('settings.formerIs', { language: langName(to, lang) })}</option>)}
                      </select>
                    </Field>
                  ))}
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
                  <FieldGroup label={inHere(t('settings.closingLine'))} error={err('footer')}>
                    <label className="check"><input type="radio" name="closing" checked={f.note === null} onChange={() => set({ note: null })} />{siteText(site.locale, 'rights', { year: new Date().getFullYear(), name: f.name })}</label>
                    <label className="check"><input type="radio" name="closing" checked={f.note !== null} onChange={() => set({ note: f.note ?? base.note ?? `© {year} ${f.name}` })} />{t('settings.ownLine')}</label>
                    {f.note !== null && <><input className="inp" aria-label={inHere(t('settings.closingLine'))} value={pick(f.note, site.locale, st)} onChange={(e) => set({ note: change(f.note, e.target.value) })} /><span className="hint">{t('settings.ownLineHint')}</span></>}
                  </FieldGroup>
                  <Field label={t('settings.profiles')} hint={t('settings.profilesHint')} error={err('business.sameAs')}><textarea className="inp grows" rows={3} value={f.profiles} onChange={(e) => set({ profiles: e.target.value })} /></Field>
                </fieldset>
              </Part>
              <Part id="pages">
                <fieldset disabled={!canEdit}>
                  <FieldGroup label={f.notFoundPage ? t('settings.notFound') : inHere(t('settings.notFound'))} hint={t(f.notFoundPage ? 'settings.notFoundPageHint' : 'settings.notFoundMore')} error={err('notFound')}>
                    <div className="stack"><Field label={t('settings.notFoundPage')} error={err('notFoundPage')}>
                      <select className="inp" value={f.notFoundPage} onChange={(e) => set({ notFoundPage: e.target.value })}>
                        <option value="">{t('settings.notFoundTexts')}</option>
                        {lost.map((x) => <option key={x.id} value={x.group}>{x.title}</option>)}
                        {f.notFoundPage && !lost.some((x) => x.group === f.notFoundPage) && <option>{f.notFoundPage}</option>}
                      </select>
                    </Field>{!f.notFoundPage && textFields('notFound')}</div>
                  </FieldGroup>
                  <FieldGroup label={inHere(t('settings.gone'))} hint={t('settings.goneHint')} error={err('gone')}><div className="stack">{textFields('gone')}</div></FieldGroup>
                  <FieldGroup label={t('settings.legal')} hint={t('settings.legalHint')} error={err('legal')}>
                    <div className="grid g2">{([['privacy', 'settings.privacyPage'], ['terms', 'settings.termsPage']] as const).map(([k, label]) => {
                      // The page at wrong addresses has no address to which a link could lead.
                      const offered = lost.filter((x) => x.group !== f.notFoundPage);
                      return (
                        <Field key={k} label={t(label)}>
                          <select className="inp" value={f[k]} onChange={(e) => set({ [k]: e.target.value })}>
                            <option value="">{t('settings.legalNone')}</option>
                            {offered.map((x) => <option key={x.id} value={x.group}>{x.title}</option>)}
                            {f[k] && !offered.some((x) => x.group === f[k]) && <option value={f[k]}>{(pages ?? []).find((x) => x.group === f[k])?.title ?? f[k]}</option>}
                          </select>
                        </Field>
                      );
                    })}</div>
                  </FieldGroup>
                  <label className="check"><input type="checkbox" checked={f.pageTransitions} onChange={(e) => set({ pageTransitions: e.target.checked })} /><span>{t('settings.pageTransitions')}<span className="hint block">{t('settings.pageTransitionsHint')}</span></span></label>
                </fieldset>
              </Part>
            </div>
            <button type="submit" hidden />
          </form>
          <div className="stack">
            <Part id="address" mark={<NotLive of="settings:domain" />}>
              <Domains main={main} />
              <fieldset disabled={!canEdit} form={FORM} className="set-main">
                {(domains.length > 1 || !!st.primaryDomain) && <Field label={t('settings.domain')} hint={t('settings.domainMore')} error={err('primaryDomain')}><select className="inp" form={FORM} value={main} onChange={(e) => set({ main: e.target.value })}>{[...new Set([...domains, main])].map((d) => <option key={d}>{d}</option>)}</select></Field>}
                {main && (!noDomain(main) || f.redirect) && <label className="check"><input type="checkbox" form={FORM} checked={f.redirect} onChange={(e) => set({ redirect: e.target.checked })} /><span>{domains.length > 1 ? t('settings.redirect') : t('settings.redirectTwin', { twin, main })}{domains.length < 2 && info.everyName === false && <span className="hint block">{t('settings.twinMissing', { twin })}</span>}</span></label>}
                <label className="check"><input type="checkbox" form={FORM} checked={f.slash} onChange={(e) => set({ slash: e.target.checked })} /><span>{t('settings.slash')}<span className="hint block">{t('settings.slashHint')}</span></span></label>
              </fieldset>
            </Part>
            {maySell && <Part id="sell"><p>{t('shop.intro')}</p><div><a className="btn" href={siteHref(site.slug, 'products')}><Icon name="store" size={17} />{t('shop.start')}</a></div></Part>}
            {sells && <Part id="sell"><Refunds /></Part>}
            {canDeploy && <Fold id="set-cloudflare" title={t('cf.title')} sub={t('cf.lead')} start={parts[3] === 'cloudflare'}><CloudflarePanel liveSnapshot={live?.live?.id ?? null} /></Fold>}
            {canDelete && <Part id="delete"><Delete /></Part>}
          </div>
          {dirty && canEdit && <Saver text={t('settings.unsaved')} busy={busy} onDrop={() => { setErrs({}); setChosen({}); drop(); }} onSave={() => void save()} />}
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

/** The languages by name. */
function Languages({ value, main, offered, hint, error, readOnly, onChange }: { value: string[]; main: string; offered: { l: string; name: string }[]; hint?: ReactNode; error?: string; readOnly: boolean; onChange: (v: string[]) => void }) {
  const { t, lang } = useI18n();
  const name = languageNames(lang);
  const [code, setCode] = useState<string>();
  const add = (l: string) => { if (!value.includes(l)) onChange([...value, l]); setCode(undefined); };
  const typed = code?.trim() ?? '';
  return (
    <FieldGroup label={t('settings.locales')} error={error} hint={hint}>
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
  const toast = useToast();
  const remove = useRemoveAddress();
  const { errs, busy, create } = useCreate(['domain']);
  const never = useLiveMaybe()?.pending?.live === null;
  const [typed, setTyped] = useState('');
  const { domains, everyName } = site.info!;
  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    const domain = hostOf(typed);
    if (!domain) return;
    if (await create(() => site.call('site.domains.add', { domain }), '')) { toast(t(never ? 'settings.domainAddedNew' : 'settings.domainAdded', { domain })); setTyped(''); }
  };
  return (
    <>
      <p className="sub">{t(domains.length ? 'settings.addressLead' : everyName === false ? 'sites.nowhere' : 'settings.addressNone')}</p>
      {domains.length > 0 && <ul className="rows flush">{domains.map((d) => <li key={d}><Icon name="globe" /><a className="grow wrap-any" href={opensAt(d)} target="_blank" rel="noopener noreferrer">{d}</a>{domains.length > 1 && d === main && <Tag>{t('settings.domain')}</Tag>}{s.can('site.domains.remove') && <button type="button" className="icon-btn" aria-label={t('common.removeOf', { name: d })} onClick={() => void remove(site.call, d)}><Icon name="trash" size={17} /></button>}</li>)}</ul>}
      {s.can('site.domains.add') ? (
        <form className="row set-add" onSubmit={add}>
          <Field label={t('settings.addDomain')} hint={t('settings.addDomainHint')} error={errs.domain ?? errs.form}><input className="inp" value={typed} autoComplete="off" spellCheck={false} placeholder="www.example.com" onChange={(e) => setTyped(e.target.value)} /></Field>
          <Btn type="submit" busy={busy} disabled={!typed.trim()}>{t('common.add')}</Btn>
        </form>
      ) : <p className="hint">{t('settings.domainAdmin')}</p>}
    </>
  );
}

/** Whether the seller gives refunds. It is no part of the form: it saves by itself and counts at once. */
function Refunds() {
  const t = useT();
  const s = useSession();
  const site = useSite();
  const run = useAction();
  const load = useKept(() => site.call<{ refunds: boolean }>('shop.get'), [site.slug]);
  const [turning, setTurning] = useState(false);
  if (load.error) return <ErrorBox error={load.error} onRetry={load.reload} />;
  if (!load.data) return <Loading />;
  const { refunds } = load.data;
  const turn = async (on: boolean) => {
    setTurning(true);
    const now = await run(() => site.call<{ refunds: boolean }>('shop.set', { refunds: on }));
    setTurning(false);
    if (now) load.set(now);
  };
  return (
    <>
      <label className="check"><Switch on={refunds} disabled={!s.can('shop.set') || turning} onChange={(on) => void turn(on)} /><span>{t('shop.refunds')}<span className="hint block">{t(refunds ? 'shop.refundsOn' : 'shop.refundsOff')}</span><span className="hint block">{t('shop.refundsHint')}</span></span></label>
      <Allowed cmd="shop.set">{null}</Allowed>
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
