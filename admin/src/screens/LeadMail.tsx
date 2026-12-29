// Email about new requests, a card on the screen Forms: is it on, who gets it, how the last one went, and which forms nobody hears
// of. The settings, the addresses and the test are for admin tokens; others see the state and the warning. A stored key never comes back.
import { useState, type ReactNode } from 'react';
import { ApiError } from '../lib/api';
import { useSession, useSite } from '../lib/session';
import { useSiteFmt } from '../lib/fmt';
import { rowOf, typedList } from '../lib/langs';
import type { Remarked } from '../lib/refused';
import { useI18n, useT } from '../i18n';
import { FormModal } from '../ui/FormModal';
import { Btn, Card, Field, Icon, Support, Tag, fieldErrors, useAction, useRemarks, useToast } from '../ui/kit';

type Provider = 'none' | 'cloudflare' | 'resend' | 'webhook' | 'log';
type Why = 'setup' | 'refused' | 'unreachable' | 'partly' | 'no_recipients' | 'unknown';
type Unheard = 'off' | 'log' | 'cannot_send' | 'no_recipients';
export interface Notifications {
  state: 'off' | 'on' | 'failed';
  provider: Provider;
  from: string | null;
  to: string[];
  /** Who gets the leads when `to` is empty: the email of the business that an admin allowed. */
  fallback: string | null;
  /** The email of the business as it is in the settings now. While it is off, it is the fallback. */
  businessEmail: string | null;
  secretSet: boolean;
  /** `unapproved`: the addresses that the form names and no admin has allowed, so its requests do not go there. */
  recipients: { form: string; to: string[]; unapproved?: string[] }[];
  deliveries: { sent: number; pending: number; failed: number };
  last: { at: string; kind: 'test' | 'lead'; ok: boolean; to: string[]; error: string | null; fix: string | null } | null;
  /** What keeps email from going out, said without addresses; for those who may not see `last` and `obstacle`. */
  problem?: { why: Why; text: string } | null;
  /** Why no email can go out now. */
  obstacle: string | null;
  unheard: { form: string; why: Unheard }[];
  /** null: this installation does not run on Cloudflare Workers. */
  cloudflare: { ready: boolean; todo: string | null } | null;
  /** Through Cloudflare: whether email reaches every address, as buyers need it, and not only those that are confirmed there. null: another way, without that limit. */
  anyRecipient?: boolean | null;
}

const WARNING: Record<Unheard, string> = { off: 'mail.unheardOff', log: 'mail.unheardLog', cannot_send: 'mail.unheardCannot', no_recipients: 'mail.unheardNoAddress' };
const unique = (list: string[]) => [...new Set(list)];
const unapproved = (data: Notifications) => data.recipients.flatMap((r) => (r.unapproved ? [{ form: r.form, to: unique(r.unapproved) }] : []));

/** `reload`: read the state again. `actions`: what else can be done about emails that failed. `nameOf`: the name of a form for a person. */
export function LeadMail({ data, reload, actions, nameOf = (form) => form }: { data: Notifications; reload: () => void; actions?: ReactNode; nameOf?: (form: string) => string }) {
  const { t, lang } = useI18n();
  const s = useSession();
  const site = useSite();
  const fmt = useSiteFmt();
  const run = useAction();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [testing, setTesting] = useState(false);
  const admin = s.can('notifications.set');
  const off = data.provider === 'none', logged = data.provider === 'log';
  const { last, deliveries } = data;
  /** What the server and the email service said; only an admin gets it. */
  const said = admin ? [...new Set([data.obstacle, last?.error, last?.fix])].filter(Boolean) : [];
  const test = async () => {
    setTesting(true);
    const r = await run(() => site.call<{ to: string[]; missed?: string }>('notifications.test'), '');
    if (r?.missed) toast(t('mail.why.partly'), 'bad', r.missed); else if (r) toast(logged ? t('mail.testLogged') : t('mail.testSent', { to: r.to }));
    setTesting(false);
    reload();
  };
  const defaults = data.to.length ? data.to : data.fallback ? [data.fallback] : [];
  const others = data.recipients.filter((r) => r.to.length && r.to.join() !== defaults.join());
  return (
    <Card title={<>{t('mail.title')} {data.state === 'on' ? <Tag kind="ok">{t('mail.on')}</Tag> : data.state === 'off' ? <Tag kind="warn">{t('mail.off')}</Tag> : <Tag kind="bad">{t('mail.failed')}</Tag>}</>}
      actions={admin && <>
        {!off && s.can('notifications.test') && <Btn small icon="send" busy={testing} onClick={test}>{t('mail.test')}</Btn>}
        <Btn small kind={off ? 'pri' : 'default'} icon="gear" onClick={() => setOpen(true)}>{t(off ? 'mail.setUp' : 'mail.change')}</Btn>
      </>}>
      <div className="stack">
        {(Object.keys(WARNING) as Unheard[]).map((why) => {
          const forms = data.unheard.filter((u) => u.why === why).map((u) => nameOf(u.form));
          return forms.length > 0 && (
            <div key={why} className="note warn" role="alert">
              <Icon name="warn" />
              <div className="grow"><b>{t(WARNING[why], { forms: forms })}</b>{!admin && <p>{t('mail.askAdmin')}</p>}</div>
            </div>
          );
        })}
        {data.problem && (admin || !data.unheard.length) && (
          <div className="note bad" role="alert"><Icon name="warn" /><div className="grow">
            <b>{t('mail.why.' + data.problem.why)}</b>
            {!admin && <p>{t('mail.askRepair')}</p>}
            {admin && last?.kind === 'lead' && !last.ok && <p>{t('mail.kept')}{deliveries.pending > 0 && ` ${t('mail.retrying')}`}</p>}
            {said.length > 0 && <Support text={said.join(' ')} />}
          </div></div>
        )}
        {off && data.unheard.length === 0 && <p className="hint">{t('mail.offHint')}</p>}
        {admin && !off && (
          <>
            <dl className="meta">
              <dt>{t('mail.via')}</dt><dd>{t('mail.provider.' + data.provider)}</dd>
              {data.from && <><dt>{t('mail.from')}</dt><dd>{data.from}</dd></>}
              {!logged && <><dt>{t('mail.to')}</dt><dd>{defaults.length ? rowOf(defaults, lang) : <span className="sub">{t('mail.nobody')}</span>}{others.map((r) => <span key={r.form} className="block">{t('common.pair', { label: nameOf(r.form), value: rowOf(unique(r.to), lang) })}</span>)}
                {unapproved(data).map((r) => <span key={r.form} className="block warn-t">{t('mail.notAllowed', { form: nameOf(r.form), to: r.to })}</span>)}</dd></>}
              {!logged && <><dt>{t('mail.last')}</dt><dd>{!last ? <span className="sub">{t('mail.lastNone')}</span> : <>
                <Tag kind={last.ok ? 'ok' : 'bad'}>{t(`mail.last${last.kind === 'test' ? 'Test' : 'Lead'}${last.ok ? '' : 'Failed'}`)}</Tag> <span className="sub">{[fmt.date(last.at), ...(last.ok ? last.to : [])].join(' · ')}</span>
              </>}</dd></>}
            </dl>
          </>
        )}
        {(off ? 0 : deliveries.sent) + deliveries.pending + deliveries.failed > 0 && (
          <div className="row wrap">
            <span className="sub">{[!off && deliveries.sent > 0 && t('mail.sentN', { n: deliveries.sent }), deliveries.pending > 0 && t('mail.waitsN', { n: deliveries.pending })].filter(Boolean).join(' · ')}</span>
            {deliveries.failed > 0 && <Tag kind="bad">{t('leads.failedN', { n: deliveries.failed })}</Tag>}
            {actions}
          </div>
        )}
      </div>
      {open && <MailSettings data={data} nameOf={nameOf} reload={reload} onClose={() => setOpen(false)} onSaved={() => { setOpen(false); reload(); }} />}
    </Card>
  );
}

/** The domain that the website is on, for a sender; addresses on workers.dev cannot send. */
function domainOf(site: ReturnType<typeof useSite>): string | undefined {
  const own = [site.info?.settings.primaryDomain as string | undefined, ...(site.info?.domains ?? [])].find((d) => d && d.includes('.') && !d.endsWith('.workers.dev'));
  return own?.replace(/^www\./, '');
}

function MailSettings({ data, nameOf, reload, onClose, onSaved }: { data: Notifications; nameOf: (form: string) => string; reload: () => void; onClose: () => void; onSaved: () => void }) {
  const t = useT();
  const site = useSite();
  const run = useAction();
  const remarks = useRemarks();
  const domain = domainOf(site);
  const example = `${(site.info?.settings.name ?? '').replace(/[<>"\r\n]/g, '').trim()} <website@${domain ?? 'example.com'}>`;
  const [start] = useState({ provider: (data.provider !== 'none' ? data.provider : data.cloudflare ? 'cloudflare' : 'resend') as Provider, from: data.from ?? (domain ? example : ''), to: data.to.join('\n'), secret: '', allow: [] as string[], useNow: false, anyone: !!data.anyRecipient });
  const [f, setF] = useState(start);
  const [errs, setErrs] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const set = (patch: Partial<typeof f>) => { setF((x) => ({ ...x, ...patch })); setErrs({}); };
  const dirty = (Object.keys(f) as (keyof typeof f)[]).some((k) => String(f[k]) !== String(start[k]));
  const providers: Provider[] = ['none', ...(data.cloudflare || data.provider === 'cloudflare' ? ['cloudflare' as const] : []), 'resend', 'webhook', ...(data.provider === 'log' ? ['log' as const] : [])];
  const todo = f.provider === 'cloudflare' ? data.cloudflare?.todo : null;
  const asks = unapproved(data);
  const allowed = asks.filter((r) => f.allow.includes(r.form));
  // Without an address here, those who got the requests go on getting them. When the email of the business is another one by now, the admin
  // sees both and chooses, because everybody who may edit the settings can have changed it.
  const typed = typedList(f.to), { fallback, businessEmail: now } = data, on = data.provider !== 'none';
  const choose = on && !typed.length && !!now && now !== fallback && (!!fallback || !data.to.length);
  const takesNow = !on || f.useNow || now === fallback || (!fallback && data.to.length > 0);
  const empty = takesNow ? now : fallback;
  /** What the save says about who gets the requests: nothing when the admin left that as it was. */
  const recipients = () => {
    if (typed.length) return typed.join() === data.to.join() ? {} : { to: typed };
    if (on && !data.to.length && !f.useNow) return {};
    return takesNow ? { to: null, businessEmail: now } : { to: [fallback] };
  };
  const needsSecret = f.provider === 'resend' || f.provider === 'webhook';
  const kept = needsSecret && data.secretSet && data.provider === f.provider;
  const save = async () => {
    const input = f.provider === 'none' ? { provider: 'none' } : {
      provider: f.provider, ...recipients(),
      ...(f.from.trim() || data.from ? { from: f.from.trim() || null } : {}),
      ...(needsSecret && f.secret.trim() ? { secret: f.secret.trim() } : {}),
      ...(allowed.length ? { approve: allowed } : {}), ...(f.provider === 'cloudflare' && f.anyone !== start.anyone ? { anyRecipient: f.anyone } : {}),
    };
    setBusy(true);
    const r = await run(async () => {
      try { return await site.call<Remarked>('notifications.set', input); } catch (e) {
        setErrs(fieldErrors(e, t));
        // A form or the business names another address by now: ask about that one, with nothing allowed yet.
        if (e instanceof ApiError && e.code === 'recipients_changed') { set({ allow: [], useNow: false }); reload(); }
        throw e;
      }
    });
    setBusy(false);
    if (!r) return;
    remarks(r);
    onSaved();
  };
  return (
    <FormModal dirty={dirty} title={t('mail.title')} onClose={onClose} footer={<Btn kind="pri" busy={busy} disabled={!!todo} onClick={save}>{t('common.save')}</Btn>}>
      <div className="form">
        <Field label={t('mail.via')} error={errs.provider} hint={f.provider === 'none' ? t('mail.offHint') : t(`mail.${f.provider}Hint`)}>
          <select className="inp" value={f.provider} onChange={(e) => set({ provider: e.target.value as Provider, secret: '' })}>{providers.map((p) => <option key={p} value={p}>{t('mail.provider.' + p)}</option>)}</select>
        </Field>
        {todo && <div className="note warn" role="alert"><Icon name="warn" /><div className="grow">{t('refused.mailHost')}<Support text={todo} /></div></div>}
        {f.provider !== 'none' && !todo && <>
          {f.provider === 'cloudflare' && (!!site.info?.products || start.anyone) && <label className="check"><input type="checkbox" checked={f.anyone} onChange={(e) => set({ anyone: e.target.checked })} /><span>{t('mail.anyone')}<span className="hint block">{t('mail.anyoneHint')}</span></span></label>}
          {f.provider !== 'log' && <Field label={t('mail.from')} error={errs.from} hint={t('mail.fromHint', { example })}><input className="inp" value={f.from} onChange={(e) => set({ from: e.target.value })} /></Field>}
          <Field label={t('mail.to')} error={errs.to ?? Object.entries(errs).find(([k]) => k.startsWith('to.'))?.[1]} hint={!empty ? t('mail.toHint') : t(empty === now ? 'mail.toFallback' : 'mail.toEmpty', { email: empty })}><textarea className="inp" rows={3} value={f.to} onChange={(e) => set({ to: e.target.value })} /></Field>
          {choose && (
            <div className="note warn"><Icon name="warn" /><div className="grow">
              <b>{fallback ? t('mail.moved', { now, to: fallback }) : t('mail.movedNobody', { now })}</b>
              <label className="check"><input type="checkbox" checked={f.useNow} onChange={(e) => set({ useNow: e.target.checked })} /><span className="wrap-any">{t('mail.useNow', { now })}</span></label>
            </div></div>
          )}
          {asks.map((r) => (
            <div key={r.form} className="note warn"><Icon name="warn" /><div className="grow">
              <b>{t('mail.asks', { form: nameOf(r.form), to: r.to })}</b>
              <label className="check"><input type="checkbox" checked={f.allow.includes(r.form)} onChange={(e) => set({ allow: e.target.checked ? [...f.allow, r.form] : f.allow.filter((x) => x !== r.form) })} /><span className="wrap-any">{t('mail.allow', { form: nameOf(r.form), to: r.to })}</span></label>
            </div></div>
          ))}
          {needsSecret && <Field label={t(f.provider === 'resend' ? 'mail.apiKey' : 'mail.webhookUrl')} error={errs.secret} hint={t(kept ? 'mail.secretKept' : 'mail.secretNew')}><input className="inp mono" type="password" autoComplete="new-password" value={f.secret} onChange={(e) => set({ secret: e.target.value })} /></Field>}
        </>}
      </div>
    </FormModal>
  );
}
