// Products: what is missing until visitors can buy, the prices, the versions with their files, the page with the button, and the account at PayPal. All of it counts at once, unlike the
// rest of the website, so the screen says so where somebody changes a price. Only the price box on a page is part of the draft.
import { useId, useMemo, useState } from 'react';
import { addressFor, escHtml } from '../../../src/core/util';
import { liveUrl, shownPath } from '../lib/address';
import { downloadsAt, easyPath, type Downloads } from '../lib/downloads';
import { useTyped, useUnsaved } from '../lib/editing';
import { useSiteFmt } from '../lib/fmt';
import { langName } from '../lib/langs';
import { useLive } from '../lib/live';
import { shownMenus } from '../lib/menu';
import { Said } from '../lib/refused';
import { go, goSaved, siteHref } from '../lib/router';
import { useSession, useSite } from '../lib/session';
import { amountIn, firstCurrency, typedAmount, type BuyerInfo, type Missing, type Mode, type PayPal, type Product, type ProductMore, type Version } from '../lib/shop';
import { useI18n, useT } from '../i18n';
import { FormModal, useCreate } from '../ui/FormModal';
import { Btn, Card, CopyBtn, ErrorBox, Field, Icon, Loading, PageHead, Refused, Saver, Switch, useAction, useConfirm, useLoad } from '../ui/kit';
import { Drawing } from '../ui/parts';
import { Allowed, AmountField, CurrencyField, TestMark, useKept } from '../ui/Shop';
import { Discounts } from './Discounts';
import { PayPalCard, PayPalDialog } from './PayPalCard';
import { ReleaseDialog, VersionDialog, Versions } from './Versions';
import { loc, same, typedIn, type PageSummary } from './shared';
import './Products.css';

export default function Products({ id }: { id?: string }) {
  const t = useT();
  const s = useSession();
  const site = useSite();
  const list = useKept(() => site.call<{ products: Product[]; mode: Mode | null }>('products.list'), [site.slug]);
  const [adding, setAdding] = useState(false);
  if (list.error) return <ErrorBox error={list.error} onRetry={list.reload} />;
  if (!list.data) return <Loading />;
  const { products, mode } = list.data, open = products.find((p) => p.id === id) ?? products[0], can = s.can('products.set');
  const made = (to: string) => { setAdding(false); list.reload(); goSaved(siteHref(site.slug, 'products', to)); };
  if (!open) {
    return (
      <>
        <PageHead title={t('nav.products')} />
        <TestMark mode={mode} />
        <div className="with-side even">
          <div className="box nothing"><Drawing of="ship" /><b>{t('shop.start')}</b><p>{t('shop.intro')}</p></div>
          {can && <Card title={t('shop.first')}><NewProduct onDone={made} /></Card>}
        </div>
      </>
    );
  }
  return (
    <>
      <PageHead title={t('nav.products')} sub={t('shop.lead')} actions={can && <Btn icon="plus" onClick={() => setAdding(true)}>{t('shop.new')}</Btn>} />
      <TestMark mode={mode} />
      <div className="picks products" role="group" aria-label={t('nav.products')}>{products.map((p) => <button key={p.id} type="button" className={p === open ? 'on' : ''} aria-pressed={p === open} onClick={() => go(siteHref(site.slug, 'products', p.id))}>{loc(p.name, site.locale)}</button>)}</div>
      <One key={open.id} id={open.id} mode={mode} />
      {adding && <NewDialog onClose={() => setAdding(false)} onDone={made} />}
    </>
  );
}

const NEW = 'new-product';
/** Name and price are enough for a start; everything else has its place on the screen of the product. */
function useNew(onDone: (id: string) => void) {
  const { t } = useI18n();
  const site = useSite();
  const { currency, locales } = site.info!.settings;
  const [start] = useState({ name: '', price: '', currency: firstCurrency(currency) });
  const [f, setF] = useState(start);
  const { errs, busy, create } = useCreate(['name', 'price', 'currency']);
  const save = async () => {
    const made = await create(async () => {
      const price = amountIn(f.price, f.currency), name = f.name.trim();
      if (!name) throw new Said(t('refused.required'), 'name');
      if (!price) throw new Said(t('shop.badAmount'), 'price');
      // An id that is there already would change that product.
      const { products } = await site.call<{ products: Product[] }>('products.list');
      return site.call<Product>('products.set', { id: addressFor(name, 'product', (x) => products.some((p) => p.id === x)), name: typedIn(null, site.locale, name, locales), currency: f.currency, price });
    }, t('shop.created'));
    if (!made) return;
    setF(start);
    onDone(made.id);
  };
  return { f, set: (patch: Partial<typeof f>) => setF((x) => ({ ...x, ...patch })), dirty: !same(f, start), errs, busy, save };
}
type New = ReturnType<typeof useNew>;
function NewFields({ of: { f, set, errs, save } }: { of: New }) {
  const t = useT();
  return (
    <form id={NEW} className="form" noValidate onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <Field label={t('shop.name')} hint={t('shop.nameHint')} error={errs.name}><input className="inp" autoFocus maxLength={120} value={f.name} onChange={(e) => set({ name: e.target.value })} /></Field>
      <div className="grid g2">
        <AmountField label={t('shop.price')} value={f.price} currency={f.currency} onChange={(price) => set({ price })} hint={t('shop.priceHint')} error={errs.price} />
        <CurrencyField value={f.currency} onChange={(currency) => set({ currency })} error={errs.currency} />
      </div>
    </form>
  );
}
function NewProduct({ onDone }: { onDone: (id: string) => void }) {
  const t = useT();
  const form = useNew(onDone);
  useUnsaved(form.dirty && !form.busy);
  return <div className="stack"><Refused errs={form.errs} /><NewFields of={form} /><div><Btn kind="pri" type="submit" form={NEW} busy={form.busy}>{t('common.create')}</Btn></div></div>;
}
function NewDialog({ onClose, onDone }: { onClose: () => void; onDone: (id: string) => void }) {
  const t = useT();
  const form = useNew(onDone);
  return <FormModal dirty={form.dirty} title={t('shop.new')} onClose={onClose} errs={form.errs} footer={<Btn kind="pri" type="submit" form={NEW} busy={form.busy}>{t('common.create')}</Btn>}><NewFields of={form} /></FormModal>;
}

type Asked = { of: 'version'; version?: Version } | { of: 'release'; version: Version } | { of: 'page' } | { of: 'paypal'; live?: boolean };
function One({ id, mode }: { id: string; mode: Mode | null }) {
  const t = useT();
  const s = useSession();
  const site = useSite();
  const run = useAction();
  const confirm = useConfirm();
  const admin = s.can('paypal.get');
  const load = useKept(async () => {
    const [product, versions, paypal] = await Promise.all([
      site.call<ProductMore>('products.get', { id }), site.call<{ versions: Version[] }>('products.versions.list', { product: id }).then((r) => r.versions), admin ? site.call<PayPal>('paypal.get') : undefined,
    ]);
    return { product, versions, paypal };
  }, [id]);
  const [asked, setAsked] = useState<Asked>(), [turning, setTurning] = useState(false);
  if (load.error) return <ErrorBox error={load.error} onRetry={load.reload} />;
  if (!load.data) return <Loading />;
  const { product: p, versions, paypal } = load.data, can = s.can('products.set');
  const close = () => { setAsked(undefined); load.reload(); };
  const sell = async (onSale: boolean) => {
    setTurning(true);
    await run(() => site.call('products.set', { id, onSale }), t(onSale ? 'shop.isOn' : 'shop.isOff'));
    setTurning(false);
    load.reload();
  };
  const on = [...new Set([...p.pages, ...p.inDraft])].map((x) => shownPath(site.info, x));
  const del = async () => { if (await confirm(on.length ? t('shop.deleteFrom', { pages: on }) : t('shop.deleteAsk'), { danger: true, ok: t('common.delete') }) && await run(() => site.call('products.delete', { id }), t('shop.deleted'))) go(siteHref(site.slug, 'products')); };
  const draft = versions.find((v) => v.status === 'draft');
  return (
    <div className="with-side">
      <div className="main-c">
        <Steps product={p} mode={mode} draft={draft} busy={turning} ask={setAsked} sell={() => void sell(true)} />
        <Prices product={p} mode={mode} can={can} onSaved={load.reload} />
        <Versions product={p} versions={versions} onEdit={(version) => setAsked({ of: 'version', version })} onRelease={(version) => setAsked({ of: 'release', version })} reload={load.reload} />
        {s.can('discounts.list') && <Discounts product={p} mode={mode} />}
      </div>
      <div className="side-c">
        <Card title={t('shop.sale')}>
          <div className="stack">
            <label className="check"><Switch on={p.onSale} disabled={!can || turning} onChange={(on) => void sell(on)} /><span>{t(!p.onSale ? 'shop.off' : mode === 'live' && p.noEmail ? 'shop.onNoEmail' : 'shop.on')}<span className="hint block">{t('shop.saleHint')}</span></span></label>
            <Allowed cmd="products.set">{null}</Allowed>
          </div>
        </Card>
        <OnPage product={p} ask={() => setAsked({ of: 'page' })} />
        <ForBuyers info={p.buyerInfo} />
        <GetAgain noEmail={p.noEmail} />
        {paypal && <PayPalCard paypal={paypal} nameOf={(x) => (x === id ? loc(p.name, site.locale) : x)} onChange={() => setAsked({ of: 'paypal' })} reload={load.reload} />}
        {s.can('products.delete') && <div><button type="button" className="link" onClick={() => void del()}><Icon name="trash" size={15} />{t('shop.delete')}</button></div>}
      </div>
      {asked?.of === 'version' && <VersionDialog product={p} versions={versions} version={asked.version} reload={load.reload} onClose={close} />}
      {asked?.of === 'release' && <ReleaseDialog product={p} version={asked.version} onClose={close} />}
      {asked?.of === 'page' && <PageDialog product={p} onClose={close} />}
      {asked?.of === 'paypal' && paypal && <PayPalDialog paypal={paypal} live={asked.live} onClose={close} />}
    </div>
  );
}

/** What is missing before visitors can buy, in the order in which it is done. The first thing that this person can do now has the button; at everything else stands who can. */
function Steps({ product: p, mode, draft, busy, ask, sell }: { product: ProductMore; mode: Mode | null; draft?: Version; busy: boolean; ask: (what: Asked) => void; sell: () => void }) {
  const t = useT();
  const s = useSession();
  const site = useSite();
  const live = useLive();
  const lacks = (x: Missing) => p.missing.includes(x), drafted = lacks('page') && p.inDraft.length > 0;
  const steps: { k: string; done: boolean; cmd: string; ready?: boolean; to?: string; act?: () => void; text?: string; why?: string }[] = [
    { k: 'paypal', done: !lacks('paypal'), cmd: 'paypal.set', act: () => ask({ of: 'paypal' }) },
    { k: 'version', done: !lacks('version'), cmd: 'products.versions.release', act: () => ask(draft?.files.length && !draft.uploads.length ? { of: 'release', version: draft } : { of: 'version', version: draft }) },
    ...(mode === 'practice' ? [] : [{ k: 'email', done: !lacks('email'), cmd: 'notifications.set', to: siteHref(site.slug, 'forms'), why: p.noEmail === 'only_verified' ? 'shop.step.email.verified' : undefined }]),
    { k: 'sale', done: !lacks('sale'), cmd: 'products.set', ready: !lacks('paypal') && !lacks('version') && !(mode === 'live' && lacks('email')), act: sell },
    drafted ? { k: 'page', done: false, cmd: 'publish', act: () => live.openPanel(true), text: 'shop.step.publish', why: 'shop.step.publish.why' } : { k: 'page', done: !lacks('page'), cmd: 'sections.create', act: () => ask({ of: 'page' }) },
    ...(lacks('domain') ? [{ k: 'domain', done: false, cmd: 'site.domains.add', to: siteHref(site.slug, 'settings', 'address') }] : []),
    ...(lacks('sandbox') ? [{ k: 'live', done: false, cmd: 'paypal.set', act: () => ask({ of: 'paypal', live: true }) }] : []),
  ];
  const next = steps.find((x) => !x.done && x.ready !== false && s.can(x.cmd)), done = steps.filter((x) => x.done).length;
  if (done === steps.length) return mode === 'live' ? <p className="note ok"><Icon name="check" /><span>{t('shop.ready')}</span></p> : null;
  return (
    <Card title={t('shop.steps')} pad={false}>
      <ol className="rows shop-steps">{steps.map((x) => (
        <li key={x.k} className={x.done ? 'done' : ''}>
          <span className="mid step-n">{x.done && <Icon name="check" size={14} />}</span>
          <div className="grow"><b>{t(x.text ?? 'shop.step.' + x.k)}</b>{!x.done && <p className="sub">{t(x.why ?? `shop.step.${x.k}.why`)}</p>}{!x.done && <Allowed cmd={x.cmd}>{null}</Allowed>}</div>
          {x === next && (x.to ? <a className="btn pri sm" href={x.to}>{t('steps.do')}</a> : <Btn small kind="pri" busy={busy} onClick={x.act}>{t('steps.do')}</Btn>)}
        </li>
      ))}</ol>
    </Card>
  );
}

/** Name and prices. The one form of the admin that visitors feel without a publish. */
function Prices({ product: p, mode, can, onSaved }: { product: ProductMore; mode: Mode | null; can: boolean; onSaved: () => void }) {
  const { t, lang } = useI18n();
  const site = useSite();
  const { locales } = site.info!.settings;
  const stored = useMemo(() => {
    const at = (amount: number) => typedAmount(lang, amount, p.currency);
    return { name: p.name, currency: p.currency, price: at(p.price), renewal: p.renewalFixed ? at(p.renewalPrice) : '', months: String(p.updateMonths), launch: !!p.launch, launchPrice: p.launch ? at(p.launch.price) : '', places: p.launch ? String(p.launch.places) : '' };
  }, [p, lang]);
  const { form: f, base, dirty, clash, set, saved } = useTyped(stored);
  useUnsaved(dirty);
  const { errs, busy, create } = useCreate(['name', 'price', 'renewalPrice', 'launch.price', 'launch.places', 'updateMonths', 'currency', 'launch']);
  const save = async () => {
    const sent = f;
    const ok = await create(() => {
      const amount = (text: string, field: string) => { const n = amountIn(text, sent.currency); if (!n) throw new Said(t('shop.badAmount'), field); return n; };
      const whole = (text: string, field: string) => { if (!/^[1-9]\d{0,6}$/.test(text.trim())) throw new Said(t('refused.number'), field); return Number(text); };
      return site.call('products.set', {
        id: p.id, currency: sent.currency, price: amount(sent.price, 'price'), renewalPrice: sent.renewal.trim() ? amount(sent.renewal, 'renewalPrice') : null, updateMonths: whole(sent.months, 'updateMonths'),
        launch: sent.launch ? { price: amount(sent.launchPrice, 'launch.price'), places: whole(sent.places, 'launch.places') } : null, ...(same(sent.name, base.name) ? {} : { name: sent.name }),
      });
    }, t('shop.saved'));
    if (ok) { saved(sent); onSaved(); }
  };
  return (
    <Card title={t('shop.prices')}>
      <form className="form" noValidate onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <p className="note"><Icon name="info" /><span>{t('shop.atOnce')}</span></p>
        <Refused errs={errs} />
        {clash && <p className="note warn" role="alert"><Icon name="warn" /><span>{t('shop.clash')}</span></p>}
        <fieldset disabled={!can || busy}>
          <Field label={locales.length > 1 ? t('settings.inLanguage', { label: t('shop.name'), language: langName(site.locale, lang) }) : t('shop.name')} hint={t('shop.nameHint')} error={errs.name}><input className="inp" maxLength={120} value={(typeof f.name === 'string' ? f.name : f.name[site.locale]) ?? ''} placeholder={loc(f.name, site.locale)} onChange={(e) => set({ name: typedIn(f.name, site.locale, e.target.value, locales) })} /></Field>
          <div className="grid g2">
            <AmountField label={t('shop.price')} value={f.price} currency={f.currency} onChange={(price) => set({ price })} hint={t('shop.priceHint')} error={errs.price} />
            <CurrencyField value={f.currency} onChange={(currency) => set({ currency })} error={errs.currency} />
          </div>
          <label className="check"><Switch on={f.launch} onChange={(launch) => set({ launch })} /><span>{t('shop.launch')}<span className="hint block">{t('shop.launchHint')}</span></span></label>
          {f.launch && (
            <div className="grid g2">
              <AmountField label={t('shop.launchPrice')} value={f.launchPrice} currency={f.currency} onChange={(launchPrice) => set({ launchPrice })} error={errs['launch.price']} />
              <Field label={t('shop.places')} hint={p.launch ? t('shop.taken', { n: p.launch.taken, all: p.launch.places }) : t('shop.placesHint')} error={errs['launch.places']}><input className="inp" inputMode="numeric" value={f.places} onChange={(e) => set({ places: e.target.value })} /></Field>
            </div>
          )}
          <div className="grid g2">
            <Field label={t('shop.months')} hint={t('shop.monthsHint')} error={errs.updateMonths}><input className="inp" inputMode="numeric" value={f.months} onChange={(e) => set({ months: e.target.value })} /></Field>
            <AmountField label={t('shop.renewal')} value={f.renewal} currency={f.currency} onChange={(renewal) => set({ renewal })} placeholder={f.price} hint={t('shop.renewalHint')} error={errs.renewalPrice} />
          </div>
        </fieldset>
        <button type="submit" hidden />
      </form>
      {dirty && can && <Saver text={t(mode === 'live' && p.onSale ? 'shop.unsavedLive' : 'shop.unsaved')} busy={busy} onDrop={() => set(base)} onSave={() => void save()} />}
    </Card>
  );
}

/** Where the price stands, and how it gets on a page: that part waits for a publish like every text. */
function OnPage({ product: p, ask }: { product: ProductMore; ask: () => void }) {
  const t = useT();
  const site = useSite();
  const live = useLive();
  const waits = p.inDraft.filter((x) => !p.pages.includes(x));
  return (
    <Card title={t('shop.page')}>
      <div className="stack">
        {p.pages.length > 0 && <ul className="shop-pages">{p.pages.map((x) => <li key={x}><a href={liveUrl(site.info, x)} target="_blank" rel="noopener"><Icon name="ext" size={15} /><span className="wrap-any">{shownPath(site.info, x)}</span></a></li>)}</ul>}
        {waits.length > 0 && <p className="note warn"><span className="grow">{t('shop.pageWaits', { pages: waits.map((x) => shownPath(site.info, x)) })}</span><Btn small onClick={() => live.openPanel(true)}>{t('home.see')}</Btn></p>}
        {!p.pages.length && !waits.length && <p className="sub">{t('shop.pageNone')}</p>}
        <Allowed cmd="sections.create"><div><Btn icon="plus" onClick={ask}>{t('shop.putOn')}</Btn></div></Allowed>
        <div className="stack shop-line"><span className="hint">{t('shop.line')}</span><code>{p.slot}</code><div><CopyBtn text={p.slot} label={t('shop.copyLine')} /></div></div>
      </div>
    </Card>
  );
}

/** Whom buyers can ask and what they can read, as it is published now, with the way to where each is set. Advice: nothing here stops a sale. */
function ForBuyers({ info }: { info: BuyerInfo }) {
  const t = useT();
  const site = useSite();
  const { business: b, legal } = site.info!.settings as { business?: { email?: string; phone?: string }; legal?: { privacy?: string; terms?: string } };
  const contact = { to: siteHref(site.slug, 'business'), where: t('nav.business') }, pages = { to: siteHref(site.slug, 'settings', 'pages'), where: t('common.pair', { label: t('nav.settings'), value: t('settings.group.pages') }) };
  const rows = [
    { name: t('shop.buyers.contact'), now: info.contact, set: !!(b?.email || b?.phone), ...contact },
    { name: t('settings.privacyPage'), now: info.privacy?.title, set: !!legal?.privacy, ...pages },
    { name: t('settings.termsPage'), now: info.terms?.title, set: !!legal?.terms, ...pages },
  ];
  return (
    <Card title={t('shop.buyers')}>
      <div className="stack">
        <p className="hint">{t('shop.buyers.hint')}</p>
        <dl className="shop-buyers">{rows.map((x) => <div key={x.name}><dt>{x.name}</dt><dd className={x.now ? 'wrap-any' : 'sub'}>{x.now ?? t(x.set ? 'shop.buyers.waits' : 'shop.buyers.none')}</dd><dd><a className="link" href={x.to} aria-label={t('common.pair', { label: x.name, value: x.where })}>{x.where}</a></dd></div>)}</dl>
      </div>
    </Card>
  );
}

/** The page on which buyers get their links again: its address to pass on, the way into a menu, and what keeps it from sending anything. */
function GetAgain({ noEmail }: Pick<ProductMore, 'noEmail'>) {
  const t = useT();
  const site = useSite();
  const { defaultLocale: main, ...settings } = site.info!.settings;
  const load = useKept(() => site.call<{ downloads: Downloads }>('shop.get').then((r) => r.downloads), [site.slug]), taken = load.data?.taken;
  const url = taken && new URL(downloadsAt(site.locale, main, taken), liveUrl(site.info)).href;
  return (
    <Card title={t('shop.lost')}>
      {load.error ? <ErrorBox error={load.error} onRetry={load.reload} /> : !url ? <Loading /> : (
        <div className="stack shop-lost">
          <p className="hint">{t('shop.lost.text')}</p>
          {noEmail && <div className="note warn"><Icon name="warn" /><div className="grow"><p>{t(noEmail === 'only_verified' ? 'shop.step.email.verified' : 'shop.lost.noEmail')}</p><Allowed cmd="notifications.set"><a className="link" href={siteHref(site.slug, 'forms')}>{t('shop.step.email')}</a></Allowed></div></div>}
          <code className="wrap-any">{url}</code>
          {taken.includes(site.locale) && <p className="hint">{t('shop.lost.taken', { path: shownPath(site.info, easyPath(site.locale, main)) })}</p>}
          <div className="row wrap"><CopyBtn text={url} label={t('shop.lost.copy')} /><a className="btn sm" href={url} target="_blank" rel="noopener"><Icon name="ext" size={15} />{t('shop.lost.open')}</a></div>
          <a className="link" href={siteHref(site.slug, 'menus', shownMenus(settings).foot)}>{t('shop.lost.menus')}</a>
        </div>
      )}
    </Card>
  );
}

/** The price box as a new section at the end of a page, in the draft. */
function PageDialog({ product: p, onClose }: { product: ProductMore; onClose: () => void }) {
  const t = useT();
  const site = useSite();
  const live = useLive();
  const form = useId();
  const pages = useLoad(() => site.call<{ pages: PageSummary[] }>('pages.list').then((r) => r.pages.filter((x) => !x.notFound)), [site.slug]);
  const [chosen, setChosen] = useState('');
  const { errs, busy, create } = useCreate(['page']);
  const many = site.info!.settings.locales.length > 1, page = pages.data?.find((x) => x.id === chosen) ?? pages.data?.find((x) => x.locale === site.locale) ?? pages.data?.[0];
  const save = async () => {
    const html = `<section class="kz-section"><div class="kz-container kz-stack"><h2>${escHtml(loc(p.name, page!.locale))}</h2>${p.slot}</div></section>`;
    if (!await create(() => site.call('sections.create', { page: page!.id, html }), t('shop.isOnPage'))) return;
    onClose();
    live.openPanel(true);
  };
  return (
    <FormModal dirty={false} title={t('shop.putOn')} onClose={onClose} errs={errs} footer={<Btn kind="pri" type="submit" form={form} busy={busy} disabled={!page}>{t('common.add')}</Btn>}>
      <form id={form} className="form" noValidate onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <p>{t('shop.putOnText')}</p>
        {pages.error ? <ErrorBox error={pages.error} onRetry={pages.reload} /> : !pages.data ? <Loading /> : <Field label={t('shop.whichPage')} error={errs.page}><select className="inp" value={page?.id} onChange={(e) => setChosen(e.target.value)}>{pages.data.map((x) => <option key={x.id} value={x.id}>{many ? `${x.title} (${x.locale.toUpperCase()})` : x.title}</option>)}</select></Field>}
      </form>
    </FormModal>
  );
}
