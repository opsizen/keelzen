// What the screens of selling share: the mark of a test, the state of an order, a field for an amount, and who may do something when this person may not.
import { useRef, type ReactNode } from 'react';
import { useFresh, useSession } from '../lib/session';
import { amountIn, CURRENCIES, isTest, moneyIn, type Mode, type Order, type Status } from '../lib/shop';
import { currencyNames } from '../lib/places';
import { useI18n, useT } from '../i18n';
import { Field, Icon, Tag, useLoad } from './kit';
import './Shop.css';

/** Like useLoad, and read again whenever something may have changed. What was read stays when the website does not answer once: below it somebody types, or sends a file. */
export function useKept<T>(fn: () => Promise<T>, deps: unknown[]) {
  const load = useLoad(fn, deps), kept = useRef<T>(undefined);
  if (load.data !== undefined) kept.current = load.data;
  useFresh(load.reload);
  return { ...load, data: kept.current, error: kept.current === undefined ? load.error : undefined };
}

/** Stands above everything while no real money moves, so that nobody takes a test for a sale. */
export function TestMark({ mode }: { mode: Mode | null | undefined }) {
  const t = useT();
  if (!isTest(mode)) return null;
  return <div className="test-mark" role="note"><Icon name="warn" size={22} /><div className="grow"><b>{t('shop.test')}</b><p>{t('shop.test.' + mode)}</p></div></div>;
}

const TAG: Record<Status, 'ok' | 'warn' | 'bad' | 'info' | 'mute' | 'waits'> = { paid: 'ok', pending: 'warn', open: 'mute', refused: 'mute', launch_over: 'mute', expired: 'mute', refunded: 'info', review: 'bad' };
/** How an order stands. That the email did not arrive, or a refund is under way, matters more than that it is paid. */
export function OrderTags({ of: x }: { of: Order }) {
  const t = useT();
  return (
    <span className="row wrap order-t">
      {x.test && <Tag kind="waits">{t('order.test')}</Tag>}
      {x.look && x.status !== 'review' && <Tag kind="bad">{t('order.look')}</Tag>}
      <Tag kind={TAG[x.status]}>{t('order.s.' + x.status)}</Tag>
    </span>
  );
}

/** What is typed, and below it how buyers read it: "1.900" can be meant in two ways. */
export function AmountField({ label, value, currency, onChange, hint, error, placeholder }: { label: string; value: string; currency: string; onChange: (v: string) => void; hint?: string; error?: string; placeholder?: string }) {
  const { t, lang } = useI18n();
  const amount = amountIn(value, currency);
  return (
    <Field label={t('shop.in', { label, currency })} error={error} hint={amount === undefined ? hint : moneyIn(lang, amount, currency)}>
      <input className="inp" inputMode="decimal" autoComplete="off" value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
    </Field>
  );
}

/** The currencies that PayPal takes. */
export function CurrencyField({ value, onChange, error }: { value: string; onChange: (v: string) => void; error?: string }) {
  const { t, lang } = useI18n();
  const name = currencyNames(lang);
  return <Field label={t('settings.currency')} error={error}><select className="inp" value={value} onChange={(e) => onChange(e.target.value)}>{CURRENCIES.map((c) => <option key={c} value={c}>{`${name(c)} (${c})`}</option>)}</select></Field>;
}

/** `children` for whoever may run `cmd`, and for others who can do it. */
export function Allowed({ cmd, children }: { cmd: string; children: ReactNode }) {
  const t = useT();
  const s = useSession();
  const command = s.commands.get(cmd);
  return s.can(cmd) ? <>{children}</> : command ? <span className="sub">{t('shop.who', { role: t('role.' + command.scope) })}</span> : null;
}
