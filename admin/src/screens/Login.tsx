// Sign in: with email and password, or with an access token. Until somebody has a password there is only the token, so that comes first.
import { useState } from 'react';
import { errText, onlyTokens } from '../lib/api';
import { refused } from '../lib/refused';
import { LANGS, useI18n } from '../i18n';
import { Btn, Field, Foot, Icon, Logo, PasswordField } from '../ui/kit';

/** Passwords go only over https. On one's own computer nothing is on the way, so http does. */
export const needsHttps = ({ protocol, hostname }: Pick<Location, 'protocol' | 'hostname'> = location) => protocol === 'http:' && !/^(localhost|127\.[\d.]+|\[::1\]|.+\.localhost)$/.test(hostname);

/** The page before somebody is in: the brand, a card and the language. */
export function Door({ title, children, onSubmit, foot }: { title: string; children: React.ReactNode; onSubmit?: (e: React.FormEvent) => void; foot?: React.ReactNode }) {
  const { t, lang, setLang } = useI18n();
  return (
    <div className="login">
      <form className="login-card card" onSubmit={onSubmit}>
        <div className="brand big"><Logo />Keelzen</div>
        <h1>{title}</h1>
        {children}
        <div className="row between">
          {foot ?? <span />}
          <select aria-label={t('common.uiLanguage')} value={lang} onChange={(e) => setLang(e.target.value)} className="inp sm">
            {LANGS.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
          </select>
        </div>
      </form>
      <Foot />
    </div>
  );
}

export function HttpsNeeded() {
  const { t } = useI18n();
  return <p className="alert warn" role="alert"><Icon name="warn" /><span>{t('auth.err.https')} <a href={location.href.replace(/^http:/, 'https:')}>{t('auth.err.httpsOpen')}</a></span></p>;
}

export function Login({ onToken, onPassword, initialError, keyFirst = onlyTokens }: {
  onToken: (token: string, remember: boolean) => Promise<void>;
  onPassword: (email: string, password: string, remember: boolean) => Promise<void>;
  initialError?: unknown;
  keyFirst?: boolean;
}) {
  const { t } = useI18n();
  const [byKey, setByKey] = useState(keyFirst);
  const [token, setToken] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [remember, setRemember] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(initialError ? errText(initialError) : '');
  const [wrong, setWrong] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (byKey && !token.trim()) return;
    setBusy(true);
    setErr('');
    setWrong(false);
    try {
      await (byKey ? onToken(token.trim(), remember) : onPassword(email.trim(), password, remember));
    } catch (x) {
      setErr(byKey ? errText(x) : Object.values(refused(x, t, []))[0]!);
      setWrong(true);
    } finally { setBusy(false); }
  };
  const other = (key: boolean) => { setByKey(key); setErr(''); setWrong(false); };
  const alert = err && <p className="alert bad" role="alert"><Icon name="warn" /><span>{err}</span></p>;
  const rememberMe = <label className="check"><input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />{t('auth.remember')}</label>;
  // Each way has its own fields and key, so a browser never offers the password for the token or the other way round.
  return byKey ? (
    <Door key="token" title={t('auth.title')} onSubmit={submit} foot={<a href="/_kz/agent/SKILL.md" target="_blank" rel="noopener">{t('auth.agentGuide')}</a>}>
      <p className="sub">{t('auth.intro')}</p>
      <Field label={t('auth.token')} hint={t('auth.tokenHint')}>
        <input className="inp mono" type="password" autoComplete="off" spellCheck={false} autoFocus value={token} onChange={(e) => setToken(e.target.value)} placeholder="kz_…" aria-invalid={wrong || undefined} />
      </Field>
      {rememberMe}
      {alert}
      <Btn kind="pri" type="submit" busy={busy} disabled={!token.trim()}>{t('auth.signIn')}</Btn>
      <button type="button" className="link" onClick={() => other(false)}>{t('auth.usePassword')}</button>
    </Door>
  ) : (
    <Door key="password" title={t('auth.title')} onSubmit={submit}>
      {needsHttps() && <HttpsNeeded />}
      <Field label={t('auth.email')}>
        <input className="inp" type="email" name="email" autoComplete="username" autoCapitalize="off" spellCheck={false} maxLength={254} required autoFocus value={email} onChange={(e) => setEmail(e.target.value)} aria-invalid={wrong || undefined} />
      </Field>
      <PasswordField label={t('auth.password')} autoComplete="current-password" value={password} onChange={setPassword} invalid={wrong} />
      {rememberMe}
      {alert}
      <Btn kind="pri" type="submit" busy={busy} disabled={needsHttps()}>{t('auth.signIn')}</Btn>
      <p className="hint">{t('auth.forgot')}</p>
      <button type="button" className="link" onClick={() => other(true)}>{t('auth.useKey')}</button>
    </Door>
  );
}
