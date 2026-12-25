// Address of a link, with the pages of the site as suggestions.
import { useId } from 'react';
import { useSite } from '../lib/session';
import type { PageSummary } from '../screens/shared';
import { useLoad } from './kit';

export interface SitePath { path: string; title: string }

export function useSitePaths(): SitePath[] {
  const site = useSite();
  const pages = useLoad(() => site.call<{ pages: PageSummary[] }>('pages.list'), [site.slug]);
  return (pages.data?.pages ?? []).flatMap((p) => (p.path && !p.notFound ? [{ path: p.path, title: p.title }] : []));
}

export function LinkInput({ value, onChange, paths, ...rest }: { value: string; onChange: (v: string) => void; paths: SitePath[] } & Omit<React.InputHTMLAttributes<HTMLInputElement>, 'onChange' | 'value'>) {
  const id = useId();
  return (
    <>
      <input {...rest} className="inp mono" list={id} value={value} placeholder="/contact, https://…" onChange={(e) => onChange(e.target.value)} />
      <datalist id={id}>{paths.map((p) => <option key={p.path} value={p.path}>{p.title}</option>)}</datalist>
    </>
  );
}
