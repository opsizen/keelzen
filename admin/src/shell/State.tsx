// The state of the site in one control: everything is live, or how many changes are not, with the way to publish them. Under the line of the water
// is what visitors do not see yet. It opens the panel with the changes; publishing happens there, after a look at them.
import { useLive } from '../lib/live';
import { useSession } from '../lib/session';
import { useT } from '../i18n';
import { useNotes } from '../ui/Issues';
import { Icon } from '../ui/kit';

export function StateControl({ dock }: { dock?: boolean }) {
  const t = useT();
  const s = useSession();
  const { pending, changes, live, errors, openPanel } = useLive();
  const stops = useNotes(errors).length;
  if (!pending) return null;
  const n = changes.length;
  const open = () => openPanel(true);
  if (!n && live) return dock ? null : <button type="button" className="btn ghost" onClick={open}><span className="ok-dot"><Icon name="check" size={13} /></span>{t('state.live')}</button>;
  const text = live ? t('state.changes', { n }) : t('state.never');
  return (
    <div className={'state wait' + (dock ? ' in-dock' : '')} role="status">
      <button type="button" className="btn state-n" onClick={open}><Hull /><span className="long">{text}</span><span className="short">{t(live ? 'state.short' : 'state.notLive', { n })}</span>{stops > 0 && <span className="count bad">{stops}</span>}</button>
      {s.can('publish') && <button type="button" className="btn live state-go" onClick={open}>{t('publish.publish')}</button>}
    </div>
  );
}

/** The sign for "not live yet": the part of the hull under the water. */
export const Hull = () => <svg className="hull-i" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M3 5.500h18l-2.200 5.300H5.200z" fill="none" stroke="currentColor" strokeWidth="1.700" strokeLinejoin="round" /><path d="M4.500 13.400h15c-1.300 2.600-3.600 3.700-6 4l-.5 3.100h-2l-.5-3.100c-2.400-.3-4.700-1.400-6-4z" fill="var(--keel)" /></svg>;
