// The account at PayPal that gets the money, for admins alone: which one it is, whether it answers, and where a test can be bought. The secret goes in and never comes back.
import { useId, useState } from 'react';
import { useSiteFmt } from '../lib/fmt';
import { useSite } from '../lib/session';
import { type PayPal } from '../lib/shop';
import { useT } from '../i18n';
import { FormModal, useCreate } from '../ui/FormModal';
import { Btn, Card, CopyBtn, Field, Icon, Support, Tag, useAction, useToast } from '../ui/kit';

/** What PayPal and the server say about the call back, in words; a sale does not depend on it. */
function useProblem() {
  const t = useT();
  const toast = useToast();
  return ({ problem, webhook }: PayPal) => { if (problem) toast(t(webhook ? 'shop.paypal.notTold' : 'shop.paypal.noDomain'), 'info', webhook ? problem : undefined); };
}

export function PayPalCard({ paypal: x, nameOf, onChange, reload }: { paypal: PayPal; nameOf: (product: string) => string; onChange: () => void; reload: () => void }) {
  const t = useT();
  const site = useSite();
  const fmt = useSiteFmt();
  const run = useAction();
  const said = useProblem();
  const [testing, setTesting] = useState(false);
  const account = x.mode === 'sandbox' || x.mode === 'live' ? x[x.mode] : undefined;
  const test = async () => {
    setTesting(true);
    const r = await run(() => site.call<PayPal>('paypal.check'), t('shop.paypal.works'));
    setTesting(false);
    if (r) { said(r); reload(); }
  };
  return (
    <Card title={<>PayPal {x.connected ? <Tag kind={x.mode === 'live' ? 'ok' : 'waits'}>{t('shop.mode.' + x.mode)}</Tag> : <Tag kind="warn">{t('shop.paypal.none')}</Tag>}</>}>
      <div className="stack">
        {account?.clientId && <dl className="meta"><dt>{t('shop.paypal.id')}</dt><dd>{`${account.clientId.slice(0, 8)}…`}</dd><dt>{t('shop.paypal.secret')}</dt><dd>{t(account.secretSet ? 'shop.paypal.stored' : 'shop.paypal.lacks')}</dd></dl>}
        {x.connected && x.mode !== 'practice' && !x.webhook?.registered && <p className="hint">{t(x.webhook ? 'shop.paypal.notTold' : 'shop.paypal.noDomain')}</p>}
        {x.test && (x.test.addresses.length ? x.test.addresses.map((a) => <div key={a.product} className="note"><div className="grow"><b>{t('shop.paypal.tryIt', { name: nameOf(a.product) })}</b><p>{t('shop.paypal.tryMore', { until: fmt.date(x.test!.until) })}</p><div className="row wrap"><a className="btn sm" href={a.url} target="_blank" rel="noopener"><Icon name="ext" size={15} />{t('common.open')}</a><CopyBtn text={a.url} /></div></div></div>) : <p className="hint">{t('shop.paypal.tryNone')}</p>)}
        <div className="row wrap">
          {x.mode !== 'practice' && <Btn kind={x.connected ? 'default' : 'pri'} icon="gear" onClick={onChange}>{t(x.connected ? 'mail.change' : 'shop.paypal.connect')}</Btn>}
          {x.connected && <Btn busy={testing} onClick={() => void test()}>{t('shop.paypal.test')}</Btn>}
        </div>
      </div>
    </Card>
  );
}

/** `live`: somebody came from the step that takes real payments. */
export function PayPalDialog({ paypal: x, live = false, onClose }: { paypal: PayPal; live?: boolean; onClose: () => void }) {
  const t = useT();
  const site = useSite();
  const said = useProblem();
  const form = useId();
  const first = live || x.mode === 'live' ? 'live' as const : 'sandbox' as const;
  const [mode, setMode] = useState(first), [ids, setIds] = useState({ sandbox: x.sandbox.clientId ?? '', live: x.live.clientId ?? '' }), [secret, setSecret] = useState('');
  const { errs, busy, create } = useCreate(['clientId', 'secret', 'mode']);
  const kept = x[mode].secretSet && ids[mode].trim() === x[mode].clientId;
  const save = async () => {
    const r = await create(() => site.call<PayPal>('paypal.set', { mode, ...(ids[mode].trim() ? { clientId: ids[mode].trim() } : {}), ...(secret.trim() ? { secret: secret.trim() } : {}) }), t('shop.paypal.connected'));
    if (r) { said(r); onClose(); }
  };
  return (
    <FormModal dirty={!!secret || ids[mode] !== (x[mode].clientId ?? '')} title={t('shop.paypal.connect')} onClose={onClose} errs={errs} footer={<Btn kind="pri" type="submit" form={form} busy={busy}>{t('shop.paypal.save')}</Btn>}>
      <form id={form} className="form" noValidate onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <fieldset>
          <legend className="vh">{t('shop.paypal.which')}</legend>
          {(['sandbox', 'live'] as const).map((m) => <label key={m} className="choice"><input type="radio" name="mode" checked={mode === m} onChange={() => { setMode(m); setSecret(''); }} /><span><b>{t('shop.mode.' + m)}</b><span className="hint">{t(`shop.mode.${m}.why`)}</span></span></label>)}
          {errs.mode && <span className="err">{errs.mode}</span>}
        </fieldset>
        <p>{t('shop.paypal.where')} <a href={`https://developer.paypal.com/dashboard/applications/${mode}`} target="_blank" rel="noopener noreferrer">{t('shop.paypal.dashboard')}</a></p>
        <Field label={t('shop.paypal.id')} error={errs.clientId}><input className="inp mono" autoComplete="off" spellCheck={false} value={ids[mode]} onChange={(e) => setIds({ ...ids, [mode]: e.target.value })} /></Field>
        <Field label={t('shop.paypal.secret')} hint={t(kept ? 'mail.secretKept' : 'mail.secretNew')} error={errs.secret}><input className="inp mono" type="password" autoComplete="new-password" value={secret} onChange={(e) => setSecret(e.target.value)} /></Field>
        {errs.details && !errs.form && <Support text={errs.details} />}
      </form>
    </FormModal>
  );
}
