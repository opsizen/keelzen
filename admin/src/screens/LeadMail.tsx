// Email about new requests, a card on the screen Forms & leads: is it on, who gets it, how the last one went, and which forms nobody hears
// of. The settings, the addresses and the test are for admin tokens; others see the state and the warning. A stored key never comes back.
import { useState, type ReactNode } from 'react';
import { ApiError } from '../lib/api';
import { useSession, useSite } from '../lib/session';
import { useSiteFmt } from '../lib/fmt';
import { useT } from '../i18n';
import { FormModal } from '../ui/FormModal';
import { Btn, Card, Field, Icon, Tag, fieldErrors, useAction, useToast } from '../ui/kit';

type Provider = 'none' | 'cloudflare' | 'resend' | 'webhook' | 'log';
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
  /** Why no email can go out now. */
  obstacle: string | null;
  unheard: { form: string; why: Unheard }[];
  /** null: this installation does not run on Cloudflare Workers. */
  cloudflare: { ready: boolean; todo: string | null } | null;
}

const WARNING: Record<Unheard, string> = { off: 'mail.unheardOff', log: 'mail.unheardLog', cannot_send: 'mail.unheardCannot', no_recipients: 'mail.unheardNoAddress' };
const unique = (list: string[]) => [...new Set(list)];
const addresses = (text: string) => text.split(/[\n,;]/).map((x) => x.trim()).filter(Boolean);
const unapproved = (data: Notifications) => data.recipients.flatMap((r) => (r.unapproved ? [{ form: r.form, to: unique(r.unapproved) }] : []));

/** `reload`: read the state again. `actions`: what else can be done about emails that failed. */
export function LeadMail({ data, reload, actions }: { data: Notifications; reload: () => void; actions?: ReactNode }) {
  const t = useT();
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
  const test = async () => {
    setTesting(true);
    const r = await run(() => site.call<{ to: string[]; missed?: string }>('notifications.test'), '');
    if (r) toast(r.missed ?? (logged ? t('mail.testLogged') : t('mail.testSent', { to: r.to.join(', ') })), r.missed ? 'bad' : 'ok');
    setTesting(false);
    reload();
  };
  const defaults = data.to.length ? data.to : data.fallback ? [data.fallback] : [];
  const others = data.recipients.filter((r) => r.to.length && r.to.join() !== defaults.join());
  return (
    <Card title={<>{t('mail.title')} {data.state === 'on' ? <Tag kind="ok">▲ {t('mail.on')}</Tag> : data.state === 'off' ? <Tag kind="warn">⚠ {t('mail.off')}</Tag> : <Tag kind="bad">▼ {t('mail.failed')}</Tag>}</>}
      actions={admin && <>
        {!off && s.can('notifications.test') && <Btn small icon="send" busy={testing} onClick={test}>{t('mail.test')}</Btn>}
        <Btn small kind={off ? 'pri' : 'default'} icon="gear" onClick={() => setOpen(true)}>{t(off ? 'mail.setUp' : 'mail.change')}</Btn>
      </>}>
      <div className="stack">
        {(Object.keys(WARNING) as Unheard[]).map((why) => {
          const forms = data.unheard.filter((u) => u.why === why).map((u) => u.form);
          return forms.length > 0 && (
            <div key={why} className="alert warn" role="alert">
              <Icon name="warn" />
              <div className="grow"><b>{t(WARNING[why], { forms: forms.join(', ') })}</b>{!admin && <p>{t('mail.askAdmin')}</p>}</div>
            </div>
          );
        })}
        {off && data.unheard.length === 0 && <p className="hint">{t('mail.offHint')}</p>}
        {admin && !off && (
          <>
            {data.obstacle && <Problem text={data.obstacle} />}
            <dl className="meta">
              <dt>{t('mail.via')}</dt><dd>{t('mail.provider.' + data.provider)}</dd>
              {data.from && <><dt>{t('mail.from')}</dt><dd>{data.from}</dd></>}
              {!logged && <><dt>{t('mail.to')}</dt><dd>{defaults.length ? defaults.join(', ') : <span className="sub">{t('mail.nobody')}</span>}{others.map((r) => <span key={r.form} className="block"><code>{r.form}</code> → {unique(r.to).join(', ')}</span>)}
                {unapproved(data).map((r) => <span key={r.form} className="block warn-t">⚠ {t('mail.notAllowed', { form: r.form, to: r.to.join(', ') })}</span>)}</dd></>}
              {!logged && <><dt>{t('mail.last')}</dt><dd>{!last ? <span className="sub">{t('mail.lastNone')}</span> : <>
                <span className={last.ok ? undefined : 'warn-t'}>{last.ok ? '▲' : '▼'} {t(`mail.last${last.kind === 'test' ? 'Test' : 'Lead'}${last.ok ? '' : 'Failed'}`)}</span> <span className="sub">· {fmt.date(last.at)}{last.ok && last.to.length > 0 && ` · ${last.to.join(', ')}`}</span>
              </>}</dd></>}
            </dl>
            {last?.error && last.error !== data.obstacle && <Problem text={last.error} fix={last.fix === data.obstacle ? null : last.fix}>{last.kind === 'lead' && <p>{t('mail.kept')}{deliveries.pending > 0 && ` ${t('mail.retrying')}`}</p>}</Problem>}
          </>
        )}
        {(!off || deliveries.sent + deliveries.pending + deliveries.failed > 0) && (
          <div className="row wrap">
            <span className="sub">{t('leads.deliveries', deliveries)}</span>
            {deliveries.failed > 0 && <Tag kind="bad">▼ {t('leads.failedN', { n: deliveries.failed })}</Tag>}
            {actions}
          </div>
        )}
      </div>
      {open && <MailSettings data={data} reload={reload} onClose={() => setOpen(false)} onSaved={() => { setOpen(false); reload(); }} />}
    </Card>
  );
}

function Problem({ text, fix, children }: { text: string; fix?: string | null; children?: ReactNode }) {
  const t = useT();
  return <div className="alert bad" role="alert"><Icon name="warn" /><div className="grow mail-error"><b>{text}</b>{fix && <p className="fix">{t('common.fix')}: {fix}</p>}{children}</div></div>;
}

/** The domain that the website is on, for a sender; addresses on workers.dev cannot send. */
function domainOf(site: ReturnType<typeof useSite>): string | undefined {
  const own = [site.info?.settings.primaryDomain as string | undefined, ...(site.info?.domains ?? [])].find((d) => d && d.includes('.') && !d.endsWith('.workers.dev'));
  return own?.replace(/^www\./, '');
}

function MailSettings({ data, reload, onClose, onSaved }: { data: Notifications; reload: () => void; onClose: () => void; onSaved: () => void }) {
  const t = useT();
  const site = useSite();
  const run = useAction();
  const toast = useToast();
  const domain = domainOf(site);
  const example = `${(site.info?.settings.name ?? '').replace(/[<>"\r\n]/g, '').trim()} <website@${domain ?? 'example.com'}>`;
  const [start] = useState({ provider: (data.provider !== 'none' ? data.provider : data.cloudflare ? 'cloudflare' : 'resend') as Provider, from: data.from ?? (domain ? example : ''), to: data.to.join('\n'), secret: '', allow: [] as string[], useNow: false });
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
  const typed = addresses(f.to), { fallback, businessEmail: now } = data, on = data.provider !== 'none';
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
      ...(allowed.length ? { approve: allowed } : {}),
    };
    setBusy(true);
    const r = await run(async () => {
      try { return await site.call<{ warnings?: string[] }>('notifications.set', input); } catch (e) {
        setErrs(fieldErrors(e, t));
        // A form or the business names another address by now: ask about that one, with nothing allowed yet.
        if (e instanceof ApiError && e.code === 'recipients_changed') { set({ allow: [], useNow: false }); reload(); }
        throw e;
      }
    });
    setBusy(false);
    if (!r) return;
    if (r.warnings?.length) toast(r.warnings.join(' '), 'info');
    onSaved();
  };
  return (
    <FormModal dirty={dirty} title={t('mail.title')} onClose={onClose} footer={<Btn kind="pri" busy={busy} disabled={!!todo} onClick={save}>{t('common.save')}</Btn>}>
      <div className="form">
        <Field label={t('mail.via')} error={errs.provider} hint={f.provider === 'none' ? t('mail.offHint') : t(`mail.${f.provider}Hint`)}>
          <select className="inp" value={f.provider} onChange={(e) => set({ provider: e.target.value as Provider, secret: '' })}>{providers.map((p) => <option key={p} value={p}>{t('mail.provider.' + p)}</option>)}</select>
        </Field>
        {todo && <div className="alert warn" role="alert"><Icon name="warn" /><div className="grow mail-error">{todo}</div></div>}
        {f.provider !== 'none' && !todo && <>
          {f.provider !== 'log' && <Field label={t('mail.from')} error={errs.from} hint={t('mail.fromHint', { example })}><input className="inp" value={f.from} onChange={(e) => set({ from: e.target.value })} /></Field>}
          <Field label={t('mail.to')} error={errs.to ?? Object.entries(errs).find(([k]) => k.startsWith('to.'))?.[1]} hint={!empty ? t('mail.toHint') : t(empty === now ? 'mail.toFallback' : 'mail.toEmpty', { email: empty })}><textarea className="inp" rows={3} value={f.to} onChange={(e) => set({ to: e.target.value })} /></Field>
          {choose && (
            <div className="alert warn">
              <Icon name="warn" />
              <div className="grow">
                <p>{fallback ? t('mail.moved', { now, to: fallback }) : t('mail.movedNobody', { now })}</p>
                <label className="check"><input type="checkbox" checked={f.useNow} onChange={(e) => set({ useNow: e.target.checked })} />{t('mail.useNow', { now })}</label>
              </div>
            </div>
          )}
          {asks.map((r) => (
            <div key={r.form} className="alert warn">
              <Icon name="warn" />
              <div className="grow">
                <p>{t('mail.asks', { form: r.form, to: r.to.join(', ') })}</p>
                <label className="check"><input type="checkbox" checked={f.allow.includes(r.form)} onChange={(e) => set({ allow: e.target.checked ? [...f.allow, r.form] : f.allow.filter((x) => x !== r.form) })} />{t('mail.allow', { form: r.form, to: r.to.join(', ') })}</label>
              </div>
            </div>
          ))}
          {needsSecret && <Field label={t(f.provider === 'resend' ? 'mail.apiKey' : 'mail.webhookUrl')} error={errs.secret} hint={t(kept ? 'mail.secretKept' : 'mail.secretNew')}><input className="inp mono" type="password" autoComplete="new-password" value={f.secret} onChange={(e) => set({ secret: e.target.value })} /></Field>}
        </>}
      </div>
    </FormModal>
  );
}
