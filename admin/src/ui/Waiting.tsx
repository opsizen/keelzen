// Beside a part of a screen: who changed it last when visitors do not see that yet, a person or an assistant, and the way to the panel of changes.
import { useSiteFmt } from '../lib/fmt';
import { useLiveMaybe } from '../lib/live';
import { isAbout } from '../lib/log';
import { Face, NotLive, useWho } from './parts';

/** `of`: the beginnings of the keys of the changes, like "settings:hours" or "menu:main:en" (lib/log.ts). */
export function Waiting({ of }: { of: string[] }) {
  const fmt = useSiteFmt();
  const who = useWho();
  const live = useLiveMaybe();
  const last = live?.changes.find((c) => of.some((x) => isAbout(c, x) || c.key.startsWith(x + ':')));
  if (!last) return null;
  return (
    <span className="row wrap sub">
      <Face who={last.who} size={24} /><span>{who(last.who)}{last.at && <> · <time title={fmt.date(last.at)}>{fmt.relative(last.at)}</time></>}</span>
      <NotLive of={last.key} />
    </span>
  );
}
