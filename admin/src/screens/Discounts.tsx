// The discount codes of a product: what each takes off, how often it was used and by whom, its private link, and the switch. Like the prices they count at once. Only whoever may publish sees
// them, because whoever knows a code can use it.
import { useId, useState } from 'react';
import { localHost } from '../../../src/core/domain';
import { useSiteFmt } from '../lib/fmt';
import { Said } from '../lib/refused';
import { siteHref } from '../lib/router';
import { useSite } from '../lib/session';
import { amountIn, codeOf, MAX_USES, moneyIn, readDiscounts, readOrders, typedAmount, worthIn, type Discount, type Mode, type ProductMore } from '../lib/shop';
import { useI18n, useT } from '../i18n';
import { DateInput } from '../ui/DateInput';
import { FormModal, useCreate } from '../ui/FormModal';
import { Btn, Card, CopyBtn, ErrorBox, Field, Icon, Loading, Modal, Switch, Tag, useAction, useConfirm, useToast } from '../ui/kit';
import { Drop } from '../ui/parts';
import { AmountField, OrderTags, useKept } from '../ui/Shop';
import { loc, same } from './shared';

const TAG = { usable: 'ok', off: 'mute', expired: 'mute', used_up: 'info' } as const;
const linkOf = (d: Discount, product: string) => d.links.find((x) => x.product === product)?.url;

export function Discounts({ product: p, mode }: { product: ProductMore; mode: Mode | null }) {
  const { t, lang } = useI18n();
  const site = useSite();
  const fmt = useSiteFmt();
  const run = useAction();
  const toast = useToast();
  const confirm = useConfirm();
  const load = useKept(() => readDiscounts(site.call, p), [site.slug, p.id, p.currency]);
  const [asked, setAsked] = useState<{ of: 'form' | 'orders'; discount?: Discount }>(), [turning, setTurning] = useState('');
  const close = () => { setAsked(undefined); load.reload(); };
  const turn = async (d: Discount, on: boolean) => {
    setTurning(d.code);
    await run(() => site.call('discounts.update', { code: d.code, on }), t(on ? 'shop.code.isOn' : 'shop.code.isOff'));
    setTurning('');
    load.reload();
  };
  /** A code that an order names stays, and so does one with which somebody can still pay: then the switch does what is meant. */
  const remove = async (d: Discount) => {
    const named = await run(() => readOrders(site.call, { code: d.code }, 1), '');
    if (!named) return;
    const ordered = named.total > 0;
    if ((ordered || named.counts.unfinished) && !d.on) toast(t(ordered ? 'refused.code.inUse' : 'refused.code.unpaid'), 'info');
    else if (ordered || named.counts.unfinished) { if (await confirm(t(ordered ? 'shop.code.keepAsk' : 'shop.code.unpaidAsk', { code: d.code }), { ok: t('shop.code.turnOff') })) await turn(d, false); }
    else if (await confirm(t('shop.code.deleteAsk', { code: d.code }), { danger: true, ok: t('common.delete') }) && await run(() => site.call('discounts.delete', { code: d.code }), t('shop.code.deleted'))) load.reload();
  };
  // Visitors of a domain get no checkout from the sandbox, also not with a code: everybody can have a test account there.
  const shut = mode === 'sandbox' && !!site.info?.domains.some((x) => !localHost(x));
  const about = !p.onSale ? <p className="note"><Icon name="info" /><span>{t('shop.codes.noLink')}</span></p> : shut ? <p className="note warn"><Icon name="warn" /><span>{t('shop.codes.sandbox')}</span></p> : null;
  return (
    <>
      <Card title={t('shop.codes')} pad={false} actions={<Btn small icon="plus" onClick={() => setAsked({ of: 'form' })}>{t('shop.code.new')}</Btn>}>
        {load.error ? <div className="box-b"><ErrorBox error={load.error} onRetry={load.reload} /></div> : !load.data ? <Loading /> : !load.data.length ? <div className="nothing"><Icon name="tag" size={28} /><p>{t('shop.codes.empty')}</p></div> : <>
          <div className="box-b stack"><p className="hint">{t('shop.codes.atOnce')}</p>{about}</div>
          <ul className="rows versions codes">{load.data.map((d) => {
            const link = linkOf(d, p.id);
            return (
              <li key={d.code}>
                <div className="grow">
                  <p className="row wrap"><b>{d.code}</b><Tag kind={TAG[d.state]}>{t('shop.code.s.' + d.state)}</Tag></p>
                  <p>{t('shop.code.less', { value: worthIn(lang, d) })}</p>
                  <p className="sub">{[t('shop.code.used', { used: d.used, all: d.uses }), d.until ? t('shop.code.until', { day: fmt.day(d.until) }) : t('shop.code.noEnd'), !d.product && t('shop.code.everywhere'), d.renewals && t('shop.code.renews')].filter(Boolean).join(' · ')}</p>
                  {d.note && <p className="clamp wrap-any">{d.note}</p>}
                  <div className="row wrap">{link && <CopyBtn text={link} label={t('shop.code.copyLink')} />}<Btn small onClick={() => setAsked({ of: 'orders', discount: d })}>{t('shop.code.orders')}</Btn></div>
                </div>
                <Switch on={d.on} disabled={!!turning} label={t('shop.code.switch', { code: d.code })} onChange={(on) => void turn(d, on)} />
                <Drop className="icon-btn" label={<><Icon name="dots" /><span className="vh">{t('list.moreOf', { name: d.code })}</span></>}>{(done) => <>
                  <button type="button" className="drop-i" onClick={() => { done(); setAsked({ of: 'form', discount: d }); }}><Icon name="edit" size={17} />{t('common.edit')}</button>
                  <button type="button" className="drop-i bad" onClick={() => { done(); void remove(d); }}><Icon name="trash" size={17} />{t('common.delete')}</button>
                </>}</Drop>
              </li>
            );
          })}</ul>
        </>}
      </Card>
      {asked?.of === 'form' && <DiscountDialog product={p} discount={asked.discount} about={about} onClose={close} />}
      {asked?.of === 'orders' && <CodeOrders discount={asked.discount!} onClose={close} />}
    </>
  );
}

/** A new code, or the terms of one that is there. What is typed starts from the code as it was when the dialog opened, and only what was changed is sent: what somebody else changed meanwhile stays. */
function DiscountDialog({ product: p, discount: d, about, onClose }: { product: ProductMore; discount?: Discount; about: React.ReactNode; onClose: () => void }) {
  const { t, lang } = useI18n();
  const site = useSite();
  const form = useId();
  const [start] = useState({
    code: d?.code ?? '', kind: d && d.percent === null ? 'amount' : 'percent', percent: d?.percent ? String(d.percent) : '', amount: d?.amount ? typedAmount(lang, d.amount, p.currency) : '',
    every: !!d && d.product === null, uses: String(d?.uses ?? 1), until: d?.until ?? '', renewals: d?.renewals ?? false, note: d?.note ?? '',
  });
  const [f, setF] = useState(start), [made, setMade] = useState<Discount>();
  const set = (patch: Partial<typeof f>) => setF((x) => ({ ...x, ...patch }));
  const { errs, busy, create } = useCreate(['code', 'percent', 'amount', 'currency', 'product', 'uses', 'until', 'renewals', 'note']);
  const percentOf = (text: string) => { const n = Number(/^(\d{1,3})\s*%?$/.exec(text.trim())?.[1]); return n >= 1 && n <= 100 ? n : undefined; };
  const inputOf = (x: typeof f): Record<string, unknown> => {
    const uses = /^[1-9]\d{0,6}$/.test(x.uses.trim()) ? Number(x.uses) : 0, percent = percentOf(x.percent), amount = amountIn(x.amount, p.currency);
    if (x.kind === 'percent' && !percent) throw new Said(t('shop.code.badPercent'), 'percent');
    if (x.kind === 'amount' && !amount) throw new Said(t('shop.badAmount'), 'amount');
    if (!uses || uses > MAX_USES) throw new Said(t('shop.code.badUses', { max: MAX_USES }), 'uses');
    return { ...(x.kind === 'percent' ? { percent } : { amount }), product: x.every ? null : p.id, uses, until: x.until || null, renewals: x.renewals, note: x.note.trim() };
  };
  const save = async () => {
    const saved = await create(async () => {
      const code = f.code.trim(), input = inputOf(f);
      if (!d) {
        if (code && !codeOf(code)) throw new Said(t('shop.code.bad'), 'code');
        return site.call<Discount>('discounts.create', { ...input, ...(input.amount ? { currency: p.currency } : {}), ...(code ? { code } : {}) });
      }
      const was = inputOf(start), changed = Object.fromEntries(Object.entries(input).filter(([k, v]) => !same(v, was[k])));
      return Object.keys(changed).length ? site.call<Discount>('discounts.update', { code: d.code, ...changed, ...(changed.amount ? { currency: p.currency } : {}) }) : d;
    }, t(d ? 'shop.saved' : 'shop.code.isOn'));
    if (!saved) return;
    if (d) onClose(); else setMade(saved);
  };
  if (made) {
    const link = linkOf(made, p.id);
    return (
      <Modal title={t('shop.code.made')} onClose={onClose} footer={<Btn kind="pri" onClick={onClose}>{t('common.done')}</Btn>}>
        <div className="stack">
          <p>{t('shop.code.madeText')}</p>
          <Copied label={t('shop.code.name')} text={made.code} copy={t('shop.code.copyCode')} />
          {link && <Copied label={t('shop.code.link')} text={link} copy={t('shop.code.copyLink')} />}
          {about}
        </div>
      </Modal>
    );
  }
  const free = f.kind === 'percent' ? percentOf(f.percent) === 100 : (amountIn(f.amount, p.currency) ?? 0) >= p.now.price;
  return (
    <FormModal dirty={!same(f, start)} title={d ? t('shop.code.of', { code: d.code }) : t('shop.code.new')} onClose={onClose} errs={errs} footer={<Btn kind="pri" type="submit" form={form} busy={busy}>{t(d ? 'common.save' : 'common.create')}</Btn>}>
      <form id={form} className="form" noValidate onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <Field label={t('shop.code.name')} hint={t(d ? 'shop.code.fixed' : 'shop.code.nameHint')} error={errs.code}><input className="inp mono" autoFocus={!d} readOnly={!!d} maxLength={40} autoComplete="off" autoCapitalize="characters" spellCheck={false} value={f.code} onChange={(e) => set({ code: e.target.value })} /></Field>
        <div className="grid g2">
          <Field label={t('shop.code.kind')}><select className="inp" value={f.kind} onChange={(e) => set({ kind: e.target.value })}>{['percent', 'amount'].map((x) => <option key={x} value={x}>{t('shop.code.kind.' + x)}</option>)}</select></Field>
          {f.kind === 'percent' ? <Field label={t('shop.code.percent')} error={errs.percent}><input className="inp" inputMode="numeric" autoComplete="off" value={f.percent} onChange={(e) => set({ percent: e.target.value })} /></Field>
            : <AmountField label={t('shop.code.amount')} value={f.amount} currency={p.currency} onChange={(amount) => set({ amount })} error={errs.amount ?? errs.currency} />}
        </div>
        {free && <p className="note warn" role="status"><Icon name="warn" /><span>{t('shop.code.free')}</span></p>}
        <Field label={t('shop.code.for')} hint={f.kind === 'amount' && f.every ? t('shop.code.forHint', { currency: p.currency }) : undefined} error={errs.product}><select className="inp" value={f.every ? 'every' : 'one'} onChange={(e) => set({ every: e.target.value === 'every' })}><option value="one">{t('shop.code.for.one', { name: loc(p.name, site.locale) })}</option><option value="every">{t('shop.code.for.every')}</option></select></Field>
        <div className="grid g2">
          <Field label={t('shop.code.uses')} hint={d ? t('shop.code.usesHint', { used: d.used }) : undefined} error={errs.uses}><input className="inp" inputMode="numeric" autoComplete="off" value={f.uses} onChange={(e) => set({ uses: e.target.value })} /></Field>
          <Field label={t('shop.code.lastDay')} hint={t('shop.code.lastDayHint')} error={errs.until}><DateInput value={f.until} onChange={(e) => set({ until: e.target.value })} /></Field>
        </div>
        <label className="check"><input type="checkbox" checked={f.renewals} onChange={(e) => set({ renewals: e.target.checked })} /><span>{t('shop.code.renewals')}<span className="hint block">{t('shop.code.renewalsHint')}</span></span></label>
        <Field label={t('leads.notes')} error={errs.note}><input className="inp" maxLength={2000} placeholder={t('order.notePh')} value={f.note} onChange={(e) => set({ note: e.target.value })} /></Field>
      </form>
    </FormModal>
  );
}

const Copied = ({ label, text, copy }: { label: string; text: string; copy: string }) => <div className="field"><span className="lbl">{label}</span><div className="row wrap"><code className="grow">{text}</code><CopyBtn text={text} label={copy} /></div></div>;

const PAGE = 50;
/** Who has used it: every order with it, also one whose money went back, each with how it stands. Who did not finish paying has not used it. */
function CodeOrders({ discount: d, onClose }: { discount: Discount; onClose: () => void }) {
  const { t, lang } = useI18n();
  const site = useSite();
  const fmt = useSiteFmt();
  const [size, setSize] = useState(PAGE);
  const load = useKept(() => readOrders(site.call, { code: d.code }, size), [d.code, size]);
  return (
    <Modal title={t('shop.code.of', { code: d.code })} onClose={onClose} footer={<Btn onClick={onClose}>{t('common.close')}</Btn>}>
      {load.error ? <ErrorBox error={load.error} onRetry={load.reload} /> : !load.data ? <Loading /> : !load.data.orders.length ? <p>{t('shop.code.nobody')}</p> : (
        <div className="stack">
          <ul className="rows flush code-orders">{load.data.orders.map((x) => (
            <li key={x.id}>
              <a className="whole grow" href={siteHref(site.slug, 'orders', x.id)}><b>{t('order.nr', { nr: String(x.number) })}</b><span className="block wrap-any">{x.email}</span><span className="sub block">{[fmt.dateOnly(x.createdAt), moneyIn(lang, x.amount, x.currency)].join(' · ')}</span></a>
              <OrderTags of={x} />
            </li>
          ))}</ul>
          {load.data.total > load.data.orders.length && <Btn busy={load.loading} onClick={() => setSize((x) => x + PAGE)}>{t('req.older')}</Btn>}
        </div>
      )}
    </Modal>
  );
}
