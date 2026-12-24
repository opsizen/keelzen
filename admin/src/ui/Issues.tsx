// What the check found, as a list: each thing once in plain words, and under it the way to every place where it is repaired.
import { useMemo } from 'react';
import { langName, upper } from '../lib/langs';
import { notesOf, type Issue, type Noted } from '../lib/issues';
import { useSite } from '../lib/session';
import { useI18n, useT } from '../i18n';
import { Icon, Support } from './kit';

const FEW = 6;
export function useNotes(list: Issue[]): Noted[] {
  const { t, lang } = useI18n();
  const { slug, types, info } = useSite();
  return useMemo(() => {
    const { header, footer, locales } = info!.settings as { header?: { menu?: string }; footer?: { menu?: string }; locales: string[] };
    return notesOf(list, { slug, types, menus: { top: header?.menu ?? 'main', foot: footer?.menu ?? 'footer' }, language: locales.length > 1 ? (l) => upper(langName(l, lang), lang) : undefined }, t);
  }, [list, slug, types, info, t, lang]);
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
