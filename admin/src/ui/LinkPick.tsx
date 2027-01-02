// Where something leads, chosen and not typed: the pages of the site by their names, and with a product the page where buyers get their downloads again. Whoever types gets the pages that match, and what the text can
// be besides: a web address, a phone number, an email address.
import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { DOWNLOADS, longDownloads, readablePath } from '../../../src/core/urls';
import { downloadLinks, easyPath, readDownloads } from '../lib/downloads';
import { cleanHref } from '../lib/sectionText';
import { useSite, type SiteInfo } from '../lib/session';
import { useT } from '../i18n';
import { typesWithPages, type PageSummary } from '../screens/shared';
import { Icon, useLoad } from './kit';
import './LinkPick.css';

/** `shop`: the page where buyers get their downloads again. It is none of the website, so it has neither a draft nor a place in the list of pages. `easy`: its other address (downloadLinks). */
export interface Target { path: string; easy?: string; title: string; locale: string; group: string; kind: 'page' | 'item' | 'shop'; of?: string }

/** Every page of the site, every record that has a page, and the page for the downloads once there is a product, in all languages. */
export function useTargets(): Target[] | undefined {
  const site = useSite();
  const withPages = typesWithPages(site.types);
  const load = useLoad(async () => {
    const [{ pages = [] }, downloads, ...lists] = await Promise.all([
      site.call<{ pages?: PageSummary[] }>('pages.list'), readDownloads(site),
      ...withPages.map((x) => site.call<{ entries?: { title: string; path: string | null; locale: string; group: string }[] }>('entries.list', { type: x.id, limit: 1000 }).catch(() => ({ entries: [] }))),
    ]);
    const all = [
      ...pages.flatMap((p): Target[] => (p.path && !p.notFound ? [{ path: p.path, title: p.title, locale: p.locale, group: p.group, kind: 'page' }] : [])),
      ...lists.flatMap((l, i) => (l.entries ?? []).flatMap((e): Target[] => (e.path ? [{ path: e.path, title: e.title, locale: e.locale, group: e.group, kind: 'item', of: withPages[i]!.name }] : []))),
    ];
    return [...all, ...downloadLinks(site.info, downloads).map((x): Target => ({ ...x, group: 'downloads', kind: 'shop' }))];
  }, [site.slug, withPages.map((x) => x.id).join(), !!site.info?.products, site.info?.settings.locales.join(), site.info?.settings.defaultLocale]);
  return load.error ? [] : load.data;
}

export function targetOf(href: string, all: Target[] | undefined): Target | undefined {
  const path = href.startsWith('/') && readablePath(href), found = path && path !== DOWNLOADS ? all?.find((x) => x.path === path || x.easy === path) : undefined;
  if (path !== DOWNLOADS && found?.kind !== 'shop') return found;
  // By both addresses a language that the link names goes first.
  const ours = all?.filter((x) => x.kind === 'shop'), lang = new URLSearchParams(href.split('#')[0]!.split('?')[1]).get('lang');
  return ours?.find((x) => x.locale === lang) ?? found ?? ours?.[0];
}
/** The easy address at which buyers get their downloads again, in a language of the website. It is there as soon as there is a product. */
const isDownloads = (href: string, info: SiteInfo | undefined) => !!info?.products && info.settings.locales.some((L) => readablePath(href).toLowerCase() === easyPath(L, info.settings.defaultLocale).toLowerCase());
/** An address of this site without a page behind it. A file and a place on the same page are none. `info`: of the website, for a link that visitors follow. */
export const leadsNowhere = (href: string, all: Target[] | undefined, info?: SiteInfo) => !!all?.length && href.startsWith('/') && !/^\/(media|_kz)\//.test(href) && !targetOf(href, all) && !isDownloads(href, info);
export const goodHref = (href: string) => /^(https?:\/\/|tel:|mailto:|\/(?!\/)|#)[^\s"<>]*$/.test(href);

/** What a typed text can be, beside the name of a page. */
export function asAddress(text: string): { href: string; icon: string; show: string } | undefined {
  const s = text.trim();
  if (/^(tel:)?\+?[\d\s().\/-]{3,}$/i.test(s) && s.replace(/\D/g, '').length >= 3 && !s.startsWith('/')) return { href: 'tel:' + s.replace(/^tel:/i, '').replace(/[^\d+]/g, ''), icon: 'call', show: s.replace(/^tel:/i, '') };
  const href = cleanHref(s);
  if (!goodHref(href) || (href.startsWith('/') && !/^[/#]/.test(s))) return undefined;
  return { href, icon: iconOf(href), show: shown(href) };
}
const KIND = { page: 'page', item: 'tag', shop: 'down' } as const;
const iconOf = (href: string) => (href.startsWith('tel:') ? 'call' : href.startsWith('mailto:') ? 'mail' : /^https?:/.test(href) ? 'ext' : 'page');
const shown = (href: string) => href.replace(/^(tel:|mailto:|https?:\/\/)/, '').replace(/^([^/]+)\/$/, '$1');

interface Props { value: string; onChange: (href: string, target?: Target) => void; targets: Target[] | undefined; locale?: string; label: string; id?: string; invalid?: boolean; describedBy?: string; disabled?: boolean; placeholder?: string; autoOpen?: boolean; className?: string }

export function LinkPick({ value, onChange, targets, locale, label, id, invalid, describedBy, disabled, placeholder, autoOpen, className = 'inp' }: Props) {
  const t = useT();
  const own = useId();
  const box = useRef<HTMLSpanElement>(null);
  /** What is being typed; null while nobody types. */
  const [text, setText] = useState<string | null>(null);
  const [open, setOpen] = useState(!!autoOpen);
  const [on, setOn] = useState(0);
  /** Near the lower edge of the window the list opens above the field. */
  const [above, setAbove] = useState(false);
  useLayoutEffect(() => { if (!open) return; const b = box.current!.getBoundingClientRect(); setAbove(innerHeight - b.bottom < 340 && b.top > 420); }, [open]);
  const target = targetOf(value, targets);
  const q = (text ?? '').trim().toLowerCase();
  const options = useMemo(() => {
    const here = (x: Target) => !locale || x.locale === locale, fits = (x: Target) => !q || `${x.title} ${x.path} ${x.easy ?? ''}`.toLowerCase().includes(q);
    const shop = (targets ?? []).filter((x) => x.kind === 'shop' && here(x)), rest = (targets ?? []).filter((x) => x.kind !== 'shop'), list = rest.filter(here);
    // The page for the downloads stands last, also below more pages than the list shows.
    const pages = [...(list.length ? list : rest).filter(fits).slice(0, 60), ...shop.filter(fits)].map((x) => ({ href: x.path, icon: KIND[x.kind], show: x.title, sub: x.of ?? x.path, target: x as Target | undefined }));
    const other = q ? asAddress(text!) : undefined;
    return [...pages, ...(other && !pages.some((p) => p.href === other.href || p.target?.easy === other.href) ? [{ ...other, sub: other.href.startsWith('/') ? '' : t(other.icon === 'call' ? 'link.call' : other.icon === 'mail' ? 'link.mail' : 'link.web'), target: undefined }] : [])];
  }, [targets, locale, q, text, t]);
  /** The easy address of the downloads, however it is written, is stored as the long one, with the language and whatever else somebody wrote behind it. */
  const give = (href: string, to?: Target) => {
    setText(null);
    const easy = to ? undefined : targets?.find((x) => x.easy?.toLowerCase() === readablePath(href).toLowerCase());
    if (!easy) return onChange(to?.path ?? href, to);
    const long = longDownloads(easy.path, href, targets!.flatMap((x) => (x.kind === 'shop' ? [x.locale] : [])));
    onChange(long, targetOf(long, targets));
  };
  const choose = (o: { href: string; target?: Target }) => { setOpen(false); give(o.href, o.target); };
  /** Leaving the field with a text in it: a page of that name, an address, or the text as it is, so that the screen can say that it leads nowhere. */
  const settle = () => {
    setOpen(false);
    if (text === null) return;
    const s = text.trim();
    give(s && (asAddress(s)?.href ?? s), options.find((o) => o.target && o.show.toLowerCase() === s.toLowerCase())?.target);
  };
  const chosen = (o: { href: string; target?: Target }) => o.href === value || (!!value && o.target?.easy === value);
  const show = () => { if (!disabled) { setOpen(true); setOn(Math.max(0, options.findIndex(chosen))); } };
  const keys = (e: React.KeyboardEvent) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') return settle(); // the screen saves right after this
    const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
    if (step) { e.preventDefault(); if (!open) return show(); const n = (on + step + options.length) % (options.length || 1); setOn(n); box.current?.querySelectorAll('[role=option]')[n]?.scrollIntoView?.({ block: 'nearest' }); return; }
    if (e.key === 'Enter' && open) { e.preventDefault(); const o = options[on]; if (o) choose(o); else settle(); }
    if (e.key === 'Escape' && open) { e.preventDefault(); e.stopPropagation(); setText(null); setOpen(false); }
  };
  return (
    <span ref={box} className={'link-pick' + (open ? ' open' : '')} onBlur={(e) => { if (!box.current?.contains(e.relatedTarget as Node)) settle(); }}>
      <Icon name={!value ? 'link' : target ? KIND[target.kind] : iconOf(value)} size={16} />
      <input id={id} className={className} role="combobox" aria-label={label} aria-expanded={open} aria-controls={own} aria-autocomplete="list" aria-activedescendant={open && options[on] ? `${own}-${on}` : undefined} aria-invalid={invalid || undefined} aria-describedby={describedBy}
        autoComplete="off" spellCheck={false} disabled={disabled} autoFocus={autoOpen} placeholder={placeholder ?? t('link.choose')} value={text ?? (target ? target.title : shown(value))} title={value || undefined}
        onClick={show} onKeyDown={keys} onChange={(e) => { setText(e.target.value); setOn(0); setOpen(true); }} />
      {open && (
        <ul id={own} role="listbox" aria-label={label} className={'drop-menu start link-list' + (above ? ' link-up' : '')}>
          {options.map((o, i) => <li key={o.href + i} id={`${own}-${i}`} role="option" aria-selected={chosen(o)} className={'drop-i' + (i === on ? ' on' : '')} onPointerDown={(e) => e.preventDefault()} onClick={() => choose(o)}><Icon name={o.icon} size={16} /><span className="grow"><b>{o.show}</b>{o.sub && <small>{o.sub}</small>}</span>{chosen(o) && <Icon name="check" size={15} />}</li>)}
          <li role="presentation" className="drop-h">{t(options.length ? 'link.hint' : 'link.none')}</li>
        </ul>
      )}
    </span>
  );
}
