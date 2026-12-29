// The frame of every screen: the menu at the side, the bar at the top, and on a phone the bar at the bottom. `Shell` is the one of a site, with
// its state and the way to the live page; `InstanceShell` the one of the installation, with its websites and people.
import { useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { mainDomain } from '../../../src/core/domain';
import { siteMedia } from '../../../src/core/media';
import { domainOf, liveUrl } from '../lib/address';
import { uncover } from '../lib/focus';
import { langName, upper } from '../lib/langs';
import { useLive } from '../lib/live';
import { navAt, navGroups, type NavItem } from '../lib/nav';
import { SiteCtx, useSession, useSite, useSites } from '../lib/session';
import { href, mayLeave, siteHref, useRoute } from '../lib/router';
import { saveTheme, theme, type Theme } from '../lib/theme';
import { useI18n, useT } from '../i18n';
import { Foot, Icon, LangSelect, Logo, UnderHead, UnsavedIn, useOpenDialog } from '../ui/kit';
import { onDemand, Part } from '../ui/Part';
import { Drop, Face, Pic } from '../ui/parts';
import { ChangesPanel } from './Changes';
import { StateControl } from './State';

const Palette = onDemand(() => import('../screens/Palette'));
const Account = onDemand(() => import('../screens/Account'));

function useNav() {
  const s = useSession();
  const site = useContext(SiteCtx), types = site?.types, sells = !!site?.info?.products;
  return useMemo(() => navGroups(s.can, types, sells), [s, types, sells]);
}

function SiteMark({ size = 36 }: { size?: number }) {
  const { slug, info } = useSite();
  const icon = info?.settings.icon as string | undefined;
  return <span className="site-mark" style={{ width: size, height: size }}>{icon ? <Pic src={siteMedia(icon, slug)} alt="" /> : (info?.settings.name ?? slug).slice(0, 1).toUpperCase()}</span>;
}

/** The site that is open, and the way to another one. */
function SiteSwitch({ className = 'switch' }: { className?: string }) {
  const t = useT();
  const site = useSite();
  const all = useSites();
  const face = <><SiteMark /><span className="switch-t"><b>{site.info?.settings.name ?? site.slug}</b><small>{domainOf(site.info) ?? t('shell.noDomain')}</small></span></>;
  if (!all) return <div className={className}>{face}</div>;
  return (
    <Drop align="start" className={className} onOpen={all.look} label={<>{face}<Icon name="updown" size={16} /></>}>
      {(close) => <>
        <p className="drop-h">{t('shell.sites')}</p>
        {all.sites.map((x) => <a key={x.slug} className="drop-i" href={siteHref(x.slug)} onClick={close}><span className="site-mark small">{x.name.slice(0, 1).toUpperCase()}</span><span className="grow"><b>{x.name}</b><small>{mainDomain(x.domains, x) ?? t('shell.noDomain')}</small></span>{x.slug === site.slug && <Icon name="check" size={16} />}</a>)}
        <hr />
        <a className="drop-i" href={href('sites')} onClick={close}><Icon name="sites" size={17} />{t('shell.allSites')}</a>
      </>}
    </Drop>
  );
}

/** `said`: what the number says to somebody who hears it. */
const MenuLink = ({ to, icon, on, n = 0, said = 'shell.newN', children }: { to: string; icon: string; on: boolean; n?: number; said?: string; children: ReactNode }) => {
  const t = useT();
  return <a className={'m-i' + (on ? ' on' : '')} href={to} aria-current={on ? 'page' : undefined}><Icon name={icon} /><span className="grow">{children}</span>{n > 0 && <span className="count" aria-label={t(said, { n })}>{n}</span>}</a>;
};

/** `only`: these groups; "business" stands for Hours & contact alone, which an owner looks for beside the content on a phone. */
function MenuList({ only }: { only?: string[] }) {
  const t = useT();
  const { slug, types } = useSite();
  const { newRequests, ordersToLook } = useLive();
  const groups = useNav();
  const at = navAt(groups, useRoute().parts.slice(2), types);
  const entry = (n: NavItem) => <MenuLink key={n.id + (n.arg ?? '')} to={siteHref(slug, n.id, n.arg)} icon={n.icon} on={at?.item === n} n={n.count === 'requests' ? newRequests : n.count === 'orders' ? ordersToLook : 0} said={n.count === 'orders' ? 'order.lookN' : undefined}>{n.name ?? t(n.label!)}</MenuLink>;
  const alone = only?.includes('business') && groups.flatMap((g) => g.items).find((x) => x.id === 'business');
  return <>{alone && <div className="m-g">{entry(alone)}</div>}{groups.filter((g) => !only || only.includes(g.id)).map((g) => (
    <div key={g.id} className="m-g" role="group" aria-label={g.id === 'daily' ? undefined : t('group.' + g.id)}>
      {g.id !== 'daily' && <p className="m-h">{t('group.' + g.id)}</p>}
      {g.items.map(entry)}
    </div>
  ))}</>;
}

/** What belongs to the person: account, language, light or dark, sign out. */
function MeMenu({ onAccount }: { onAccount: () => void }) {
  const { t } = useI18n();
  const s = useSession();
  const [look, setLook] = useState(theme);
  return (
    <div className="me-menu">
      <div className="me-h"><Face name={s.me.name} size={40} /><span className="grow"><b>{s.me.name}</b><small>{s.me.email ?? t('role.' + s.me.scopes[0])}</small></span></div>
      <label className="me-r"><span>{t('common.uiLanguage')}</span><LangSelect /></label>
      <div className="me-r"><span>{t('shell.look')}</span><div className="seg" role="group" aria-label={t('shell.look')}>{(['auto', 'light', 'dark'] as Theme[]).map((x) => <button key={x} type="button" className={look === x ? 'on' : ''} aria-pressed={look === x} onClick={() => { saveTheme(x); setLook(x); }}>{t('look.' + x)}</button>)}</div></div>
      <hr />
      {s.me.email && <button type="button" className="drop-i" onClick={onAccount}><Icon name="key" size={17} />{t('account.title')}</button>}
      <button type="button" className="drop-i" onClick={async () => { if (await mayLeave()) s.logout(); }}><Icon name="logout" size={17} />{t('auth.logout')}</button>
    </div>
  );
}

function useSearchKey(open: () => void) {
  const fn = useRef(open);
  fn.current = open;
  useEffect(() => {
    const on = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); fn.current(); } };
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  }, []);
}

interface FrameProps { head: ReactNode; menu: ReactNode; group?: string; title: string; of?: string; actions?: ReactNode; dock: (o: { sheet: string | null; open(id: string): void }) => ReactNode; sheets: Record<string, ReactNode>; children: ReactNode }
function Frame({ head, menu, group, title, of, actions, dock, sheets, children }: FrameProps) {
  const t = useT();
  const s = useSession();
  const ctx = useContext(SiteCtx);
  const route = useRoute();
  const [search, setSearch] = useState(false);
  const [account, setAccount] = useState(false);
  const [sheet, setSheet] = useState<string | null>(null);
  const main = useRef<HTMLElement>(null);
  useSearchKey(() => setSearch((x) => !x));
  useEffect(() => setSheet(null), [route]);
  useEffect(() => { document.title = [title, of, 'Keelzen'].filter(Boolean).join(' · '); }, [title, of]);
  return (
    <div className="shell">
      <a className="skip" href="#main" onClick={(e) => { e.preventDefault(); main.current?.focus(); }}>{t('common.skip')}</a>
      <aside className="menu">
        {head}
        <nav className="m" aria-label={t('nav.label')}>{menu}</nav>
        <Foot version={s.me.version} />
      </aside>
      <div className="col">
        <header className="bar">
          <div className="only-phone grow">{head}</div>
          <p className="crumb">{group && <><span>{group}</span><Icon name="chev" size={14} /></>}<b>{title}</b></p>
          <button type="button" className="btn find" onClick={() => setSearch(true)} aria-label={t('palette.open')}><Icon name="search" size={17} /><span className="find-t">{t('shell.find')}</span><kbd>Ctrl K</kbd></button>
          {actions}
          <div className="no-phone"><Drop className="me-btn" label={<><Face name={s.me.name} size={36} /><span className="vh">{s.me.name}</span></>}>{(close) => <MeMenu onAccount={() => { close(); setAccount(true); }} />}</Drop></div>
        </header>
        <main ref={main} id="main" className="deck" tabIndex={-1} onKeyUp={(e) => { if (e.key === 'Tab') uncover(e.target as Element); }}>{children}</main>
      </div>
      <div className="dock">{dock({ sheet, open: (id) => setSheet((x) => (x === id ? null : id)) })}</div>
      {sheet && <Sheet onClose={() => setSheet(null)}>{sheets[sheet]}{sheet === 'more' && <div className="sheet-me"><MeMenu onAccount={() => { setSheet(null); setAccount(true); }} /></div>}</Sheet>}
      {account && <Part onClose={() => setAccount(false)}><Account onClose={() => setAccount(false)} /></Part>}
      {search && <Part onClose={() => setSearch(false)}><Palette site={ctx?.slug} types={ctx?.types} onClose={() => setSearch(false)} onAccount={s.me.email ? () => setAccount(true) : undefined} /></Part>}
    </div>
  );
}

const Tab = ({ icon, label, on, to, n = 0, onClick }: { icon: string; label: string; on: boolean; to?: string; n?: number; onClick?: () => void }) => {
  const inner = <><span className="t-i"><Icon name={icon} size={22} />{n > 0 && <span className="count">{n}</span>}</span><span>{label}</span></>;
  return to !== undefined ? <a className={'t' + (on ? ' on' : '')} href={to} aria-current={on ? 'page' : undefined}>{inner}</a> : <button type="button" className={'t' + (on ? ' on' : '')} aria-expanded={on} onClick={onClick}>{inner}</button>;
};

export function Shell({ children }: { children: ReactNode }) {
  const t = useT();
  const s = useSession();
  const site = useSite();
  const live = useLive();
  const groups = useNav();
  const parts = useRoute().parts.slice(2);
  const at = navAt(groups, parts, site.types);
  return (
    <>
      <Frame
        head={<SiteSwitch />} menu={<MenuList />} of={site.info?.settings.name}
        group={at && at.group.id !== 'daily' ? t('group.' + at.group.id) : undefined} title={at ? at.item.name ?? t(at.item.label!) : ''}
        actions={<>
          <div className="only-phone"><StateControl at="top" /></div>
          <a className="btn view" href={liveUrl(site.info, live.viewed)} target="_blank" rel="noopener" aria-label={t('shell.view')}><Icon name="ext" size={17} /><span>{t('shell.view')}</span></a>
          <div className="no-phone"><StateControl /></div>
        </>}
        sheets={{ content: <MenuList only={['business', 'content']} />, more: <MenuList only={['shop', 'website', 'manage']} /> }}
        dock={({ sheet, open }) => <>
          {!live.strip && <StateControl at="foot" />}
          <nav className="tabs-b" aria-label={t('nav.label')}>
            <Tab icon="home" label={t('nav.home')} on={!sheet && !parts.length} to={siteHref(site.slug)} />
            {s.can('leads.list') && <Tab icon="inbox" label={t('nav.requests')} on={!sheet && parts[0] === 'leads'} to={siteHref(site.slug, 'leads')} n={live.newRequests} />}
            {groups.some((g) => g.id === 'content') && <Tab icon="edit" label={t('group.content')} on={sheet === 'content' || (!sheet && (at?.group.id === 'content' || parts[0] === 'business'))} onClick={() => open('content')} />}
            <Tab icon="menu" label={t('nav.menu')} on={sheet === 'more' || (!sheet && ['shop', 'website', 'manage'].includes(at?.group.id ?? ''))} onClick={() => open('more')} />
          </nav>
        </>}
      >
        <UnderHead.Provider value={<ContentLang parts={parts} />}>{children}</UnderHead.Provider>
      </Frame>
      {live.panel && <ChangesPanel onClose={() => live.openPanel(false)} />}
    </>
  );
}

/** Screens that show the content of one language, when the site has several. An article is written in one, and says so itself. */
const BY_LANG = new Set(['pages', 'blog', 'items', 'menus', 'seo', 'business', 'settings', 'products']);
function ContentLang({ parts: [screen = '', open] }: { parts: string[] }) {
  const { t, lang } = useI18n();
  const site = useSite();
  const unsaved = useContext(UnsavedIn);
  const all = site.info?.settings.locales ?? [];
  // On a phone the row scrolls. The one that shows is in sight, also when the screen itself went there, like after a step back.
  const row = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = row.current, on = el?.querySelector('.on')?.getBoundingClientRect(), box = el?.getBoundingClientRect();
    if (on && box && (on.left < box.left || on.right > box.right)) el!.scrollLeft += (on.left + on.right - box.left - box.right) / 2;
  }, [site.locale]);
  if (all.length < 2 || !BY_LANG.has(screen) || (screen === 'blog' && open)) return null;
  return <div ref={row} className="picks" role="group" aria-label={t('shell.contentLang')}>{all.map((l) => {
    const on = l === site.locale, waits = !on && unsaved?.includes(l);
    return <button key={l} type="button" className={on ? 'on' : ''} aria-pressed={on} title={waits ? t('sections.unsaved') : undefined} onClick={async () => { if (!on && (unsaved || await mayLeave())) site.setLocale(l); }}>{upper(langName(l, lang), lang)}{waits && <i />}</button>;
  })}</div>;
}

/** The installation: its websites and the people of all of them. */
export function InstanceShell({ children }: { children: ReactNode }) {
  const t = useT();
  const s = useSession();
  const at = useRoute().parts[0] === 'people' && s.can('people.list') ? 'people' : 'sites';
  const items = [['sites', 'sites', 'site.list'], ['people', 'people', 'people.list']].filter(([, , cmd]) => !s.me.site && s.can(cmd!));
  const head = <a className="switch" href={href('sites')}><span className="site-mark" style={{ width: 36, height: 36 }}><Logo /></span><span className="switch-t"><b>Keelzen</b><small>{location.hostname}</small></span></a>;
  const menu = <div className="m-g">{items.map(([id, icon]) => <MenuLink key={id} to={href(id)} icon={icon!} on={at === id}>{t('nav.' + id)}</MenuLink>)}</div>;
  return (
    <Frame head={head} menu={menu} title={t('nav.' + at)} sheets={{ more: menu }} dock={({ sheet, open }) => (
      <nav className="tabs-b" aria-label={t('nav.label')}>
        {items.map(([id, icon]) => <Tab key={id} icon={icon!} label={t('nav.' + id)} on={!sheet && at === id} to={href(id)} />)}
        <Tab icon="menu" label={t('nav.menu')} on={sheet === 'more'} onClick={() => open('more')} />
      </nav>
    )}>{children}</Frame>
  );
}

/** On a phone the parts of the menu come from below, over the page and above the bar with the thumb on it. */
function Sheet({ onClose, children }: { onClose: () => void; children: ReactNode }) {
  const t = useT();
  const ref = useRef<HTMLDialogElement>(null);
  const open = useOpenDialog(ref, onClose);
  return <dialog ref={ref} className="sheet" aria-label={t('nav.label')} onClick={(e) => { if (e.target === ref.current || (e.target as Element).closest('a')) onClose(); }}><div className="sheet-in"><span className="grip" />{open && children}</div></dialog>;
}
