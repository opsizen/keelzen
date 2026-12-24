// App shell: login gate (sign in, or open an invitation), header (site, content language, UI language, who am I), side navigation, routes,
// command palette.
import { lazy, Suspense, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ApiError, api, forgetMe, people, setUnauthorizedHandler, signedInAs, tokenStore, type Me } from './lib/api';
import { makeSession, SessionCtx, SiteCtx, SiteProvider, useSession, useSite, type Session } from './lib/session';
import { go, hasUnsaved, href, mayLeave, replaceRoute, siteHref, useRoute } from './lib/router';
import { I18nCtx, LANGS, initialLang, loadDict, makeFmt, saveLang, translate, useI18n, useT, type I18n } from './i18n';
import { ConfirmProvider, ErrorBox, Foot, Icon, Loading, Logo, ToastProvider, useAction, useLoad, useOpenDialog } from './ui/kit';
import { Login } from './screens/Login';
import { Invited } from './screens/Invited';
import { Dashboard } from './screens/Dashboard';
import { navItems } from './lib/nav';

const Sites = lazy(() => import('./screens/Sites'));
const Business = lazy(() => import('./screens/Business'));
const Pages = lazy(() => import('./screens/Pages'));
const PageEdit = lazy(() => import('./screens/PageEdit'));
const SectionEditor = lazy(() => import('./screens/SectionEditor'));
const Blog = lazy(() => import('./screens/Blog'));
const ArticleEditor = lazy(() => import('./screens/ArticleEditor'));
const Design = lazy(() => import('./screens/Design'));
const Media = lazy(() => import('./screens/Media'));
const Menus = lazy(() => import('./screens/Menus'));
const Redirects = lazy(() => import('./screens/Redirects'));
const Seo = lazy(() => import('./screens/Seo'));
const Items = lazy(() => import('./screens/Items'));
const Leads = lazy(() => import('./screens/Leads'));
const Publish = lazy(() => import('./screens/Publish'));
const People = lazy(() => import('./screens/People'));
const Account = lazy(() => import('./screens/Account'));
const Agents = lazy(() => import('./screens/Agents'));
const Settings = lazy(() => import('./screens/Settings'));
const Palette = lazy(() => import('./screens/Palette'));


export function App() {
  // `lang` switches only after its table has loaded, so the UI never flashes untranslated keys.
  const [lang, setLangState] = useState('en');
  const choose = useCallback((id: string) => { void loadDict(id).then(() => setLangState(id)); }, []);
  useEffect(() => { const first = initialLang(); if (first !== 'en') choose(first); }, [choose]);
  const i18n = useMemo<I18n>(() => ({
    lang,
    setLang: (id) => { saveLang(id); choose(id); },
    t: (k, v) => translate(lang, k, v),
    fmt: makeFmt(lang),
  }), [lang, choose]);
  useEffect(() => { document.documentElement.lang = lang; }, [lang]);
  return (
    <I18nCtx.Provider value={i18n}>
      <ToastProvider>
        <ConfirmProvider>
          <Gate />
        </ConfirmProvider>
      </ToastProvider>
    </I18nCtx.Provider>
  );
}

function Gate() {
  const [session, setSession] = useState<Session | null>(null);
  const [state, setState] = useState<'checking' | 'login' | 'ready'>(() => (signedInAs() ? 'checking' : 'login'));
  const [error, setError] = useState<unknown>();
  /** The access ended while a form had unsaved text, and was that of a person or a token. The screen stays, and the sign-in lies over it. */
  const [ended, setEnded] = useState<ReturnType<typeof signedInAs>>(null);
  const route = useRoute();
  const run = useAction();
  const t = useT();
  const leave = useCallback(() => { forgetMe(); setSession(null); setEnded(null); setState('login'); }, []);
  const logout = useCallback(() => void run(async () => { await people.signOut(); leave(); }, ''), [run, leave]);
  /** Whoever is signed in now, or comes with a token. */
  const start = useCallback(async (token?: string, remember?: boolean) => {
    const [me, cmds] = await Promise.all([api.whoami(token), api.commands(token)]);
    if (token && remember !== undefined) tokenStore.set(token, remember);
    setError(undefined);
    setSession(makeSession(me as Me, cmds.commands, logout));
    setEnded(null);
    setState('ready');
  }, [logout]);
  useEffect(() => {
    // Whoever was in and is refused now: the session or token ended, or somebody signed in as another person in this browser.
    setUnauthorizedHandler(() => {
      if (hasUnsaved()) { setEnded(signedInAs()); return forgetMe(); }
      setError(new ApiError({ code: 'unauthorized', message: t('auth.ended') }, 401));
      leave();
    });
  }, [leave, t]);
  useEffect(() => {
    if (signedInAs()) start().catch((e) => { if (!(e instanceof ApiError && e.status === 401)) setError(e); leave(); });
  }, [start, leave]);
  const [first, secret] = route.parts;
  if (first === 'invite') {
    // The link stays in the address until it is used, so that it still works after a reload.
    return <Invited key={secret} secret={secret ?? ''} onSignIn={() => replaceRoute(href())} onAccept={async (password, remember) => {
      await people.accept(secret ?? '', password, remember);
      setSession(null);
      setState('checking');
      replaceRoute(href());
      await start().catch((e) => { setError(e); leave(); });
    }} />;
  }
  /** Signed in again, over unsaved text. Access to another site would open that one in place of the text. */
  const sameSite = async (token?: string) => {
    const { site } = await api.whoami(token);
    if (!site || site === route.parts[1]) return;
    if (!token) await people.signOut();
    throw new ApiError({ code: 'other_site', message: t('auth.otherSite', { site }) });
  };
  if (state === 'checking') return <Loading />;
  if (state === 'login' || !session) return <Login initialError={error} onToken={start} onPassword={async (...typed) => { await people.signIn(...typed); await start(); }} />;
  return (
    <SessionCtx.Provider value={session}>
      <Shell />
      {ended && (
        <Over onClose={async () => { if (await mayLeave()) leave(); }}>
          <Login initialError={new Error(t('auth.again'))} keyFirst={ended === 'token'}
            onToken={async (token, remember) => { await sameSite(token); await start(token, remember); }}
            onPassword={async (...typed) => { await people.signIn(...typed); await sameSite(); await start(); }} />
        </Over>
      )}
    </SessionCtx.Provider>
  );
}

/** A whole page over the one that is open. */
function Over({ onClose, children }: { onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const open = useOpenDialog(ref, onClose);
  const t = useT();
  return <dialog ref={ref} className="over" aria-label={t('auth.title')}>{open && children}</dialog>;
}

function Shell() {
  const s = useSession();
  const route = useRoute();
  const t = useT();
  const instanceAdmin = !s.me.site && s.can('site.list');
  // Default route: a site-bound token goes to its site, an instance admin to the site list.
  useEffect(() => {
    if (route.parts.length === 0) go(s.me.site ? siteHref(s.me.site) : href('sites'));
  }, [route.parts.length, s.me.site]);
  const site = route.parts[0] === 's' ? route.parts[1] : undefined;
  if (route.parts[0] === 'sites' || !site) {
    return (
      <Frame site={undefined} instanceAdmin={instanceAdmin}>
        <Suspense fallback={<Loading />}>{route.parts[0] === 'people' && s.can('people.list') ? <People /> : instanceAdmin ? <Sites /> : <ErrorBox error={new Error(t('sites.noAccess'))} />}</Suspense>
      </Frame>
    );
  }
  if (s.me.site && s.me.site !== site) {
    go(siteHref(s.me.site));
    return null;
  }
  return (
    <SiteProvider key={site} slug={site}>
      <Frame site={site} instanceAdmin={instanceAdmin}>
        <SiteRoutes parts={route.parts.slice(2)} query={route.query} />
      </Frame>
    </SiteProvider>
  );
}

function SiteRoutes({ parts, query }: { parts: string[]; query: URLSearchParams }) {
  const site = useSite();
  if (site.error) return <ErrorBox error={site.error} onRetry={site.reload} />;
  if (!site.info) return <Loading />;
  const [screen = '', a, b, c] = parts;
  let el: ReactNode;
  switch (screen) {
    case '': el = <Dashboard />; break;
    case 'business': el = <Business />; break;
    case 'pages':
      el = !a ? <Pages /> : b === 'sections' && c ? <SectionEditor pageId={a} sectionId={c} /> : <PageEdit id={a} />;
      break;
    case 'blog':
      el = a === 'new' || (a === 'edit' && b) ? <ArticleEditor id={a === 'edit' ? b : undefined} type={query.get('type') ?? undefined} /> : <Blog type={query.get('type') ?? undefined} />;
      break;
    case 'design': el = <Design />; break;
    case 'media': el = <Media />; break;
    case 'menus': el = <Menus />; break;
    case 'redirects': el = <Redirects />; break;
    case 'seo': el = <Seo />; break;
    case 'items': el = <Items type={a} />; break;
    case 'leads': el = <Leads form={query.get('form') ?? undefined} />; break;
    case 'publish': el = <Publish />; break;
    case 'people': el = <People site={site.slug} />; break;
    case 'agents': el = <Agents />; break;
    case 'settings': el = <Settings />; break;
    default: el = <ErrorBox error={new Error('Not found')} />;
  }
  return <Suspense fallback={<Loading />}>{el}</Suspense>;
}

function Frame({ site, instanceAdmin, children }: { site: string | undefined; instanceAdmin: boolean; children: ReactNode }) {
  const s = useSession();
  const { t, lang, setLang } = useI18n();
  const route = useRoute();
  const types = useContext(SiteCtx)?.types;
  const [menuOpen, setMenuOpen] = useState(false);
  const [palette, setPalette] = useState(false);
  const [account, setAccount] = useState(false);
  const main = useRef<HTMLElement>(null);
  useEffect(() => setMenuOpen(false), [route]);
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setPalette((x) => !x); }
    };
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  }, []);
  const screen = site ? route.parts[2] ?? '' : route.parts[0] === 'people' ? 'people' : 'sites';
  const me = (
    <>
      <span className="avatar" aria-hidden="true">{s.me.name.slice(0, 1).toUpperCase()}</span>
      <span className="hide-sm"><b>{s.me.name}</b><small>{s.me.email ? t('role.' + s.me.scopes[0]) : s.me.scopes.join(', ')}{s.me.site ? ` · ${s.me.site}` : ''}</small></span>
    </>
  );
  return (
    <div className="app">
      <a className="skip" href="#main" onClick={(e) => { e.preventDefault(); main.current?.focus(); }}>{t('common.skip')}</a>
      <header className="top">
        <button type="button" className="burger" aria-label={t('nav.menu')} aria-expanded={menuOpen} onClick={() => setMenuOpen((x) => !x)}><Icon name="menu" /></button>
        <a className="brand" aria-label="Keelzen" href={site ? siteHref(site) : href('sites')}><Logo /><span className="hide-sm">Keelzen</span></a>
        {site && <SiteSwitch site={site} instanceAdmin={instanceAdmin} />}
        {site && <ContentLocale />}
        <div className="grow" />
        <button type="button" className="search-btn" onClick={() => setPalette(true)} aria-label={t('palette.open')}>
          <Icon name="search" size={16} /><span className="hide-sm">{t('palette.open')}</span><kbd className="hide-sm">Ctrl K</kbd>
        </button>
        <label className="lang hide-sm" title={t('common.uiLanguage')}>
          <Icon name="globe" size={16} />
          <select aria-label={t('common.uiLanguage')} value={lang} onChange={(e) => setLang(e.target.value)}>
            {LANGS.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
          </select>
        </label>
        <div className="who" title={`${s.me.name} · ${s.me.scopes.join(', ')}`}>
          {s.me.email ? <button type="button" className="me" onClick={() => setAccount(true)} aria-label={t('account.open', { name: s.me.name })}>{me}</button> : me}
          <button type="button" className="icon-btn" onClick={async () => { if (await mayLeave()) s.logout(); }} aria-label={t('auth.logout')} title={t('auth.logout')}><Icon name="logout" size={17} /></button>
        </div>
      </header>
      <div className="body">
        {/* side-col paints the sidebar column down the whole page; the nav inside stays in view (sticky, own scroll). */}
        <div className="side-col">
          <nav className={'side' + (menuOpen ? ' open' : '')} aria-label={t('nav.label')}>
            {instanceAdmin && <a className={'nav' + (screen === 'sites' ? ' on' : '')} href={href('sites')}><Icon name="sites" />{t('nav.sites')}</a>}
            {!site && s.can('people.list') && <a className={'nav' + (screen === 'people' ? ' on' : '')} href={href('people')}><Icon name="people" />{t('nav.people')}</a>}
            {site && navItems(s.can, types).map((n) => (
              <a key={n.id} className={'nav' + (screen === n.id ? ' on' : '')} href={siteHref(site, n.id)} aria-current={screen === n.id ? 'page' : undefined}>
                <Icon name={n.icon} />{t('nav.' + (n.id || 'dashboard'))}
              </a>
            ))}
            <div className="side-foot">
              <label className="lang side-lang">
                <Icon name="globe" size={16} />
                <select aria-label={t('common.uiLanguage')} value={lang} onChange={(e) => setLang(e.target.value)}>
                  {LANGS.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
                </select>
              </label>
              Keelzen {s.me.version ?? ''}
            </div>
          </nav>
        </div>
        <main ref={main} id="main" className="main" tabIndex={-1}>
          <div className="content">{children}</div>
          <Foot />
        </main>
      </div>
      {account && <Suspense fallback={null}><Account onClose={() => setAccount(false)} /></Suspense>}
      {palette && <Suspense fallback={null}><Palette site={site} types={types} onClose={() => setPalette(false)} /></Suspense>}
    </div>
  );
}

function SiteSwitch({ site, instanceAdmin }: { site: string; instanceAdmin: boolean }) {
  const t = useT();
  const s = useSite();
  const sites = useLoad(() => (instanceAdmin ? api.call<{ sites: { slug: string; name: string }[] }>('site.list') : Promise.resolve({ sites: [] })), [instanceAdmin]);
  const list = sites.data?.sites ?? [];
  if (list.length < 2) return <span className="site-name" title={site}>{s.info?.settings.name ?? site}</span>;
  return (
    <select className="site-sel" aria-label={t('nav.site')} value={site} onChange={(e) => go(siteHref(e.target.value))}>
      {list.map((x) => <option key={x.slug} value={x.slug}>{x.name}</option>)}
    </select>
  );
}

function ContentLocale() {
  const t = useT();
  const s = useSite();
  const locales = s.info?.settings.locales ?? [];
  if (locales.length < 2) return null;
  return (
    <label className="cl" title={t('common.contentLanguage')}>
      <span className="hide-sm">{t('common.contentLanguage')}</span>
      <select aria-label={t('common.contentLanguage')} value={s.locale} onChange={(e) => s.setLocale(e.target.value)}>
        {locales.map((l) => <option key={l} value={l}>{l.toUpperCase()}</option>)}
      </select>
    </label>
  );
}

