// Search (Ctrl+K): things to do, screens, settings, pages, the records of every list, and requests by the customer. Arrow keys + Enter, Esc closes.
// Screens are found by the words that people use for them, too: those stand in the i18n tables (find.*), and the English ones work in every language.
import { useContext, useEffect, useMemo, useRef, useState } from 'react';
import { liveUrl, shownPath } from '../lib/address';
import { api } from '../lib/api';
import { SiteCtx, useSession, useSites } from '../lib/session';
import { go, href, siteHref } from '../lib/router';
import { template, useI18n } from '../i18n';
import { Icon, useOpenDialog } from '../ui/kit';
import { navGroups } from '../lib/nav';
import { whatOf, type Lead } from '../lib/request';
import { useLiveMaybe } from '../lib/live';
import type { Entry, ItemType, PageSummary } from './shared';

/** `find`: the key of other words for it, separated by commas. `id`: what its maker calls it. `found`: the server found it by what somebody typed. */
interface Item { key: string; label: string; hint: string; icon: string; to?: string; act?: () => void; find?: string; id?: string; found?: boolean }
/** Settings that people look for by name, and the screen that has them. */
const SETTINGS: [string, string, string][] = [['area.hours', 'business', 'clock'], ['area.phone', 'business', 'call'], ['area.email', 'business', 'mail'], ['area.address', 'business', 'store'], ['area.line', 'business', 'info'], ['area.button', 'settings', 'gear'], ['area.logo', 'design', 'palette'], ['area.name', 'settings', 'gear']];

/** For a comparison: small letters without accents, so that "menu" finds "menú", and without the dot below Hindi letters, which many people leave out. */
const plain = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f\u093c]/g, '').replace(/\u0111/g, 'd');
/** Whether one of the other words begins like `needle`, or `needle` with one of them, as "holidays" with "holiday". */
const meant = (words: string, needle: string) => plain(words).split(/\s*[,、，]\s*/).some((w) => w.startsWith(needle) || w.includes(' ' + needle) || (w.length > (/^[ -~]*$/.test(w) ? 3 : 1) && needle.startsWith(w)));

export default function Palette({ site, types, onClose, onAccount }: { site?: string; types?: ItemType[]; onClose: () => void; onAccount?: () => void }) {
  const { t, lang, fmt } = useI18n();
  const s = useSession();
  const [q, setQ] = useState('');
  const [sel, setSel] = useState(0);
  const [pages, setPages] = useState<PageSummary[]>(); // undefined while they load
  const [titles, setTitles] = useState<Map<string, string | undefined>>(); // of the sections
  const [entries, setEntries] = useState<Entry[]>();
  const [leads, setLeads] = useState<Lead[]>([]);
  const sites = useSites()?.sites;
  const live = useLiveMaybe();
  const ctx = useContext(SiteCtx);
  const loading = !!site && (!types || (s.can('pages.list') && !pages) || (s.can('sections.list') && !titles) || (s.can('entries.list') && !entries));
  /** Enter was pressed before anything was found: it opens the first match as soon as there is one. */
  const [early, setEarly] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const ref = useRef<HTMLDialogElement>(null);
  useOpenDialog(ref, onClose);
  useEffect(() => {
    input.current?.focus();
    if (site && s.can('pages.list')) api.call<{ pages: PageSummary[] }>('pages.list', {}, site).then((r) => setPages(r.pages), () => setPages([]));
    if (site && s.can('sections.list')) api.call<{ sections: { id: string; title?: string }[] }>('sections.list', {}, site).then((r) => setTitles(new Map(r.sections.map((x) => [x.id, x.title]))), () => setTitles(new Map()));
  }, [site, s]);
  useEffect(() => {
    if (!site || !types || !s.can('entries.list')) return;
    Promise.all(types.map((x) => api.call<{ entries: Entry[] }>('entries.list', { type: x.id, limit: 200 }, site).then((r) => r.entries.map((e) => ({ ...e, type: x.id })), () => []))).then((all) => setEntries(all.flat()));
  }, [site, types, s]);
  // There can be thousands of requests, so the server looks through them.
  const asked = q.trim();
  useEffect(() => {
    setLeads([]);
    if (!site || asked.length < 2 || !s.can('leads.list')) return;
    let here = true;
    const timer = setTimeout(() => void api.call<{ leads?: Lead[] }>('leads.list', { q: asked, limit: 8 }, site).then((r) => { if (here) setLeads(r.leads ?? []); }, () => {}), 200);
    return () => { here = false; clearTimeout(timer); };
  }, [asked, site, s]);
  const items = useMemo<Item[]>(() => {
    const out: Item[] = [];
    const n = live?.changes.length ?? 0;
    if (live && n > 0) out.push({ key: 'do:publish', label: t(s.can('publish') ? 'panel.publish' : 'state.changes', { n }), hint: t('palette.do'), icon: 'upload', act: () => live.openPanel(true) });
    if (site) out.push({ key: 'do:view', label: t('shell.view'), hint: t('palette.do'), icon: 'ext', act: () => window.open(liveUrl(ctx?.info, live?.viewed), '_blank', 'noopener') });
    if (site && types?.some((x) => x.kind === 'article') && s.can('entries.create')) out.push({ key: 'do:write', label: t('home.write'), hint: t('palette.do'), icon: 'edit', to: siteHref(site, 'blog', 'new') });
    if (site && s.can('site.update')) out.push({ key: 'do:day', label: t('business.day'), hint: t('nav.business'), icon: 'calendar', to: siteHref(site, 'business') + '?day=1', find: 'find.day' });
    if (sites) out.push({ key: 'sites', label: t('nav.sites'), hint: t('palette.screen'), icon: 'sites', to: href('sites') });
    if (site) {
      const sells = !!ctx?.info?.products;
      for (const n of navGroups(s.can, types, sells).flatMap((g) => g.items)) out.push({ key: 'nav:' + n.id + (n.arg ?? ''), label: n.name ?? t(n.label!), hint: t('palette.screen'), icon: n.icon, to: siteHref(site, n.id, n.arg), find: n.id === 'items' ? (n.icon === 'tag' ? 'find.prices' : undefined) : `find.${n.id || 'home'}` });
      if (!sells && s.can('products.set')) out.push({ key: 'do:sell', label: t('shop.start'), hint: t('palette.do'), icon: 'store', to: siteHref(site, 'products'), find: 'find.products' });
      if (s.can('site.update')) for (const [label, screen, icon] of SETTINGS) out.push({ key: 'set:' + label, label: t(label), hint: t('nav.' + screen), icon, to: siteHref(site, screen) });
      for (const e of entries ?? []) {
        const type = types?.find((x) => x.id === e.type);
        out.push({ key: 'rec:' + e.id, label: e.title, hint: type?.name ?? e.type, icon: type?.kind === 'article' ? 'news' : 'tag', to: type?.kind === 'article' ? siteHref(site, 'blog', 'edit', e.id) : siteHref(site, 'items', e.type) + `?find=${encodeURIComponent(e.title)}` });
      }
      const many = new Set(pages?.map((p) => p.locale)).size > 1;
      for (const p of pages ?? []) {
        const language = p.locale.toUpperCase();
        out.push({ key: 'page:' + p.id, label: p.title, hint: `${language} · ${p.path ? shownPath(ctx?.info, p.path) : p.id}`, icon: 'page', to: siteHref(site, 'pages', p.id) });
        p.sections.forEach((id, i) => out.push({ key: `sec:${p.id}:${id}`, id, label: titles?.get(id) ?? t('sections.nr', { nr: i + 1 }), hint: `${many ? `${language} · ` : ''}${t('palette.section')} · ${p.title}`, icon: 'layers', to: siteHref(site, 'pages', p.id, 'sections', id) }));
      }
    }
    if (onAccount) out.push({ key: 'account', label: t('account.title'), hint: t('palette.screen'), icon: 'key', act: onAccount, find: 'find.account' });
    for (const l of leads) { const w = whatOf(l, fmt); out.push({ key: 'lead:' + l.id, label: w.name, hint: `${t('nav.requests')} · ${fmt.relative(l.createdAt)}`, icon: 'inbox', to: siteHref(site!, 'leads', l.id), found: true }); }
    if (!s.me.site && s.can('people.list')) out.push({ key: 'people', label: t('people.everySite'), hint: t('nav.people'), icon: 'people', to: href('people') });
    for (const x of sites ?? []) if (x.slug !== site) out.push({ key: 'site:' + x.slug, label: x.name, hint: t('palette.site'), icon: 'globe', to: siteHref(x.slug) });
    const needle = plain(asked);
    if (!needle) return out.slice(0, 50);
    // What is called like that comes first, then the screens that somebody means by it, then requests with the word in them.
    const rank = (x: Item) => (plain(x.label + ' ' + x.hint).includes(needle) ? 0 : x.find && (meant(template(lang, x.find), needle) || meant(template('en', x.find), needle)) ? 1 : x.found || x.id?.includes(asked) ? 2 : 3);
    return [0, 1, 2].flatMap((r) => out.filter((x) => rank(x) === r)).slice(0, 50);
  }, [asked, leads, pages, titles, entries, sites, site, types, s, t, lang, fmt, live, ctx, onAccount]);
  useEffect(() => setSel(0), [q]);
  const pick = (it?: Item) => { if (it) { onClose(); if (it.act) it.act(); else go(it.to!); } };
  useEffect(() => {
    if (!early || (loading && !items.length)) return;
    setEarly(false);
    pick(items[0]);
  }, [early, loading, items]);
  return (
    <dialog ref={ref} className="modal palette" onClick={(e) => { if (e.target === ref.current) onClose(); }} aria-label={t('palette.open')}>
      <div className="pal-in">
        <Icon name="search" />
        <input ref={input} value={q} onChange={(e) => { setQ(e.target.value); setEarly(false); }} placeholder={t('palette.placeholder')} aria-label={t('palette.placeholder')} role="combobox" aria-expanded="true" aria-controls="pal-list" aria-activedescendant={items[sel] ? 'pal-' + sel : undefined}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') { e.preventDefault(); setSel((x) => Math.min(items.length - 1, x + 1)); }
            else if (e.key === 'ArrowUp') { e.preventDefault(); setSel((x) => Math.max(0, x - 1)); }
            else if (e.key === 'Enter') { e.preventDefault(); if (items[sel]) pick(items[sel]); else setEarly(loading); }
          }} />
        <kbd>Esc</kbd>
      </div>
      <ul id="pal-list" role="listbox" className="pal-list">
        {items.length === 0 && <li className="sub">{t(loading ? 'common.loading' : 'palette.none')}</li>}
        {items.map((it, i) => (
          <li key={it.key} id={'pal-' + i} role="option" aria-selected={i === sel} className={i === sel ? 'on' : ''} onMouseEnter={() => setSel(i)} onClick={() => pick(it)}>
            <Icon name={it.icon} size={16} /><span className="grow wrap-any">{it.label}</span><span className="sub wrap-any">{it.hint}</span>
          </li>
        ))}
      </ul>
    </dialog>
  );
}
