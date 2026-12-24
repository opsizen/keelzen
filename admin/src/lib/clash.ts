// Before saving over something that changed on the server since the screen read it: who that was, and whether to go on. For what has no
// version of its own in the API (menus, the look of the site, its stylesheet), the screen compares what is stored now with what it read.
import { actorName } from '../screens/shared';
import { useT } from '../i18n';
import { useConfirm } from '../ui/kit';
import { useSiteFmt } from './fmt';
import { useSite } from './session';

/** `entity`, `id`: as in revisions.list. */
export function useClash(): (entity: string, id?: string) => Promise<boolean> {
  const t = useT();
  const fmt = useSiteFmt();
  const confirm = useConfirm();
  const { call } = useSite();
  return async (entity, id) => {
    const last = await call<{ revisions?: { actor: string; at: string }[] }>('revisions.list', { entity, ...(id ? { id } : {}), limit: 1 }).then((r) => r.revisions?.[0], () => undefined);
    return confirm(last ? t('design.clash', { who: actorName(last.actor), when: fmt.date(last.at) }) : t('design.clashSome'), { danger: true, ok: t('common.overwrite') });
  };
}
