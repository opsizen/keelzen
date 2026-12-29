// Home: the site itself with what is not live yet under the line of the water, the requests that wait, what this person changes most, and what
// happened lately. A new site shows its first steps instead.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Entry } from './shared';
import { siteMedia } from '../../../src/core/media';
import { domainOf, liveUrl } from '../lib/address';
import { useSiteFmt, useToday } from '../lib/fmt';
import { spotsOf } from '../lib/issues';
import { useLive } from '../lib/live';
import { changesOf, madeBy, sayTold, stories, tell, type Kind, type Revision, type Told } from '../lib/log';
import { listIcon } from '../lib/nav';
import { whatOf, type Lead } from '../lib/request';
import { siteHref } from '../lib/router';
import { useFresh, useSession, useSite } from '../lib/session';
import { moneyIn, type Order } from '../lib/shop';
import { sameWho, type Who } from '../lib/who';
import { useI18n, useT } from '../i18n';
import { useNotes } from '../ui/Issues';
import { ErrorBox, Icon, useLoad } from '../ui/kit';
import { OrderTags } from '../ui/Shop';
import { Drawing, Face, SitePicture, Tile, Today, useSaid, useWho } from '../ui/parts';
import { Say } from '../ui/Say';
import './Home.css';

export function Home() {
  const live = useLive();
  const { look } = live;
  useEffect(() => look(), [look]);
  if (live.failed) return <ErrorBox error={live.failed} onRetry={() => void live.reload()} />;
  if (!live.pending) return <div className="home"><div className="home-wait" aria-busy="true" /></div>;
  return <div className="home">{live.live ? <><Harbour /><div className="stack home-a"><Waiting /><Orders /><Lately /></div><div className="stack home-b"><Often /><Better /></div></> : <Steps />}</div>;
}

const HANDS = ['pointerdown', 'keydown', 'wheel'] as const;
/** True as soon as the browser has nothing to do and nobody has pressed a key or a button for `quiet` ms. */
function useIdle(quiet: number, when = true): boolean {
  const [idle, setIdle] = useState(false);
  useEffect(() => {
    if (idle || !when) return;
    let timer = 0, call = 0;
    const cancel = () => { clearTimeout(timer); if (call) cancelIdleCallback(call); call = 0; };
    const wait = () => { cancel(); timer = window.setTimeout(() => { if (typeof requestIdleCallback === 'function') call = requestIdleCallback(() => setIdle(true), { timeout: 2000 }); else setIdle(true); }, quiet); };
    if (quiet) for (const x of HANDS) window.addEventListener(x, wait, { passive: true });
    wait();
    return () => { cancel(); for (const x of HANDS) window.removeEventListener(x, wait); };
  }, [idle, when, quiet]);
  return idle;
}

/** The site above the line, its changes below. */
function Harbour() {
  const t = useT();
  const s = useSession();
  const site = useSite();
  const { changes, live, openPanel, setStrip } = useLive();
  const fmt = useSiteFmt();
  const said = useSaid();
  const today = useToday();
  const n = changes.length;
  // Each frame runs the page with all of its scripts, and a click has to be answered all the same. So the first waits until this screen stands, and
  // the second until nobody has pressed anything for a while. A small window has only the first.
  const [ready, setReady] = useState(false), [second, setSecond] = useState(false);
  const wide = useIdle(0), phone = useIdle(2000, ready && window.innerWidth >= 1100);
  // While the strip is in sight, the bar of a phone does not say the same again.
  const strip = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    if (!n || typeof IntersectionObserver === 'undefined') return;
    setStrip(true);
    const seen = new IntersectionObserver(([x]) => setStrip(x!.isIntersecting), { rootMargin: '0px 0px -80px' });
    seen.observe(strip.current!);
    return () => { seen.disconnect(); setStrip(false); };
  }, [n > 0, setStrip]);
  return (
    <section className={'harbour' + (n ? ' waits' : '')}>
      <div className="chart above">
        <div className="harbour-t">
          <h1>{site.info!.settings.name}</h1>
          <p className="harbour-s">{today && <Today of={today} />}<span className="row"><Icon name="globe" size={16} />{domainOf(site.info) ?? t('shell.noDomain')}</span></p>
          {s.can('pages.update') && <a className="btn paper" href={siteHref(site.slug, 'pages')}><Icon name="edit" size={17} />{t('home.editPages')}</a>}
        </div>
        <a className="frames" href={liveUrl(site.info)} target="_blank" rel="noopener" aria-label={t('shell.view')}>
          <span className="frame">{wide && <SitePicture ratio={1.62} version={live?.id} as="live" onReady={() => setReady(true)} />}</span>
          {phone && <span className={'frame phone' + (second ? ' on' : '')}><SitePicture width={390} ratio={0.62} version={live?.id} as="live" onReady={() => setSecond(true)} /></span>}
          <span className="row frames-go"><Icon name="ext" size={16} />{t('shell.view')}</span>
        </a>
      </div>
      <div className="water" aria-hidden="true" />
      {n > 0 ? (
        <button ref={strip} type="button" className="below" onClick={() => openPanel(true)}>
          <span className="faces">{stories(changes).slice(0, 4).map((x, i) => <Face key={i} who={x.who} size={34} />)}</span>
          <span className="below-t"><b>{t('state.changes', { n })}</b><span><Lines of={tell(changes)} max={3} /></span></span>
          <span className="btn paper">{t(s.can('publish') ? 'home.look' : 'home.see')}<Icon name="chev" size={16} /></span>
        </button>
      ) : <div className="below calm"><span className="ok-dot"><Icon name="check" size={14} /></span><b>{t('state.live')}</b><span>{live && said('panel.last', live.who, { when: fmt.relative(live.createdAt) })}</span></div>}
    </section>
  );
}

/** What was done, line by line, and how many lines there are besides. */
function Lines({ of, max }: { of: Told[]; max: number }) {
  const t = useT();
  return <>{of.slice(0, max).map((x, i) => <span key={i} className="told">{sayTold(t, x)}</span>)}{of.length > max && <span className="told sub">{t('log.more', { n: of.length - max })}</span>}</>;
}

function Waiting() {
  const t = useT();
  const s = useSession();
  const site = useSite();
  const fmt = useSiteFmt();
  const { newRequests } = useLive();
  const load = useLoad(() => (s.can('leads.list') ? site.call<{ leads: Lead[] }>('leads.list', { status: 'new', limit: 4 }) : Promise.resolve({ leads: [] })), [site.slug, newRequests]);
  if (!s.can('leads.list')) return null;
  const list = load.data?.leads ?? [];
  return (
    <section className="box waiting">
      <header className="box-h"><h2>{t('nav.requests')}</h2>{newRequests > 0 && <span className="count">{t('shell.newN', { n: newRequests })}</span>}<a className="more" href={siteHref(site.slug, 'leads')}>{t('home.all')}</a></header>
      {load.data && !list.length ? <div className="nothing"><Drawing of="harbour" /><p>{t('home.noRequests')}</p></div> : (
        <ul className="reqs">{list.map((l) => {
          const w = whatOf(l, fmt);
          return (
            <li key={l.id}><a className="row grow" href={siteHref(site.slug, 'leads', l.id)}><Face name={w.name} size={38} /><span className="grow"><b>{w.name}</b><span className="wish-l">{w.what && <span>{w.what}</span>}{w.when && <span>{w.when}</span>}</span></span><time>{fmt.relative(l.createdAt)}</time></a>
              {w.phone && <a className="icon-btn round" href={`tel:${w.phone.replace(/[^+\d]/g, '')}`} aria-label={t('req.callName', { name: w.name })} title={w.phone}><Icon name="call" size={17} /></a>}</li>
          );
        })}</ul>
      )}
    </section>
  );
}

/** On a website that sells: the orders that somebody has to look at, then the latest ones that were paid. */
function Orders() {
  const { t, lang } = useI18n();
  const s = useSession();
  const site = useSite();
  const fmt = useSiteFmt();
  const { ordersToLook } = useLive();
  const shows = !!site.info!.products && s.can('orders.list');
  const load = useLoad(async () => {
    const read = (input: Record<string, unknown>) => site.call<{ orders: Order[] }>('orders.list', { ...input, limit: 4 }).then((r) => r.orders);
    return shows ? (await Promise.all([read({ look: true }), read({ look: false, status: 'paid' })])).flat().slice(0, 4) : [];
  }, [site.slug, shows, ordersToLook]);
  useFresh(load.reload);
  if (!shows) return null;
  return (
    <section className="box waiting">
      <header className="box-h"><h2>{t('nav.orders')}</h2>{ordersToLook > 0 && <span className="count">{t('order.lookN', { n: ordersToLook })}</span>}<a className="more" href={siteHref(site.slug, 'orders')}>{t('home.all')}</a></header>
      {load.data && !load.data.length ? <div className="nothing"><Drawing of="harbour" /><p>{t('order.none')}</p></div> : (
        <ul className="reqs">{load.data?.map((x) => (
          <li key={x.id}><a className="row grow" href={siteHref(site.slug, 'orders', x.id)}><Face name={x.email} size={38} /><span className="grow"><b className="wrap-any">{x.email}</b><span className="wish-l"><span>{t('order.nr', { nr: String(x.number) })}</span><span>{moneyIn(lang, x.amount, x.currency)}</span></span></span><OrderTags of={x} /><time>{fmt.relative(x.paidAt ?? x.createdAt)}</time></a></li>
        ))}</ul>
      )}
    </section>
  );
}

/** What visitors can see of a list: an entry that is switched off is no price and no article of the website. */
const shown = (list: Entry[] = []) => list.filter((e) => e.status === 'published');

/** `fact`: only once it is known. */
interface Way { key: string; to: string[]; kind: Kind; icon?: string; name: string; fact?: string; picture?: string }
/** What this person saved most often comes first; without a history, what a business changes most. */
function Often() {
  const t = useT();
  const s = useSession();
  const site = useSite();
  const fmt = useSiteFmt();
  const { revisions } = useLive();
  const today = useToday();
  const types = site.types ?? [];
  const lists = types.filter((x) => !x.kind).slice(0, 4);
  const article = types.find((x) => x.kind === 'article');
  const data = useLoad(async () => {
    const list = (type: string) => site.call<{ entries: Entry[] }>('entries.list', { type, locale: site.locale, limit: 1000 }).then((r) => r.entries, () => undefined);
    return Object.fromEntries(await Promise.all([...lists, ...(article ? [article] : [])].map(async (x) => [x.id, await list(x.id)] as const)));
  }, [site.slug, types.length]);
  const ways = useMemo<Way[]>(() => {
    const out: Way[] = [];
    for (const x of lists) {
      const all = data.data?.[x.id];
      const money = x.fields.find((f) => f.type === 'money');
      const image = x.fields.find((f) => f.type === 'image');
      const prices = money ? shown(all).map((e) => e.fields[money.name]).filter((v): v is number => typeof v === 'number') : [];
      const [low, high] = [Math.min(...prices), Math.max(...prices)];
      const picture = image && all?.map((e) => e.fields[image.name]).find((v): v is string => typeof v === 'string');
      out.push({ key: x.id, to: ['items', x.id], kind: 'item', icon: listIcon(x), name: x.name, picture: picture && siteMedia(picture, site.slug), fact: !all ? undefined : !prices.length ? t('home.records', { n: all.length }) : t(low < high ? 'home.prices' : 'home.price', { n: prices.length, from: fmt.money(low), to: fmt.money(high) }) });
    }
    if (s.can('site.update')) out.push({ key: 'settings', to: ['business'], kind: 'site', icon: 'clock', name: t('nav.business'), fact: today?.hours ?? t('home.noHours') });
    if (article) {
      const all = data.data?.[article.id], live = shown(all), drafts = all && all.length - live.length;
      const last = live.sort((a, b) => (b.date ?? '').localeCompare(a.date ?? ''))[0];
      const cover = last && Object.values(last.fields).find((v): v is string => typeof v === 'string' && v.startsWith('/media/'));
      out.push({ key: article.id, to: ['blog', 'new'], kind: 'article', name: t('home.write'), picture: cover && siteMedia(cover, site.slug), fact: !all ? undefined : last?.date ? t('home.lastArticle', { when: fmt.day(last.date.slice(0, 10)) }) : drafts ? t('common.pair', { label: t('blog.state.draft'), value: drafts }) : t('home.firstArticle') });
    }
    const mine = new Map<string, number>();
    for (const r of revisions) if (r.who?.id === s.me.id) { const k = r.entity === 'entry' ? String((() => { try { return JSON.parse(r.after ?? r.before ?? '{}').type; } catch { return ''; } })()) : r.entity; mine.set(k, (mine.get(k) ?? 0) + 1); }
    return out.sort((a, b) => (mine.get(b.key) ?? 0) - (mine.get(a.key) ?? 0));
  }, [data.data, types, today?.hours, revisions]);
  return (
    <section className="box often">
      <header className="box-h"><h2>{t('home.often')}</h2></header>
      <div className="ways">{ways.slice(0, 4).map((w) => (
        <a key={w.key} className="way" href={siteHref(site.slug, ...w.to)}>{w.picture ? <span className="thumb way-p"><img src={w.picture} alt="" loading="lazy" /></span> : <Tile kind={w.kind} icon={w.icon} size={44} />}<span className="grow"><b>{w.name}</b><span>{w.fact ?? '\u00a0'}</span></span><Icon name="chev" size={16} /></a>
      ))}</div>
    </section>
  );
}

/** What happened on the site by day: who, in whole sentences, and whether visitors see it already. */
export function useDays() {
  const { revisions, snapshots, changes, live, deeds } = useLive();
  const { types } = useSite();
  return useMemo(() => {
    const items: { who?: Who; at: string; told: Told[]; waits: boolean }[] = stories(changes).map((x) => ({ who: x.who, at: x.at ?? '', told: x.told, waits: true }));
    for (const x of snapshots.slice(0, 6)) items.push({ who: x.who, at: x.createdAt, told: [{ k: x.id === snapshots.at(-1)!.id ? 'log.firstPublish' : 'log.published', v: {}, kind: 'site' }], waits: false });
    // Work that is live already, by the same person within one day.
    const old = new Map<string, Revision[]>();
    for (const r of revisions) if (live && r.at <= live.createdAt && r.by?.kind !== 'cli' && r.actor !== 'cli') { const k = (r.who?.id ?? r.actor) + r.at.slice(0, 10); old.set(k, [...(old.get(k) ?? []), r]); }
    for (const revs of [...old.values()].slice(0, 6)) {
      const told = tell(changesOf(madeBy(revs), revs, undefined, types, revisions));
      if (told.length) items.push({ who: revs[0]!.who, at: revs[0]!.at, told, waits: false });
    }
    for (const x of deeds) items.push({ who: x.who, at: x.at, told: [{ k: x.k, v: {}, kind: 'site' }], waits: false });
    items.sort((a, b) => b.at.localeCompare(a.at));
    // What one person did within an hour is one thing: "changed a price" and "published the website".
    const out: typeof items = [];
    for (const x of items) {
      const last = out.at(-1);
      if (last && sameWho(last.who, x.who) && last.waits === x.waits && Date.parse(last.at) - Date.parse(x.at) < 3600_000) last.told = [...last.told, ...x.told.filter((a) => !last.told.some((b) => b.k === a.k && b.v.type === a.v.type && b.v.title === a.v.title && b.what === a.what))];
      else out.push({ ...x });
    }
    return out;
  }, [revisions, snapshots, changes, live, deeds, types]);
}

export function Lately() {
  const t = useT();
  const s = useSession();
  const site = useSite();
  const fmt = useSiteFmt();
  const who = useWho();
  const { openPanel } = useLive();
  const days = useDays();
  if (!s.can('history.list')) return null;
  return (
    <section className="box lately">
      <header className="box-h"><h2>{t('home.lately')}</h2><a className="more" href={siteHref(site.slug, 'history')}>{t('home.all')}</a></header>
      <ol className="rows">{days.slice(0, 5).map((d, i) => (
        <li key={i}><Face who={d.who} size={34} /><div className="grow"><p className="row wrap who-l"><b>{who(d.who)}</b><time title={fmt.date(d.at)}>{fmt.relative(d.at)}</time></p><Lines of={d.told} max={4} /></div>
          {d.waits && <button type="button" className="not-live" onClick={() => openPanel(true)}>{t('state.notLive')}</button>}</li>
      ))}</ol>
    </section>
  );
}

/** Notes of the check: how many there are of a usual kind, in words that say what it is good for, and of the others the first one with its place:
    a button that no visitor sees before anything else. */
const KNOWN = ['share_image_missing', 'description_missing', 'img_no_alt', 'title_long'];
export function Better() {
  const t = useT();
  const s = useSession();
  const site = useSite();
  const { warnings } = useLive();
  const notes = useNotes(warnings), known = notes.filter((x) => KNOWN.includes(x.code)), rest = notes.filter((x) => !KNOWN.includes(x.code)), first = rest.find((x) => x.code === 'button_language') ?? rest[0];
  if (!s.can('pages.update') || !notes.length) return null;
  const seo = siteHref(site.slug, 'seo'), more = spotsOf(rest) - 1;
  const line = (key: string, icon: string, title: string | undefined, text: ReactNode, to?: string) => <li key={key}><Tile kind={icon === 'image' ? 'media' : 'page'} icon={icon} size={34} /><div className="grow">{title && <b>{title}</b>}{text}</div>{to && <a className="btn sm" href={to}>{t('home.fix')}</a>}</li>;
  return (
    <section className="box better">
      <header className="box-h"><h2>{t('home.better')}</h2></header>
      <ul className="rows">
        {known.map((x) => line(x.code, x.code === 'share_image_missing' ? 'image' : 'search', t(`better.${x.code}`, { n: warnings.filter((w) => w.code === x.code).length }), <p>{x.text}</p>, x.code === 'img_no_alt' ? x.places[0]?.to : seo))}
        {first && line('rest', 'info', first.places[0]?.name, <p>{first.text}{more > 0 && <> <a href={seo}>{t('log.more', { n: more })}</a></>}</p>, first.places[0]?.to)}
      </ul>
    </section>
  );
}

/** The first steps of a new site. */
function Steps() {
  const t = useT();
  const s = useSession();
  const site = useSite();
  const { openPanel, revisions } = useLive();
  const st = site.info!.settings as Record<string, any>;
  const steps: { k: string; done: boolean; to?: string[]; act?: () => void }[] = [
    { k: 'business', done: !!st.business?.hours?.length && !!st.business?.phone, to: ['business'] },
    { k: 'look', done: !!st.icon || !!st.logo?.src, to: ['design'] },
    { k: 'pages', done: revisions.some((r) => r.change === 'update' && (r.entity === 'page' || r.entity === 'section')), to: ['pages'] },
    ...(s.can('auth.tokens.create') ? [{ k: 'assistant', done: revisions.some((r) => r.who?.bot), to: ['agents'] }] : []),
    { k: 'publish', done: false, act: () => openPanel(true) },
    ...(s.can('site.domains.add') ? [{ k: 'domain', done: site.info!.domains.length > 0, to: ['settings'] }] : []),
  ];
  const n = steps.filter((x) => x.done).length;
  const next = steps.find((x) => !x.done);
  return (
    <section className="harbour">
      <div className="chart above">
        <div className="harbour-t"><h1>{st.name}</h1><p className="harbour-s">{t('steps.sub')}</p>
          <ol className="steps-l">{steps.map((x) => <li key={x.k} className={'row' + (x.done ? ' done' : x === next ? ' next' : '')}><span className="mid step-n">{x.done && <Icon name="check" size={14} />}</span><span className="grow"><b>{t('steps.' + x.k)}</b>{x === next && <span>{t(`steps.${x.k}.why`)}</span>}</span>{x === next && (x.to ? <a className="btn paper sm" href={siteHref(site.slug, ...x.to)}>{t('steps.do')}</a> : <button type="button" className="btn paper sm" onClick={x.act}>{t('steps.do')}</button>)}</li>)}</ol>
        </div>
        <span className="frames"><span className="frame"><SitePicture ratio={1.62} /></span></span>
      </div>
      <div className="water" aria-hidden="true" /><div className="below calm"><b><Say k="steps.count" v={{ n, all: steps.length }} /></b></div>
    </section>
  );
}
