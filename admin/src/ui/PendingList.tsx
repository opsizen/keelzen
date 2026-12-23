// What a publish would change on the live site (command publish.pending), for the Publish screen and the article editor.
import { useT } from '../i18n';
import { Tag } from './kit';

/** `sinceReview`: somebody saved it after the list that was shown before. */
export interface PendingRecord { kind: string; id: string; title?: string; locale?: string; type?: string; sinceReview?: boolean }
/** `review` stands for exactly this list: a publish that sends it is refused when something was saved since (error draft_changed with the fresh list). */
export interface Pending { live: number | null; added: PendingRecord[]; changed: PendingRecord[]; removed: PendingRecord[]; review: string }

const CHANGES = [['added', 'ok'], ['changed', 'warn'], ['removed', 'bad']] as const;

export const pendingCount = (p: Pending) => p.added.length + p.changed.length + p.removed.length;

/** The pending changes without those that `mine` accepts. */
export const othersOf = (p: Pending, mine: (r: PendingRecord) => boolean): Pending => ({ ...p, added: p.added.filter((r) => !mine(r)), changed: p.changed.filter((r) => !mine(r)), removed: p.removed.filter((r) => !mine(r)) });

/** Every record: a publish takes all of them live, so none may be left out here. */
export function PendingList({ pending }: { pending: Pending }) {
  const t = useT();
  // What is new since the last look comes first.
  const rows = CHANGES.flatMap(([change, tag]) => pending[change].map((r) => ({ change, tag, r }))).sort((a, b) => Number(!!b.r.sinceReview) - Number(!!a.r.sinceReview));
  return (
    <ul className="feed pending">
      {rows.map(({ change, tag, r }) => (
        <li key={`${r.kind}:${r.id}:${r.locale ?? ''}`}>
          <Tag kind={tag}>{t('pending.' + change)}</Tag>
          <span className="grow">{t('kind.' + r.kind)} {r.title && <b>{r.title}</b>} {r.id !== 'site' && <code>{r.id}</code>}{r.locale && <span className="sub"> · {r.locale.toUpperCase()}</span>}</span>
          {r.sinceReview && <Tag kind="info">{t('pending.sinceReview')}</Tag>}
        </li>
      ))}
    </ul>
  );
}
