// "Deleted" with the way back, at the lower edge. It takes back the last step of this person, so it is there only until the next change.
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { onWrite, useSession, useSite } from '../lib/session';
import { useT } from '../i18n';
import { Btn, useAction } from './kit';

/** `offer` after a command succeeded, with what was done. `after` runs when it was taken back. */
export function useUndoBar(after: () => void): { offer: (text: string) => void; bar: ReactNode } {
  const t = useT();
  const s = useSession();
  const site = useSite();
  const run = useAction();
  const [text, setText] = useState<string>();
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!text) return;
    const gone = () => setText(undefined);
    const timer = setTimeout(gone, 30_000);
    const off = onWrite(gone);
    return () => { clearTimeout(timer); off(); };
  }, [text]);
  const undo = async () => {
    setBusy(true);
    const ok = await run(() => site.call('undo', {}), t('panel.undone'));
    setBusy(false);
    setText(undefined);
    if (ok) after();
  };
  return {
    offer: useCallback((x: string) => setText(x), []),
    bar: text && <div className="saver" role="status"><span className="grow">{text}</span>{s.can('undo') && <Btn kind="pri" icon="undo" busy={busy} onClick={undo}>{t('publish.undo')}</Btn>}</div>,
  };
}
