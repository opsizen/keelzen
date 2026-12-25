// What the check found, as a list: each thing once in plain words, and under it the way to every place where it is repaired.
import { useMemo } from 'react';
import { langName, upper } from '../lib/langs';
import { notesOf, type Around, type Issue, type Noted } from '../lib/issues';
import { shownMenus } from '../lib/menu';
import { useSite } from '../lib/session';
import { useI18n, useT } from '../i18n';
import { Icon, Support } from './kit';

const FEW = 6;
/** What the address and the name of a place depend on. */
export function useAround(): Around {
  const { lang } = useI18n();
  const { slug, types, info } = useSite();
  return useMemo(() => ({ slug, types, menus: shownMenus(info!.settings), language: info!.settings.locales.length > 1 ? (l) => upper(langName(l, lang), lang) : undefined }), [slug, types, info, lang]);
}
export function useNotes(list: Issue[]): Noted[] {
  const t = useT(), around = useAround();
  return useMemo(() => notesOf(list, around, t), [list, around, t]);
}

/** `here`: the place is open already, so there is no way to show. `onGo`: closes what lies over the screen. */
export function Notes({ of, here, onGo }: { of: Noted[]; here?: boolean; onGo?: () => void }) {
  const t = useT();
  return (
    <ul className="notes">{of.map((x) => (
      <li key={x.text}>
        <span>{x.text}</span>
        {!here && x.places.length > 0 && <span className="row wrap">{x.places.slice(0, FEW).map((p) => <a key={p.to} className="btn sm" href={p.to} onClick={onGo}>{p.name}<Icon name="chev" size={14} /></a>)}{x.places.length > FEW && <span>{t('media.others', { n: x.places.length - FEW })}</span>}</span>}
        {x.details && <Support text={x.details} />}
      </li>
    ))}</ul>
  );
}
