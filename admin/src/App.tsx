// The app: who is in (sign in, or open an invitation), and which screen the address shows. The frame around it is in shell/.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ApiError, api, forgetMe, people, setUnauthorizedHandler, signedInAs, tokenStore, type Me } from './lib/api';
import { Said } from './lib/refused';
import { makeSession, SessionCtx, SiteProvider, useSession, useSite, type Session } from './lib/session';
import { hasUnsaved, href, mayLeave, replaceRoute, siteHref, useRoute } from './lib/router';
import { I18nCtx, initialLang, loadDict, makeFmt, saveLang, tagOf, translate, useT, type I18n } from './i18n';
import { ConfirmProvider, ErrorBox, Icon, Loading, ToastProvider, useAction, useOpenDialog } from './ui/kit';
import { NotThere, onDemand, Part } from './ui/Part';
import { Login } from './screens/Login';
import { Invited } from './screens/Invited';
import { Home } from './screens/Home';
import { LiveProvider } from './lib/live';
import { needFor } from './lib/nav';
import { InstanceShell, Shell } from './shell/Shell';

const Sites = onDemand(() => import('./screens/Sites'));
const Business = onDemand(() => import('./screens/Business'));
const Pages = onDemand(() => import('./screens/Pages'));
const PageEdit = onDemand(() => import('./screens/PageEdit'));
const Blog = onDemand(() => import('./screens/Blog'));
const ArticleEditor = onDemand(() => import('./screens/ArticleEditor'));
const Design = onDemand(() => import('./screens/Design'));
const Media = onDemand(() => import('./screens/Media'));
const Menus = onDemand(() => import('./screens/Menus'));
const Redirects = onDemand(() => import('./screens/Redirects'));
const Seo = onDemand(() => import('./screens/Seo'));
const Lists = onDemand(() => import('./screens/Lists'));
const Records = onDemand(() => import('./screens/Records'));
const Requests = onDemand(() => import('./screens/Requests'));
const Orders = onDemand(() => import('./screens/Orders'));
const Products = onDemand(() => import('./screens/Products'));
const Forms = onDemand(() => import('./screens/Forms'));
const History = onDemand(() => import('./screens/History'));
const People = onDemand(() => import('./screens/People'));
const Agents = onDemand(() => import('./screens/Agents'));
const Settings = onDemand(() => import('./screens/Settings'));

export function App() {
  // `lang` switches only after its table has loaded, so the UI never flashes untranslated keys.
  const [lang, setLangState] = useState('en');
  /** The language that was chosen last, when its table did not come. */
  const [missing, setMissing] = useState<string>();
  const choose = useCallback((id: string) => { setMissing(undefined); void loadDict(id).then(() => setLangState(id), () => setMissing(id)); }, []);
  useEffect(() => { const first = initialLang(); if (first !== 'en') choose(first); }, [choose]);
  const i18n = useMemo<I18n>(() => ({
    lang,
    setLang: (id) => { saveLang(id); choose(id); },
    t: (k, v) => translate(lang, k, v),
    fmt: makeFmt(lang),
  }), [lang, choose]);
  useEffect(() => { document.documentElement.lang = tagOf(lang); }, [lang]);
  return (
    <I18nCtx.Provider value={i18n}>
      <ToastProvider>
        <ConfirmProvider>
          <Part><Gate /></Part>
          {missing && <NotThere onAgain={() => choose(missing)} onClose={() => setMissing(undefined)} />}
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
      setError(new Said(t('auth.ended')));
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
    throw new Said(t('auth.otherSite', { site }));
  };
  if (state === 'checking') return <Loading />;
  if (state === 'login' || !session) return <Login initialError={error} onToken={start} onPassword={async (...typed) => { await people.signIn(...typed); await start(); }} />;
  return (
    <SessionCtx.Provider value={session}>
      <Screens />
      {ended && (
        <Over onClose={async () => { if (await mayLeave()) leave(); }}>
          <Login initialError={new Said(t('auth.again'))} keyFirst={ended === 'token'}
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

function Screens() {
  const s = useSession();
  const route = useRoute();
  const { site: own, target } = s.me;
  const site = route.parts[0] === 's' ? route.parts[1] : undefined;
  // Whoever has access to one website is always there. Everybody else starts on the website of this address or on the only one, and chooses
  // from the list where the address belongs to none of them.
  const to = own ? (site === own ? undefined : siteHref(own)) : route.parts.length ? undefined : target ? siteHref(target) : href('sites');
  useEffect(() => { if (to) replaceRoute(to); }, [to]);
  if (to) return null;
  if (!site) {
    return (
      <InstanceShell>
        <Part>{route.parts[0] === 'people' && s.can('people.list') ? <People /> : <Sites />}</Part>
      </InstanceShell>
    );
  }
  return (
    <SiteProvider key={site} slug={site}>
      <SiteGate><LiveProvider><Shell><SiteRoutes parts={route.parts.slice(2)} query={route.query} /></Shell></LiveProvider></SiteGate>
    </SiteProvider>
  );
}

/** The shell needs the name, the address and the item types of the site. */
function SiteGate({ children }: { children: ReactNode }) {
  const site = useSite();
  if (site.error) return <ErrorBox error={site.error} onRetry={site.reload} />;
  return site.info && site.types ? <>{children}</> : <Loading />;
}

function SiteRoutes({ parts, query }: { parts: string[]; query: URLSearchParams }) {
  const site = useSite();
  const s = useSession();
  const t = useT();
  const [screen = '', a, b, c] = parts;
  let el: ReactNode;
  switch (screen) {
    case '': el = <Home />; break;
    case 'business': el = <Business />; break;
    case 'pages':
      el = !a ? <Pages /> : <PageEdit id={a} section={b === 'sections' ? c : undefined} />;
      break;
    case 'blog':
      el = a === 'new' || (a === 'edit' && b) ? <ArticleEditor id={a === 'edit' ? b : undefined} type={query.get('type') ?? undefined} /> : <Blog type={query.get('type') ?? undefined} />;
      break;
    case 'design': el = <Design />; break;
    case 'media': el = <Media />; break;
    case 'menus': el = <Menus />; break;
    case 'redirects': el = <Redirects />; break;
    case 'seo': el = <Seo />; break;
    case 'items': { const type = site.types?.find((x) => x.id === a); el = !type ? <Lists /> : type.kind === 'article' ? <Blog type={type.id} /> : <Records key={type.id + site.locale} type={type} />; break; }
    case 'leads': el = <Requests id={a} />; break;
    case 'orders': el = <Orders id={a} sub={b} />; break;
    case 'products': el = <Products id={a} />; break;
    case 'forms': el = <Forms />; break;
    case 'publish': case 'history': el = <History />; break;
    case 'people': el = <People site={site.slug} />; break;
    case 'agents': el = <Agents />; break;
    case 'settings': el = <Settings />; break;
    default: el = <ErrorBox error={new Said(t('common.notFound'))} />;
  }
  // The menu leaves out what somebody may not change; an address of it, from a link or a bookmark, still shows it, and says who can.
  const need = needFor(screen);
  const command = need && !s.can(need) ? s.commands.get(need) : undefined;
  return <>{command && <p className="note"><Icon name="eye" /><span>{t('shell.readOnly', { role: t('role.' + command.scope) })}</span></p>}<Part key={site.epoch}>{el}</Part></>;
}
