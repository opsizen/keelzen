// The page behind an invitation link (#/invite/<secret>): who it is for, and the password they choose.
import { useState } from 'react';
import { ApiError, people, signedInAs } from '../lib/api';
import { refused } from '../lib/refused';
import { useI18n } from '../i18n';
import { Btn, ErrorBox, Field, Icon, Loading, PasswordField, useLoad } from '../ui/kit';
import { Door, HttpsNeeded, needsHttps } from './Login';

export function Invited({ secret, onAccept, onSignIn }: { secret: string; onAccept: (password: string, remember: boolean) => Promise<void>; onSignIn: () => void }) {
  const { t } = useI18n();
  const link = useLoad(() => people.invitation(secret), [secret]);
  const [password, setPassword] = useState('');
  const [remember, setRemember] = useState(false);
  const [busy, setBusy] = useState(false);
  const [ended, setEnded] = useState(false);
  const [errs, setErrs] = useState<Record<string, string>>({});
  const over = (e: unknown) => e instanceof ApiError && e.code === 'invitation_ended';
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErrs({});
    try { await onAccept(password, remember); } catch (x) { if (over(x)) setEnded(true); else setErrs(refused(x, t, ['password'])); } finally { setBusy(false); }
  };
  if (ended || over(link.error)) {
    return (
      <Door title={t('invite.ended')} onSubmit={(e) => { e.preventDefault(); onSignIn(); }}>
        <p>{t('invite.endedText')}</p>
        <Btn kind="pri" type="submit">{t('auth.signIn')}</Btn>
      </Door>
    );
  }
  if (link.error) return <Door title={t('invite.title')}><ErrorBox error={new Error(refused(link.error, t, []).form)} onRetry={link.reload} /></Door>;
  if (!link.data) return <Loading />;
  const { name, email, site, again } = link.data;
  return (
    <Door title={t('invite.title')} onSubmit={submit}>
      <p>{t(again ? 'invite.textAgain' : 'invite.text', { name, site: site ?? location.hostname })}</p>
      {signedInAs() && <p className="note warn"><Icon name="warn" /><span>{t('invite.signedIn')}</span></p>}
      {needsHttps() && <HttpsNeeded />}
      <Field label={t('auth.email')}><input className="inp" type="email" name="email" autoComplete="username" readOnly value={email} /></Field>
      <PasswordField label={t('invite.new')} hint={t('invite.hint')} error={errs.password} autoFocus autoComplete="new-password" value={password} onChange={setPassword} />
      <label className="check"><input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />{t('auth.remember')}</label>
      {errs.form && <p className="note bad" role="alert"><Icon name="warn" /><span>{errs.form}</span></p>}
      <Btn kind="pri" type="submit" busy={busy} disabled={needsHttps() || !password}>{t('invite.save')}</Btn>
    </Door>
  );
}
