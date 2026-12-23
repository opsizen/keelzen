// A dialog with a form. Cancel, the × and Esc ask before typed text is lost, like leaving a screen does.
import type { ReactNode } from 'react';
import { useUnsaved } from '../lib/editing';
import { useT } from '../i18n';
import { Btn, Modal } from './kit';

/** `dirty`: something in the form is not saved. `footer`: the buttons after Cancel; `start`: those at the other end. */
export function FormModal({ dirty, title, onClose, start, footer, wide, children }: { dirty: boolean; title: ReactNode; onClose: () => void; start?: ReactNode; footer?: ReactNode; wide?: boolean; children: ReactNode }) {
  const t = useT();
  const mayClose = useUnsaved(dirty);
  const close = async () => { if (await mayClose()) onClose(); };
  return (
    <Modal wide={wide} title={title} onClose={close} footer={<>{start && <>{start}<span className="grow" /></>}<Btn onClick={close}>{t('common.cancel')}</Btn>{footer}</>}>
      {children}
    </Modal>
  );
}
