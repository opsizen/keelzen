// A dialog with a form. Cancel, the × and Esc ask before typed text is lost, like leaving a screen does.
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useUnsaved } from '../lib/editing';
import { toMarked } from '../lib/focus';
import { refused } from '../lib/refused';
import { useT } from '../i18n';
import { Btn, Modal, Refused, useToast } from './kit';

/**
 * For a dialog that creates something: what the server refuses goes to the `fields` of the form (`errs`), where it stays until it is
 * put right. `form` in `errs` is what belongs to no field; FormModal shows it, and `details` with it.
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
  return { errs, busy, create, refuse: (text: string, details?: string) => setErrs({ form: text, ...(details ? { details } : {}) }) };
}

/** `dirty`: something in the form is not saved. `errs`: from useCreate or another state, since each new object leads to the marked field. `footer`: the buttons after Cancel; `start`: those at the other end. */
export function FormModal({ dirty, title, onClose, errs, start, footer, wide, children }: { dirty: boolean; title: ReactNode; onClose: () => void; errs?: Record<string, string>; start?: ReactNode; footer?: ReactNode; wide?: boolean; children: ReactNode }) {
  const t = useT();
  const mayClose = useUnsaved(dirty);
  const close = async () => { if (await mayClose()) onClose(); };
  const body = useRef<HTMLDivElement>(null);
  // On a phone the field can be out of sight. In the same step as the message: a moment later, on a slow computer, somebody types already.
  useLayoutEffect(() => { if (errs && Object.keys(errs).length) toMarked(body.current); }, [errs]);
  return (
    <Modal wide={wide} title={title} onClose={close} footer={<>{start && <>{start}<span className="grow" /></>}<Btn onClick={close}>{t('common.cancel')}</Btn>{footer}</>}>
      <div ref={body} className="stack">
        <Refused errs={errs} />
        {children}
      </div>
    </Modal>
  );
}
