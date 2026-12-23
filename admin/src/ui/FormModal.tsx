// A dialog with a form. Cancel, the × and Esc ask before typed text is lost, like leaving a screen does.
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useUnsaved } from '../lib/editing';
import { refused } from '../lib/refused';
import { useT } from '../i18n';
import { Btn, Icon, Modal, useToast } from './kit';

/**
 * For a dialog that creates something: what the server refuses goes to the `fields` of the form (`errs`), because a toast would lie
 * behind the dialog. `form` in `errs` is what belongs to no field; FormModal shows it.
 */
export function useCreate(fields: string[] = []) {
  const t = useT();
  const toast = useToast();
  const [errs, setErrs] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const create = async <R,>(fn: () => Promise<R>, okText: string): Promise<R | undefined> => {
    setBusy(true);
    setErrs({});
    try {
      const r = await fn();
      if (okText) toast(okText);
      return r;
    } catch (e) {
      setErrs(refused(e, t, fields));
      return undefined;
    } finally { setBusy(false); }
  };
  return { errs, busy, create, refuse: (text: string) => setErrs({ form: text }) };
}

/** `dirty`: something in the form is not saved. `errs`: from useCreate. `footer`: the buttons after Cancel; `start`: those at the other end. */
export function FormModal({ dirty, title, onClose, errs, start, footer, wide, children }: { dirty: boolean; title: ReactNode; onClose: () => void; errs?: Record<string, string>; start?: ReactNode; footer?: ReactNode; wide?: boolean; children: ReactNode }) {
  const t = useT();
  const mayClose = useUnsaved(dirty);
  const close = async () => { if (await mayClose()) onClose(); };
  const body = useRef<HTMLDivElement>(null);
  // On a phone the field can be out of sight. In the same step as the message: a moment later, on a slow computer, somebody types already.
  useLayoutEffect(() => { if (errs && Object.keys(errs).length) body.current?.querySelector<HTMLElement>('.has-err input,.has-err select,.has-err textarea,.alert')?.focus(); }, [errs]);
  return (
    <Modal wide={wide} title={title} onClose={close} footer={<>{start && <>{start}<span className="grow" /></>}<Btn onClick={close}>{t('common.cancel')}</Btn>{footer}</>}>
      <div ref={body} className="stack">
        {errs?.form && <p className="alert bad" role="alert" tabIndex={-1}><Icon name="warn" /><span>{errs.form}</span></p>}
        {children}
      </div>
    </Modal>
  );
}
