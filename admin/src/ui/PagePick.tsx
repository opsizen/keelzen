// Choose a page by its name or its address; any other address can be typed. For a redirect, where the new page has to be found among many.
import { useId, useRef, useState } from 'react';
import { shownPath } from '../lib/address';
import { useSite } from '../lib/session';
import type { Address } from '../lib/redirects';
import { typesWithPages, type Entry, type PageSummary } from '../screens/shared';
import { useLoad } from './kit';

/** Every address of the draft: pages, and entries that have a page of their own. */
export function useAddresses() {
  const site = useSite();
  return useLoad(async (): Promise<Address[]> => {
    const [pages, ...lists] = await Promise.all([
      site.call<{ pages: PageSummary[] }>('pages.list').then((r) => r.pages),
      ...typesWithPages(site.types).map((x) => site.call<{ entries: Entry[] }>('entries.list', { type: x.id, limit: 1000 }).then((r) => r.entries)),
    ]);
    return [...pages.filter((p) => !p.notFound), ...lists.flat()].flatMap((p) => (p.path ? [{ path: p.path, title: p.title, draft: p.status === 'draft' }] : []));
  }, [site.slug, site.types]);
}

export function PagePick({ value, onChange, addresses, ...rest }: { value: string; onChange: (v: string) => void; addresses: Address[] } & Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'>) {
  const id = useId();
  const { info } = useSite();
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState(-1);
  const list = useRef<HTMLUListElement>(null);
  const q = value.trim().toLowerCase();
  const fits = addresses.some((a) => a.path === value) || !q ? addresses : addresses.filter((a) => `${a.title} ${a.path}`.toLowerCase().includes(q));
  const shown = open ? fits.slice(0, 60) : [];
  const pick = (a: Address) => { onChange(a.path); setOpen(false); setAt(-1); };
  const move = (i: number) => { setOpen(true); setAt(i); requestAnimationFrame(() => list.current?.children[i]?.scrollIntoView({ block: 'nearest' })); };
  const key = (e: React.KeyboardEvent) => {
    const n = Math.min(fits.length, 60);
    if (e.key === 'ArrowDown' && n) { e.preventDefault(); move((at + 1) % n); } else if (e.key === 'ArrowUp' && n) { e.preventDefault(); move((at - 1 + n) % n); }
    else if (e.key === 'Enter' && shown[at]) { e.preventDefault(); pick(shown[at]); } else if (e.key === 'Escape' && open) { e.preventDefault(); e.stopPropagation(); setOpen(false); }
  };
  return (
    <span className="drop-box block">
      <input {...rest} className="inp" role="combobox" autoComplete="off" spellCheck={false} aria-expanded={shown.length > 0} aria-controls={id} aria-autocomplete="list" aria-activedescendant={shown[at] ? `${id}-${at}` : undefined}
        value={value} onFocus={() => setOpen(true)} onClick={() => setOpen(true)} onBlur={() => { setOpen(false); setAt(-1); }} onKeyDown={key} onChange={(e) => { onChange(e.target.value); setOpen(true); setAt(-1); }} />
      <ul ref={list} id={id} role="listbox" className="drop-menu start pages-m" hidden={!shown.length}>
        {shown.map((a, i) => <li key={a.path} id={`${id}-${i}`} role="option" aria-selected={i === at} className={'drop-i' + (i === at ? ' at' : '')} onPointerDown={(e) => { e.preventDefault(); pick(a); }}><span className="grow">{a.title}<small className="wrap-any">{shownPath(info, a.path)}</small></span></li>)}
      </ul>
    </span>
  );
}
