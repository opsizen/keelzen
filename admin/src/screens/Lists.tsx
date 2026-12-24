// All lists of the site, like prices or a team: how many entries each has, and where visitors see them. The menu names them one by one while they are few.
import { useEffect } from 'react';
import { listIcon } from '../lib/nav';
import { siteHref } from '../lib/router';
import { useSite } from '../lib/session';
import { useT } from '../i18n';
import { Icon, PageHead } from '../ui/kit';
import { Drawing, Tile } from '../ui/parts';
import type { ItemType } from './shared';

export default function Lists() {
  const t = useT();
  const site = useSite();
  // They were read when the site was opened. An assistant may have made one since: the address of a list that is not known yet leads here too.
  const { reload } = site;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => reload(), []);
  const lists = (site.types ?? []).filter((x) => !x.kind);
  const where = (x: ItemType) => [...new Set((x.usedOn ?? []).filter((p) => p.locale === site.locale).map((p) => p.title))];
  return (
    <>
      <PageHead title={t('nav.lists')} sub={t('items.sub')} />
      {!lists.length ? <div className="box nothing"><Drawing of="harbour" /><b>{t('items.empty')}</b><p>{t('items.emptyHint')}</p><a className="btn" href={siteHref(site.slug, 'agents')}>{t('nav.agents')}</a></div> : (
        <ul className="box rows">{lists.map((x) => (
          <li key={x.id}><Tile kind="item" icon={listIcon(x)} size={40} />
            <a className="grow" href={siteHref(site.slug, 'items', x.id)}><b className="block">{x.name}</b><span className="sub">{where(x).length ? t('forms.on', { pages: where(x) }) : t('forms.nowhere')}</span></a>
            <span className="sub">{t('home.records', { n: x.entries ?? 0 })}</span><Icon name="chev" size={17} /></li>
        ))}</ul>
      )}
    </>
  );
}
