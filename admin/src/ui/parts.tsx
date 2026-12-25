// Parts that show who and what: people and assistants, kinds of content, the picture of the site, old and new values, a panel at the side.
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type ImgHTMLAttributes, type ReactNode } from 'react';
import type { DayCode, HoursSource } from '../../../src/core/hours';
import { siteMedia } from '../../../src/core/media';
import { previewUrl } from '../lib/api';
import { kindName, lastDayOf, zoneOf } from '../lib/business';
import { plain, type Detail } from '../lib/details';
import { dayName, hoursByDay, useSiteFmt, useToday } from '../lib/fmt';
import { langName, rowOf, upper } from '../lib/langs';
import { useLiveMaybe } from '../lib/live';
import { isAbout, type Kind } from '../lib/log';
import { currencyNames, languageNames } from '../lib/places';
import { plate } from '../lib/plate';
import { shownElsewhere, type Shown } from '../lib/records';
import { useSession, useSite } from '../lib/session';
import { useLook } from '../lib/theme';
import { isProgram, type Who } from '../lib/who';
import { useI18n, useT } from '../i18n';
import { dayIn, type InLanguage } from '../screens/shared';
import { Icon, useOpenDialog } from './kit';

const KIND_ICON: Record<Kind, string> = { page: 'page', article: 'news', item: 'tag', media: 'image', site: 'store', design: 'palette' };
/** The mark of a kind of content: the same colour and icon wherever it comes up. */
export const Tile = ({ kind, icon, size = 32 }: { kind: Kind; icon?: string; size?: number }) => <span className={`tile k-${kind}`} style={{ width: size, height: size }}><Icon name={icon ?? KIND_ICON[kind]} size={Math.round(size * 0.55)} /></span>;

const initials = (name: string) => { const w = name.trim().split(/\s+/); return ((w[0]?.[0] ?? '?') + (w.length > 1 ? w.at(-1)![0] : '')).toUpperCase(); };
/** The hues that faces have: far enough from each other to tell people apart, and white letters read well on all of them. */
export const HUES = [245, 5, 190, 50, 115, 300];
const hueOf = (name: string) => HUES[[...name].reduce((n, c) => (n * 33 + c.codePointAt(0)!) % 100_003, 5381) % 11 % 6];
/** A person is a circle with letters; an assistant is a square with its sign, so nobody takes the one for the other. */
export function Face({ who, name = who?.name, size = 32 }: { who?: Who; name?: string; size?: number }) {
  const icon = who?.bot ? 'bot' : name && !isProgram(who) ? undefined : 'gear';
  return <span aria-hidden="true" className={'face' + (who?.bot ? ' bot' : '')} style={{ width: size, height: size, fontSize: size * 0.38, '--h': icon ? undefined : hueOf(name!) } as CSSProperties}>{icon ? <Icon name={icon} size={size * 0.58} /> : initials(name!)}</span>;
}
/** The name of whoever did something; "You" only for the account that is signed in, never for somebody of the same name. */
export function useWho(): (who: Who | undefined) => string {
  const t = useT();
  const { me } = useSession();
  return (who) => (!who ? t('log.unknown') : who.id && who.id === me.id ? t('log.you') : who.name);
}

const SAID = {
  'hist.by': ['hist.by.you', 'hist.by.old'], 'hist.again': ['hist.again.you', 'hist.again.old'], 'hist.againSince': ['hist.againSince.you', 'hist.againSince.old'],
  'panel.last': ['panel.last.you', 'panel.last.old'],
} as const;
/** A sentence about who did something: with the name, to yourself ("You published this"), or without anybody for what is older than the names. */
export function useSaid(): (key: keyof typeof SAID, who: Who | undefined, vars: Record<string, string>) => string {
  const t = useT();
  const { me } = useSession();
  return (key, who, vars) => t(!who ? SAID[key][1] : who.id && who.id === me.id ? SAID[key][0] : key, { ...vars, who: who?.name ?? '' });
}

/** The site as it looks, scaled to the width of its place: the draft, with `as="visitor"` what visitors get of it with the next publish, or with
 *  `as="live"` what they see now. A picture: it takes no clicks and is not read out. */
export function SitePicture({ path = '/', width = 1440, ratio, version = 0, as, onReady }: { path?: string; width?: number; ratio: number; version?: number | string; as?: 'visitor' | 'live'; onReady?: () => void }) {
  const { slug } = useSite();
  const box = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0);
  useEffect(() => {
    const el = box.current!;
    const ro = new ResizeObserver(() => setScale(el.clientWidth / width));
    ro.observe(el);
    return () => ro.disconnect();
  }, [width]);
  return (
    <div ref={box} className="site-pic" style={{ aspectRatio: String(ratio) }} aria-hidden="true">
      {scale > 0 && <iframe key={version} tabIndex={-1} title="" src={previewUrl(path, slug, as)} onLoad={onReady} sandbox="allow-scripts" loading="lazy" referrerPolicy="no-referrer" style={{ width, height: Math.ceil(width / ratio), transform: `scale(${scale})` }} />}
    </div>
  );
}

/** Whether the element with this ref is at least `min` px wide, also after somebody made the window wider or narrower. */
export function useRoom(min: number) {
  const [room, setRoom] = useState(() => window.innerWidth >= min + 328); // until it is measured: the menu and the edges beside it
  const ref = useCallback((el: HTMLElement | null) => {
    if (!el) return;
    const fit = () => { if (el.clientWidth) setRoom(el.clientWidth >= min); };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [min]);
  return [ref, room] as const;
}
/** For `.inbox`: whether the first of the list stands open beside it, from the moment there is room for both. Where that room goes, the style hides it, and what somebody typed there stays. */
export function useBeside() {
  const [ref, room] = useRoom(900);
  const [beside, setBeside] = useState(room);
  if (room && !beside) setBeside(true);
  return [ref, beside] as const;
}

/** For a list with `SideLook` beside it: the thing under the pointer, and what its line needs for that. */
export function usePointed<T>() {
  const [at, setAt] = useState<T>();
  const wait = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(wait.current), []);
  const point = (x: T) => { clearTimeout(wait.current); wait.current = setTimeout(() => setAt(x), 250); };
  return [at, (x: T) => ({ onMouseEnter: () => point(x), onFocus: () => point(x) })] as const;
}

/** Beside a list: how the thing under the pointer looks, without what is switched off, unless it is a draft itself. One picture for all, so that sixty lines are as fast as six. Not where the list needs the room. */
export function SideLook({ of }: { of: { id: string; title: string; path: string; status: 'draft' | 'published' } }) {
  const t = useT();
  return <aside className="side-c side-look"><div className="look"><p className="look-h"><b className="clamp">{of.title}</b><span>{t('list.draft')}</span></p><SitePicture path={of.path} width={1280} ratio={0.8} version={of.id} as={of.status === 'draft' ? undefined : 'visitor'} /></div></aside>;
}

/** A picture that light may come through, like a logo: it can be read whatever it stands on. */
export function Pic(p: ImgHTMLAttributes<HTMLImageElement>) {
  const look = useLook(), ref = useRef<HTMLImageElement>(null);
  useEffect(() => { if (ref.current!.complete) plate(ref.current!); }, [look]);
  return <img {...p} ref={ref} onLoad={(e) => plate(e.currentTarget)} />;
}

/** The old and the new value of one thing. */
export function Diff({ detail: d }: { detail: Detail }) {
  const { t, lang } = useI18n();
  const fmt = useSiteFmt();
  const { slug, info } = useSite();
  if (d.as === 'hours') {
    const [a, b] = [d.before, d.after].map((x) => hoursByDay(x as HoursSource, lang, { closed: t('hours.closed'), unknown: t('business.day.unknown') })) as [Map<DayCode, string>, Map<DayCode, string>];
    return <>{[...a.keys()].filter((x) => a.get(x) !== b.get(x)).map((x) => <span key={x} className="diff"><span className="diff-l">{upper(dayName(lang, x), lang)}</span><del>{a.get(x)}</del><ins>{b.get(x)}</ins></span>)}</>;
  }
  const text = (v: unknown): string | null => {
    if (d.as === 'currency') { const code = String(v || ''), name = code && currencyNames(lang)(code); return !code ? t('settings.noCurrency') : name === code ? code : `${name} (${code})`; }
    if (v === undefined || v === null || v === '') return null;
    switch (d.as) {
      case 'money': return fmt.money(Number(v));
      case 'number': return fmt.number(Number(v));
      case 'yes': return t(v ? 'log.yes' : 'log.no');
      case 'languages': return rowOf([v].flat().map((x) => languageNames(lang)(String(x))), lang);
      case 'business': return kindName(String(v), t);
      case 'mail': return t('mail.provider.' + String(v));
      case 'day': return fmt.day(dayIn(String(v), zoneOf(info!.settings)));
      case 'lastDay': return fmt.day(lastDayOf(String(v), zoneOf(info!.settings))) || String(v);
      default: return String(plain(v) ?? '') || null;
    }
  };
  const show = (v: unknown) => (d.as === 'picture' && typeof v === 'string' && /^(\/|https?:)/.test(v) ? <Pic src={siteMedia(v, slug)} alt={v.split('/').at(-1)} title={v.split('/').at(-1)} /> : text(v));
  const [a, b] = [show(d.before), show(d.after)];
  return <span className={'diff' + (d.as === 'text' ? ' long' : '')}>{a !== null && <del>{a}</del>}{b !== null ? <ins>{b}</ins> : <ins className="none">{t('log.emptied')}</ins>}</span>;
}

/** A panel at the end side of the window, over the page; on a phone it comes from below. */
export function SidePanel({ title, sub, onClose, children, footer, className = '' }: { title: ReactNode; sub?: ReactNode; onClose: () => void; children: ReactNode; footer?: ReactNode; className?: string }) {
  const t = useT();
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  const open = useOpenDialog(ref, onClose);
  return (
    <dialog ref={ref} className={`panel ${className}`} aria-labelledby={id} onClick={(e) => { if (e.target === ref.current) onClose(); }}>
      <div className="panel-in">
        <header className="panel-h"><div className="grow"><h2 id={id}>{title}</h2>{sub && <p>{sub}</p>}</div><button type="button" className="icon-btn" aria-label={t('common.close')} onClick={onClose}><Icon name="x" /></button></header>
        {open && <div className="panel-b">{children}</div>}
        {open && footer && <footer className="panel-f">{footer}</footer>}
      </div>
    </dialog>
  );
}

/** A button that opens a small menu under it, or over it when there is no room below. Esc, a click elsewhere and a choice close it. `onOpen`: brings its content up to date. */
export function Drop({ label, className, children, align = 'end', onOpen }: { label: ReactNode; className?: string; children: (close: () => void) => ReactNode; align?: 'start' | 'end'; onOpen?: () => void }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null), menu = useRef<HTMLDivElement>(null);
  // It never hangs out of the window, and never under the bars at the foot of a phone.
  useLayoutEffect(() => {
    const el = menu.current;
    if (!el) return;
    const m = el.getBoundingClientRect(), { clientWidth: w, clientHeight: h } = document.documentElement;
    const x = Math.max(8 - m.left, Math.min(0, w - 8 - m.right));
    if (x) el.style.translate = `${x}px`;
    if (m.bottom > h - (w <= 760 ? 116 : 8) && box.current!.getBoundingClientRect().top - m.height > 72) el.classList.add('up');
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const away = (e: Event) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(false); box.current?.querySelector('button')?.focus(); } };
    document.addEventListener('pointerdown', away); document.addEventListener('keydown', key);
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', key); };
  }, [open]);
  return (
    <div ref={box} className="drop-box">
      <button type="button" className={className} aria-expanded={open} onClick={() => { if (!open) onOpen?.(); setOpen(!open); }}>{label}</button>
      {open && <div ref={menu} className={`drop-menu ${align}`}>{children(() => setOpen(false))}</div>}
    </div>
  );
}

/** The two facts of `useToday`, the same on Home and on Hours & contact. */
export function Today({ of: { hours, line, gone } }: { of: NonNullable<ReturnType<typeof useToday>> }) {
  const t = useT();
  return <>{hours && <span className="row"><Icon name="clock" size={16} />{hours}</span>}{line && <span className="row"><Icon name="info" size={16} /><span>{t(gone ? 'home.lineGone' : 'home.line', { text: line })} <NotLive of="settings:line" /></span></span>}</>;
}

/** Beside something that visitors do not see yet: opens the panel of changes with it on top. `of`: the key of the change, like "entry:<id>"; a heading over
 *  several things gives the keys of all, and has one sign. */
export function NotLive({ of, className = '' }: { of: string | string[]; className?: string }) {
  const t = useT();
  const live = useLiveMaybe();
  const change = live?.changes.find((c) => [of].flat().some((x) => isAbout(c, x)));
  if (!live || !change) return null;
  return <button type="button" className={`not-live ${className}`} onClick={() => live.openPanel(true, change.key)}>{t(change.act === 'added' ? 'state.notLive' : 'state.waits')}</button>;
}

/** Where a page or an article is shown in other languages. Nothing for one that was off from the start: a copy that waits for its translation is meant to be. */
export function useElsewhere(x: { locale: string; status: string; translations?: InLanguage[] } | null): InLanguage[] {
  const { locales } = useSite().info!.settings;
  const wasOn = useRef(false);
  wasOn.current ||= x?.status === 'published';
  return x && wasOn.current ? shownElsewhere(x.translations ?? [], x.locale, locales) : [];
}
/** Beside the switch of something that somebody switched off in one language only: where visitors still see it, and a tick that switches it off there too, with the same Save. */
export function StillShown({ at, is, onChange }: { at: { locale: string }[]; is: Shown; onChange: (is: Shown) => void }) {
  const { t, lang } = useI18n();
  if (is === 'published' || !at.length) return null;
  return <div className="row wrap elsewhere"><span className="row"><Icon name="globe" size={16} /><span>{t('list.still', { languages: at.map((x) => langName(x.locale, lang)) })}</span></span><label className="check"><input type="checkbox" checked={is === 'draftAll'} onChange={(e) => onChange(e.target.checked ? 'draftAll' : 'draft')} />{t('list.offThere')}</label></div>;
}

/** Line drawings for places where nothing is yet, in the manner of the ship's drawings of the brand. */
export function Drawing({ of }: { of: 'calm' | 'harbour' | 'ship' }) {
  if (of === 'ship') {
    return (
      <svg className="drawing" viewBox="0 0 560 330" aria-hidden="true">
        <path className="d-keel" d="M150 232H420C404 262 352 277 304 279L296 318H264L256 279C206 277 168 262 150 232Z" />
        <path className="d-line" d="M118 170C200 188 364 188 454 158L420 232H150ZM132 194C214 208 352 208 440 188M252 178V26M344 176V44M260 38C304 62 326 102 328 152L260 160ZM244 48C206 76 184 116 180 158L244 162ZM352 56C390 82 410 116 414 150L352 160ZM454 158L506 136M344 50L506 136M252 32L132 172" />
      </svg>
    );
  }
  return (
    <svg className="drawing" viewBox="0 0 240 120" aria-hidden="true">
      <path className="d-grid" d="M0 20H240M0 44H240M0 92H240M40 0V120M80 0V120M120 0V120M160 0V120M200 0V120" />
      {of === 'calm' ? <><path className="d-keel" d="M62 68H176C168 82 150 88 132 89L128 108H112L108 89C88 87 70 80 62 68Z" /><path className="d-line" d="M46 48C84 53 146 52 196 42L176 68H62ZM118 48V6M122 10C140 18 150 30 152 43L122 46ZM114 14C98 24 88 36 86 48L114 48Z" /></>
        : <><path className="d-keel" d="M96 68H144V84C144 90 138 94 120 94S96 90 96 84Z" /><path className="d-line" d="M100 68L108 26H132L140 68ZM104 48H136M106 26V16H134V26M120 16V8M134 20L172 12M134 23L172 26M106 20L68 12M106 23L68 26" /></>}
      <path className="d-line" d="M0 68H240" /><path className="d-tick" d="M10 68v5M22 68v5M34 68v5M46 68v9M190 68v5M202 68v5M214 68v9M226 68v5" />
    </svg>
  );
}
