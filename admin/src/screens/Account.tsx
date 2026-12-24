// Who I am, and where I am signed in: for people with a password. An access token has no devices.
import { people } from '../lib/api';
import { useSession } from '../lib/session';
import { useI18n } from '../i18n';
import { Btn, ErrorBox, Loading, Modal, Tag, useAction, useLoad } from '../ui/kit';
import { Face } from '../ui/parts';

export default function Account({ onClose }: { onClose: () => void }) {
  const { t, fmt } = useI18n();
  const { me } = useSession();
  const run = useAction();
  const list = useLoad(people.devices, []);
  const end = async (id: string) => { if (await run(() => people.endDevice(id), t('account.ended'))) list.reload(); };
  const others = list.data?.some((d) => !d.here);
  return (
    <Modal title={t('account.title')} onClose={onClose} footer={<>{others && <Btn icon="logout" onClick={() => end('others')}>{t('account.endOthers')}</Btn>}<Btn kind="pri" onClick={onClose}>{t('common.close')}</Btn></>}>
      <div className="stack">
        <div className="row"><Face name={me.name} size={44} /><span className="grow"><b>{me.name}</b> <Tag>{t('role.' + me.scopes[0])}</Tag><span className="sub block">{me.email}</span></span></div>
        <section aria-label={t('account.devices')}>
          <b className="lbl">{t('account.devices')}</b>
          {list.error ? <ErrorBox error={list.error} onRetry={list.reload} /> : !list.data ? <Loading /> : (
            <ul className="rows flush">
              {list.data.map((d) => (
                <li key={d.id}>
                  <div className="grow"><b>{d.name || t('account.unknownDevice')}</b>{d.here && <> <Tag kind="info">{t('account.here')}</Tag></>}<div className="sub" title={fmt.date(d.lastSeenAt)}>{t('account.seen', { when: fmt.relative(d.lastSeenAt) })}</div></div>
                  {!d.here && <Btn small onClick={() => end(d.id)}>{t('account.end')}</Btn>}
                </li>
              ))}
            </ul>
          )}
        </section>
        <p className="hint">{t('account.newPassword')}</p>
      </div>
    </Modal>
  );
}
