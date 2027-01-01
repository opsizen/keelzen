// Orders: the list, and beside it (on a phone: over it) the one that is open, with everything that helps its buyer. Nothing here waits for a publish.
// Purchases that nobody has finished are no orders: they have a list of their own behind one line, at #/s/<site>/orders/unfinished.
import { useDeferredValue, useEffect, useId, useState } from 'react';
import { ApiError } from '../lib/api';
import { useSiteFmt } from '../lib/fmt';
import { langName, upper } from '../lib/langs';
import { Said } from '../lib/refused';
import { go, goSaved, replaceRoute, siteHref } from '../lib/router';
import { useFresh, useSession, useSite } from '../lib/session';
import { amountIn, byHand, firstCurrency, isFree, isTest, meansKey, moneyIn, readOrders, saveCsv, stateKey, STATUSES, typedAmount, type Mail, type Mode, type Order, type OrderMore, type Product } from '../lib/shop';
import { useI18n, useT } from '../i18n';
import { DateInput } from '../ui/DateInput';
import { FormModal, useCreate } from '../ui/FormModal';
import { Btn, CopyBtn, Empty, ErrorBox, Field, Icon, Loading, PageHead, Support, useAction, useConfirm, useLoad, useToast } from '../ui/kit';
import { Drawing, Drop, Face, useBeside } from '../ui/parts';
import { AmountField, CurrencyField, OrderTags, TestMark, useKept } from '../ui/Shop';
import { loc, today } from './shared';
import './Orders.css';

const PAGE = 50;
const UNFINISHED = 'unfinished';

/** `id`: the order that is open, or UNFINISHED for the purchases that nobody has finished; of those `sub` is open. */
export default function Orders({ id: first, sub }: { id?: string; sub?: string }) {
  const { t, lang } = useI18n();
  const s = useSession();
  const site = useSite();
  const fmt = useSiteFmt();
  const run = useAction();
  const [state, setState] = useState('');
  const [typed, setTyped] = useState('');
  const q = useDeferredValue(typed.trim());
  const [size, setSize] = useState(PAGE);
  const [adding, setAdding] = useState(false);
  const apart = first === UNFINISHED, id = apart ? sub : first;
  /** The address of the orders or, by default as this screen stands, of the unfinished purchases; with `to` of one of them. */
  const at = (to?: string, unfinished = apart) => siteHref(site.slug, 'orders', unfinished ? UNFINISHED : undefined, to);
  const only = { ...(q ? { q } : {}), ...(apart ? { unfinished: true } : state === 'look' ? { look: true } : state ? { status: state } : {}) };
  const load = useLoad(async () => ({ apart, page: await readOrders(site.call, only, size) }), [site.slug, apart, q, state, size]);
  // What was read for the one list never stands in the other.
  const list = { ...load, data: load.data?.apart === apart ? load.data.page : undefined };
  const shop = useLoad(() => site.call<{ products: Product[]; mode: Mode | null }>('products.list'), [site.slug]);
  useFresh(list.reload);
  const shown = list.data?.orders ?? [], n = (x: string) => list.data?.counts[x || 'all'] ?? 0;
  const [box, beside] = useBeside();
  const open = id ?? (beside ? shown[0]?.id : undefined);
  const nameOf = (product: string) => loc(shop.data?.products.find((x) => x.id === product)?.name, site.locale) || product;
  const save = async () => { const file = await run(() => site.call<{ csv: string; filename: string }>('orders.export', only), ''); if (file) saveCsv(file); };
  const add = s.can('orders.add') && !!shop.data?.products.length && <Btn small icon="plus" onClick={() => setAdding(true)}>{t('order.add')}</Btn>;
  const dialog = adding && <AddBuyer products={shop.data!.products} onClose={() => setAdding(false)} onDone={(to) => { setAdding(false); list.reload(); goSaved(siteHref(site.slug, 'orders', to)); }} />;
  const waiting = list.data?.counts.unfinished ?? 0;
  const line = !apart && waiting > 0 && <a className="row unfinished-l" href={at(undefined, true)} onClick={() => setSize(PAGE)}><Icon name="history" size={16} /><span>{t('order.unpaid.n', { n: waiting })}</span><Icon name="chev" size={15} /></a>;
  let day = '';
  if (list.data && !n('') && !q && !id && !apart) {
    return (
      <>
        <PageHead title={t('nav.orders')} actions={add} />
        <TestMark mode={shop.data?.mode} />
        <div className="box nothing"><Drawing of="harbour" /><b>{t('order.none')}</b><p>{t('order.noneMore')}</p><a className="btn" href={siteHref(site.slug, 'products')}>{t('nav.products')}</a>{line}</div>
        {dialog}
      </>
    );
  }
  const picks = ['', 'look', ...STATUSES].filter((x) => x === '' || x === 'paid' || x === state || n(x) > 0);
  return (
    <div ref={box} className={'with-side inbox' + (id ? ' one' : '')}>
      <div className="stack inbox-l">
        {apart ? <PageHead title={t('order.unpaid.title')} sub={t('order.unpaid.what')} back={at(undefined, false)} /> : <PageHead title={t('nav.orders')} actions={<>{add}{s.can('orders.export') && <Btn small icon="down" onClick={save}>{t('req.export')}</Btn>}</>} />}
        <TestMark mode={shop.data?.mode} />
        {!apart && <div className="picks" role="group" aria-label={t('common.status')}>
          {picks.map((x) => <button key={x} type="button" className={state === x ? 'on' : ''} aria-pressed={state === x} onClick={() => { setState(x); setSize(PAGE); }}>{x === '' ? t('req.s.all') : x === 'look' ? t('order.look') : t('order.s.' + x)}{list.data && <span>{fmt.number(n(x))}</span>}</button>)}
        </div>}
        <label className="find-in"><Icon name="search" size={16} /><input type="search" value={typed} placeholder={t(apart ? 'order.unpaid.find' : 'order.find')} aria-label={t(apart ? 'order.unpaid.find' : 'order.find')} onChange={(e) => { setTyped(e.target.value); setSize(PAGE); }} /></label>
        {line}
        {list.error ? <ErrorBox error={list.error} onRetry={list.reload} /> : !list.data ? <Loading /> : !shown.length ? <Empty icon="search" title={t(apart ? (q ? 'order.unpaid.noMatch' : 'order.unpaid.none') : q || n('') ? 'order.noMatch' : 'order.none')} /> : (
          <ul className="inbox-r">{shown.map((x) => {
            const d = fmt.dayHead(x.createdAt), head = d !== day;
            day = d;
            return (
              <li key={x.id}>{head && <p className="sub day-h">{d}</p>}
                <a className={open === x.id ? 'on' : ''} href={at(x.id)} aria-current={open === x.id || undefined}><Face name={x.email} size={40} /><span className="grow order-l"><span className="row between"><b>{x.email}</b><time>{fmt.time(x.createdAt)}</time></span><span className="block ellipsis">{nameOf(x.product)}</span><span className="sub row wrap"><span className="grow">{x.number === null ? <>{moneyIn(lang, x.amount, x.currency)} · <Goes of={x} /></> : <>{t('order.nr', { nr: String(x.number) })} · {moneyIn(lang, x.amount, x.currency)}</>}</span><OrderTags of={x} /></span></span></a></li>
            );
          })}</ul>
        )}
        {list.data && list.data.total > shown.length && <Btn busy={list.loading} onClick={() => setSize((x) => x + PAGE)}>{t('req.older')}</Btn>}
      </div>
      <div className="stays inbox-d">{open && <One key={open} id={open} named={!!id} apart={apart} at={at} nameOf={nameOf} again={list.reload} onGone={() => { go(at()); list.reload(); }} />}</div>
      {dialog}
    </div>
  );
}

/** When an unfinished purchase goes away by itself: not while PayPal was asked for the money and has not answered. */
function Goes({ of: x }: { of: Order }) {
  const t = useT();
  const fmt = useSiteFmt();
  return <>{x.removedAt ? t('order.unpaid.goes', { when: fmt.date(x.removedAt) }) : t('order.unpaid.asked')}</>;
}

/** Says how the email with the private link went, after it was asked for. `sent`: the words for one that is out. */
function useMailed() {
  const t = useT();
  const toast = useToast();
  return ({ emails: { buyer: mail, onlyLogged } }: OrderMore, sent: string) => {
    if (mail?.status === 'sent') toast(t(onlyLogged ? 'order.inLog' : sent), onlyLogged ? 'info' : 'ok');
    else if (mail?.status === 'failed') toast(t('order.notSent'), 'bad', mail.error ?? undefined);
    else toast(t('order.sendsLater'), 'info', mail?.error ?? undefined);
  };
}

/** Whether the private link of an order opens: not before the first publish, and until then the server sends it to nobody. */
const useLinkOpens = () => useSite().info?.published != null;

type Asked = 'email' | 'until' | 'refund';
/** `named`: the address names it, and it is not only the first of the list. `apart`: among the unfinished purchases. `again` reads the list again, `onGone` leads back to it. */
interface Opened { id: string; named: boolean; apart: boolean; at: (to?: string, unfinished?: boolean) => string; nameOf: (product: string) => string; again: () => void; onGone: () => void }
function One({ id, named, apart, at, nameOf, again, onGone }: Opened) {
  const { t, lang } = useI18n();
  const site = useSite();
  const fmt = useSiteFmt();
  const s = useSession();
  const run = useAction();
  const toast = useToast();
  const sayMailed = useMailed();
  const confirm = useConfirm();
  const opens = useLinkOpens();
  /** null: there is none (any more). An address that somebody has cut short names none either. */
  const read = () => site.call<OrderMore>('orders.get', { id }).catch((e: unknown) => { if (e instanceof ApiError && ['order_not_found', 'invalid_input'].includes(e.code)) return null; throw e; });
  const load = useKept<OrderMore | null>(read, [id]);
  // It stands in the other list: an old address, or somebody has paid meanwhile.
  const moved = named && load.data && (load.data.number === null) !== apart ? at(id, !apart) : undefined;
  useEffect(() => { if (moved) replaceRoute(moved); }, [moved]);
  // Only for the words: whether this order can be refunded says the order.
  const off = useKept(() => site.call<{ refunds: boolean }>('shop.get'), [site.slug]).data?.refunds === false;
  const [asked, setAsked] = useState<Asked>();
  const [busy, setBusy] = useState('');
  if (load.error) return <ErrorBox error={load.error} onRetry={load.reload} />;
  const list = <a className="back" href={at()}><Icon name="back" size={17} />{t(apart ? 'order.unpaid.title' : 'nav.orders')}</a>;
  if (load.data === null && named) return <article className="box stack order">{list}<Empty title={t('order.gone.title')} action={<a className="btn" href={at()}>{t(apart ? 'order.unpaid.title' : 'nav.orders')}</a>}>{t('order.gone.text')}</Empty></article>;
  if (!load.data) return <Loading />;
  const x = load.data, begun = x.number === null, total = moneyIn(lang, x.amount, x.currency), { buyer, seller, links } = x.emails;
  /** Paid, and the money has not gone back: the buyer has a download. After a refund they keep what was released before. */
  const free = isFree(x), has = !!x.paidAt && ['paid', 'refunded'].includes(x.status), paid = x.status === 'paid', first = x.kind === 'new';
  const work = async (name: string, fn: () => Promise<OrderMore>, said: (now: OrderMore) => void) => {
    setBusy(name);
    const now = await run(fn, '');
    setBusy('');
    if (now) { load.set(now); said(now); }
  };
  const mailed = (now: OrderMore) => sayMailed(now, 'order.sentAgain');
  const resend = () => work('send', () => site.call('orders.resend', { id }), mailed);
  const renew = async () => { if (await confirm(t('order.newLinkAsk', { email: x.email }), { ok: t('order.newLink') })) await work('link', () => site.call('orders.resend', { id, newLink: true }), mailed); };
  /** What is known of it now. An unfinished purchase that is an order by now is shown as one, with its number. */
  const see = (now: OrderMore | null) => { load.set(now); if (apart && !named && now && now.number !== null) go(at(id, false)); };
  /** After a refusal: somebody has paid or deleted it meanwhile, perhaps. */
  const look = async () => { again(); const now = await read().catch(() => undefined); if (now !== undefined) see(now); };
  const check = async () => {
    setBusy('check');
    const now = await run(() => site.call<OrderMore | { gone: true }>('orders.check', { id }), '');
    setBusy('');
    // An unfinished purchase that nobody can pay any more: the answer of PayPal has deleted it.
    if (!now) await look(); else if ('gone' in now) { toast(t('order.unpaid.closed'), 'info'); onGone(); } else { see(now); toast(t('order.checked', { state: t(stateKey(now)) }), 'info'); }
  };
  /** Only as an unfinished purchase, so without a number: when the buyer has paid while the question stood here, the server keeps the order. */
  const drop = async () => {
    if (!await confirm(t('order.unpaid.deleteAsk'), { danger: true, ok: t('common.delete') })) return;
    setBusy('drop');
    const done = await run(() => site.call('orders.delete', { id }), t('order.unpaid.deleted'));
    setBusy('');
    if (done) onGone(); else await look();
  };
  const del = async () => { if (await confirm(t('order.deleteAsk'), { danger: true, ok: t('common.delete') }) && await run(() => site.call('orders.delete', { id, number: x.number }), t('order.deleted'))) onGone(); };
  const sends = has && s.can('orders.resend'), may = { send: sends && opens, change: !begun && s.can('orders.update'), refund: x.refundable && s.can('orders.refund'), check: !free && !byHand(x) && s.can('orders.check'), del: !begun && x.test && s.can('orders.delete'), drop: begun && s.can('orders.delete') };
  const say = (mail: Mail | null) => (!mail ? t('order.mail.none') : mail.status === 'sent' ? t('order.mail.sent', { when: fmt.date(mail.sentAt) }) : mail.status === 'waiting' ? t('order.mail.waiting') : t('order.mail.failed'));
  const why = !x.look ? undefined : x.status === 'review' ? 'order.look.review' : buyer?.status === 'failed' ? 'order.look.mail' : off && !x.refundable ? 'order.look.renewalOff' : 'order.look.renewal';
  return (
    <article className="box stack order">
      {list}
      <header className="row order-h"><Face name={x.email} size={48} /><div className="grow"><h2>{x.number === null ? t('order.unpaid.single') : t('order.nr', { nr: String(x.number) })}</h2><p className="sub wrap-any">{x.email}</p></div>
        {(may.send || may.change || may.del) && <Drop className="icon-btn" label={<><Icon name="dots" /><span className="vh">{t('req.more')}</span></>}>{(close) => {
          const entry = (key: string, icon: string, act: () => void, bad = false) => <button type="button" className={'drop-i' + (bad ? ' bad' : '')} onClick={() => { close(); act(); }}><Icon name={icon} size={17} />{t(key)}</button>;
          return <>
            {may.send && entry('order.newLink', 'key', () => void renew())}
            {may.change && first && entry('order.fixEmail', 'mail', () => setAsked('email'))}
            {may.change && first && paid && entry('order.changeUntil', 'calendar', () => setAsked('until'))}
            {may.del && entry('order.delete', 'trash', () => void del(), true)}
          </>;
        }}</Drop>}
      </header>
      {x.test && <TestMark mode={x.mode} />}
      {why && <div className="note bad" role="alert"><Icon name="warn" /><div className="grow"><b>{t(why)}</b>{(why === 'order.look.mail' ? buyer?.error : x.lastError) && <Support text={(why === 'order.look.mail' ? buyer?.error : x.lastError)!} />}</div></div>}
      {x.refund?.status === 'under_way' && <p className="note warn"><Icon name="history" /><span>{t('order.refundWaits')}</span></p>}
      <div className="grid g3 order-w"><div><small>{t('order.product')}</small><b>{nameOf(x.product)}</b></div><div><small>{t('order.amount')}</small><b>{total}</b>{(x.code !== null || x.discount > 0) && <span className="hint block wrap-any">{t(x.code === null ? 'order.withSomeCode' : 'order.withCode', { before: moneyIn(lang, x.priceBefore, x.currency), discount: moneyIn(lang, x.discount, x.currency), code: x.code ?? '' })}</span>}</div><div><small>{t('common.status')}</small><OrderTags of={x} /></div></div>
      <p className="hint">{t(begun && !x.removedAt ? 'order.unpaid.askedMeans' : meansKey(x))}</p>
      {sends && !opens && <p className="note warn"><Icon name="warn" /><span>{t('order.notLive')}</span></p>}
      <div className="row wrap">
        {may.send && <Btn kind="pri" icon="send" busy={busy === 'send'} disabled={!!busy} onClick={() => void resend()}>{t('order.resend')}</Btn>}
        {may.check && <Btn icon="turn" busy={busy === 'check'} disabled={!!busy} onClick={() => void check()}>{t('order.check')}</Btn>}
        {may.refund && <Btn icon="undo" disabled={!!busy} onClick={() => setAsked('refund')}>{t('order.refund')}</Btn>}
        {may.drop && <Btn kind="bad" icon="trash" busy={busy === 'drop'} disabled={!!busy} onClick={() => void drop()}>{t('common.delete')}</Btn>}
      </div>
      {off && paid && !free && x.refund?.status !== 'under_way' && <p className="hint">{x.refundable ? t('order.refundsOffTest') : <>{t('order.refundsOff')} <a href={siteHref(site.slug, 'settings', 'sell')}>{t('order.refundsOffTo')}</a></>}</p>}
      <dl className="meta">
        <dt>{t(begun ? 'order.unpaid.begun' : 'order.created')}</dt><dd>{fmt.date(x.createdAt)}</dd>
        {begun && <><dt>{t('order.unpaid.until')}</dt><dd>{x.removedAt ? fmt.date(x.removedAt) : t('order.unpaid.asked')}</dd></>}
        {x.paidAt && <><dt>{t('order.paidAt')}</dt><dd>{fmt.date(x.paidAt)}</dd></>}
        <dt>{t('order.payment')}</dt><dd>{t('order.mode.' + (free ? 'free' : byHand(x) ? 'manual' : x.mode))}{x.paypal.capture && <span className="row wrap"><code>{x.paypal.capture}</code><CopyBtn text={x.paypal.capture} /></span>}</dd>
        {x.refund && x.refund.status !== 'under_way' && <><dt>{t('order.back')}</dt><dd>{[x.refund.amount !== undefined && moneyIn(lang, x.refund.amount, x.currency), x.refund.at && fmt.date(x.refund.at)].filter(Boolean).join(' · ')}</dd></>}
        {has && <><dt>{t('order.until')}</dt><dd>{x.refund?.status === 'refunded' ? t('order.untilOver') : fmt.dateOnly(x.updatesUntil)}</dd>
          <dt>{t('order.downloads')}</dt><dd>{x.downloads.count ? t('order.downloaded', { n: x.downloads.count, when: fmt.relative(x.downloads.last) }) : t('order.notYet')}</dd>
          <dt>{t('order.mailBuyer')}</dt><dd>{say(buyer)}{buyer?.status === 'sent' && x.emails.onlyLogged && <span className="hint block">{t('order.inLog')}</span>}{buyer?.error &&buyer.status !== 'sent' && <Support text={buyer.error} />}</dd>
          <dt>{t('order.mailSeller')}</dt><dd>{say(seller)}{seller?.error && seller.status !== 'sent' && <Support text={seller.error} />}</dd>
          {links && <><dt>{t('order.mailLinks')}</dt><dd>{say(links)}{links.error && links.status !== 'sent' && <Support text={links.error} />}</dd></>}</>}
        {has && !x.notices && <><dt>{t('order.news')}</dt><dd>{t('order.newsOff')}</dd></>}
        <dt>{t('common.language')}</dt><dd>{upper(langName(x.locale, lang), lang)}</dd>
        {x.renews && <><dt>{t('order.kind')}</dt><dd><a href={siteHref(site.slug, 'orders', x.renews)}>{t('order.renews')}</a></dd></>}
        {x.renewals.length > 0 && <><dt>{t('order.renewals')}</dt><dd>{x.renewals.map((r) => <a key={r.id} className="block" href={siteHref(site.slug, 'orders', r.id)}>{[t('order.nr', { nr: String(r.number) }), fmt.dateOnly(r.paidAt), t('order.s.' + r.status)].join(' · ')}</a>)}</dd></>}
      </dl>
      {!begun && <Note key={x.note} id={x.id} stored={x.note} can={may.change} />}
      {asked === 'email' && <FixEmail order={x} canSend={may.send} onClose={() => setAsked(undefined)} onDone={(now) => { setAsked(undefined); load.set(now); }} />}
      {asked === 'until' && <ChangeUntil order={x} onClose={() => setAsked(undefined)} onDone={(now) => { setAsked(undefined); load.set(now); }} />}
      {asked === 'refund' && <Refund order={x} total={total} onClose={() => setAsked(undefined)} onDone={(now) => { setAsked(undefined); load.set(now); }} />}
    </article>
  );
}

/** Only for the seller. Leaving the field saves it, as for a request. */
function Note({ id, stored, can }: { id: string; stored: string; can: boolean }) {
  const t = useT();
  const site = useSite();
  const run = useAction();
  const [text, setText] = useState(stored);
  return <label className="field"><span className="lbl">{t('leads.notes')}</span><textarea className="inp grows" rows={2} maxLength={2000} readOnly={!can} placeholder={t('order.notePh')} value={text} onChange={(e) => setText(e.target.value)} onBlur={() => { if (text !== stored) void run(() => site.call('orders.update', { id, note: text })); }} /></label>;
}

interface Question { order: OrderMore; onClose: () => void; onDone: (now: OrderMore) => void }

function FixEmail({ order, canSend, onClose, onDone }: Question & { canSend: boolean }) {
  const t = useT();
  const site = useSite();
  const form = useId();
  const [email, setEmail] = useState(order.email), [send, setSend] = useState(canSend);
  const { errs, busy, create } = useCreate(['email']);
  const save = async () => {
    const now = await create(async () => {
      const changed = await site.call<OrderMore>('orders.update', { id: order.id, email: email.trim() });
      return send ? site.call<OrderMore>('orders.resend', { id: order.id }) : changed;
    }, t('common.saved'));
    if (now) onDone(now);
  };
  return (
    <FormModal dirty={email !== order.email} title={t('order.fixEmail')} onClose={onClose} errs={errs} footer={<Btn kind="pri" type="submit" form={form} busy={busy} disabled={email.trim() === order.email}>{t('common.save')}</Btn>}>
      <form id={form} className="form" noValidate onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <p>{t('order.fixEmailText')}</p>
        <Field label={t('people.email')} error={errs.email}><input className="inp" type="email" autoFocus autoComplete="off" value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
        {canSend && <label className="check"><input type="checkbox" checked={send} onChange={(e) => setSend(e.target.checked)} />{t('order.sendNew')}</label>}
      </form>
    </FormModal>
  );
}

function ChangeUntil({ order, onClose, onDone }: Question) {
  const t = useT();
  const site = useSite();
  const form = useId(), was = order.updatesUntil?.slice(0, 10) ?? '';
  const [day, setDay] = useState(was);
  const { errs, busy, create } = useCreate(['updatesUntil']);
  // The day of a test that is over on the clock of whoever sits here is over, also when it is not in the time zone of the website: then the moment of its end is sent.
  const end = new Date(`${day}T23:59:59.999`), over = isTest(order.mode) && end.getTime() < Date.now(), same = day === was && !(over && Date.parse(order.updatesUntil!) > Date.now());
  const save = async () => { const now = await create(() => site.call<OrderMore>('orders.update', { id: order.id, updatesUntil: over ? end.toISOString() : day }), t('common.saved')); if (now) onDone(now); };
  return (
    <FormModal dirty={day !== was} title={t('order.changeUntil')} onClose={onClose} errs={errs} footer={<Btn kind="pri" type="submit" form={form} busy={busy} disabled={!day || same}>{t('common.save')}</Btn>}>
      <form id={form} className="form" noValidate onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <p>{t('order.untilText')}</p>
        {isTest(order.mode) && <p>{t('order.untilTest')}</p>}
        <Field label={t('order.until')} error={errs.updatesUntil}><DateInput autoFocus value={day} onChange={(e) => setDay(e.target.value)} /></Field>
      </form>
    </FormModal>
  );
}

/** A question of its own, because nothing takes it back: how much goes to whom, and what the buyer keeps. */
function Refund({ order: x, total, onClose, onDone }: Question & { total: string }) {
  const t = useT();
  const site = useSite();
  const toast = useToast();
  const { errs, busy, create } = useCreate();
  const paid = x.renewals.filter((r) => r.status === 'paid').map((r) => String(r.number));
  const go = async () => {
    const now = await create(() => site.call<OrderMore>('orders.refund', { id: x.id, amount: x.amount, currency: x.currency }), '');
    if (!now) return;
    toast(t(now.refund?.status === 'under_way' ? 'order.refundWaits' : 'order.refunded'), now.refund?.status === 'under_way' ? 'info' : 'ok');
    onDone(now);
  };
  return (
    <FormModal dirty={false} title={t('order.refund')} onClose={onClose} errs={errs} footer={<Btn kind="bad" busy={busy} onClick={() => void go()}>{t(byHand(x) ? 'order.refundNote' : 'order.refundGo', { total })}</Btn>}>
      <p><b>{t(byHand(x) ? 'order.refundByHand' : 'order.refundAsk', { total, email: x.email })}</b></p>
      {isTest(x.mode) && <p>{t('order.refundTest')}</p>}
      <ul className="bullets">
        {x.kind === 'renewal' ? <li>{t('order.keeps.renewal')}</li> : <><li>{t('order.keeps.files')}</li><li>{t('order.keeps.updates')}</li></>}
        {paid.length > 0 && <li>{t('order.keeps.paid', { list: paid })}</li>}
        <li>{t('order.keeps.final')}</li>
      </ul>
    </FormModal>
  );
}

function AddBuyer({ products, onClose, onDone }: { products: Product[]; onClose: () => void; onDone: (id: string) => void }) {
  const { t, lang } = useI18n();
  const site = useSite();
  const { locales, defaultLocale, timezone } = site.info!.settings, now = today(timezone), form = useId();
  const priceOf = (p: Product) => ({ amount: typedAmount(lang, p.price, p.currency), currency: firstCurrency(p.currency) });
  const [start] = useState({ product: products[0]!.id, email: '', ...priceOf(products[0]!), paidAt: now, locale: defaultLocale, note: '', send: true });
  const [f, setF] = useState(start);
  const opens = useLinkOpens(), send = f.send && opens;
  const set = (patch: Partial<typeof f>) => setF((x) => ({ ...x, ...patch }));
  const sayMailed = useMailed();
  const { errs, busy, create } = useCreate(['product', 'email', 'amount', 'currency', 'paidAt', 'locale', 'note']);
  const save = async () => {
    const made = await create(() => {
      const amount = amountIn(f.amount, f.currency);
      if (amount === undefined) throw new Said(t('shop.badAmount'), 'amount');
      return site.call<OrderMore>('orders.add', { product: f.product, email: f.email.trim(), amount, currency: f.currency, ...(f.paidAt && f.paidAt !== now ? { paidAt: f.paidAt } : {}), locale: f.locale, note: f.note, send });
    }, send ? '' : t('order.added'));
    if (!made) return;
    if (send) sayMailed(made, 'order.added');
    onDone(made.id);
  };
  return (
    <FormModal dirty={JSON.stringify(f) !== JSON.stringify(start)} title={t('order.add')} onClose={onClose} errs={errs} footer={<Btn kind="pri" type="submit" form={form} busy={busy}>{t(send ? 'order.addSend' : 'common.add')}</Btn>}>
      <form id={form} className="form" noValidate onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <p>{t('order.addText')}</p>
        {products.length > 1 && <Field label={t('order.product')} error={errs.product}><select className="inp" value={f.product} onChange={(e) => set({ product: e.target.value, ...priceOf(products.find((p) => p.id === e.target.value)!) })}>{products.map((p) => <option key={p.id} value={p.id}>{loc(p.name, site.locale)}</option>)}</select></Field>}
        <Field label={t('order.emailOf')} error={errs.email}><input className="inp" type="email" autoFocus autoComplete="off" value={f.email} onChange={(e) => set({ email: e.target.value })} /></Field>
        <div className="grid g2">
          <AmountField label={t('order.paid')} value={f.amount} currency={f.currency} onChange={(amount) => set({ amount })} error={errs.amount} />
          <CurrencyField value={f.currency} onChange={(currency) => set({ currency })} error={errs.currency} />
        </div>
        <Field label={t('order.paidAt')} hint={t('order.paidAtHint')} error={errs.paidAt}><DateInput max={now} value={f.paidAt} onChange={(e) => set({ paidAt: e.target.value })} /></Field>
        {locales.length > 1 && <Field label={t('common.language')} error={errs.locale}><select className="inp" value={f.locale} onChange={(e) => set({ locale: e.target.value })}>{locales.map((l) => <option key={l} value={l}>{upper(langName(l, lang), lang)}</option>)}</select></Field>}
        <Field label={t('leads.notes')} error={errs.note}><input className="inp" maxLength={2000} placeholder={t('order.notePh')} value={f.note} onChange={(e) => set({ note: e.target.value })} /></Field>
        <label className="check"><input type="checkbox" checked={send} disabled={!opens} onChange={(e) => set({ send: e.target.checked })} /><span>{t('order.sendNow')}{!opens && <span className="hint block">{t('order.notLive')}</span>}</span></label>
      </form>
    </FormModal>
  );
}
