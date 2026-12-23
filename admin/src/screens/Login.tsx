// Login: paste an admin or site token once. Kept for this tab (sessionStorage) unless "remember" is ticked.
import { useState } from 'react';
import { errText } from '../lib/api';
import { LANGS, useI18n } from '../i18n';
import { Btn, Icon } from '../ui/kit';

export function Login({ onLogin, initialError }: { onLogin: (token: string, remember: boolean) => Promise<void>; initialError?: unknown }) {
  const { t, lang, setLang } = useI18n();
  const [token, setToken] = useState('');
  const [remember, setRemember] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(initialError ? errText(initialError) : '');
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token.trim()) return;
    setBusy(true);
    setErr('');
    try { await onLogin(token.trim(), remember); } catch (x) { setErr(errText(x)); } finally { setBusy(false); }
  };
  return (
    <div className="login">
      <form className="login-card card" onSubmit={submit}>
        <div className="brand big"><span className="logo" aria-hidden="true">K</span>Keelzen</div>
        <h1>{t('auth.title')}</h1>
        <p className="sub">{t('auth.intro')}</p>
        <label className="field">
          <span className="lbl">{t('auth.token')}</span>
          <input className="inp mono" type="password" autoComplete="off" spellCheck={false} autoFocus value={token} onChange={(e) => setToken(e.target.value)} placeholder="kz_…" aria-invalid={!!err} />
          <span className="hint">{t('auth.tokenHint')}</span>
        </label>
        <label className="check"><input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />{t('auth.remember')}</label>
        {err && <p className="err" role="alert"><Icon name="warn" size={16} /> {err}</p>}
        <Btn kind="pri" type="submit" busy={busy} disabled={!token.trim()}>{t('auth.signIn')}</Btn>
        <div className="row between">
          <a href="/_kz/agent/SKILL.md" target="_blank" rel="noopener">{t('auth.agentGuide')}</a>
          <select aria-label={t('common.uiLanguage')} value={lang} onChange={(e) => setLang(e.target.value)} className="inp sm">
            {LANGS.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
          </select>
        </div>
      </form>
      <footer className="foot">Keelzen · built with <a href="https://opsizen.ai" target="_blank" rel="noopener noreferrer">Opsizen</a></footer>
    </div>
  );
}
