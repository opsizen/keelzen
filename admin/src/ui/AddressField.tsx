// The address of an entry. Its type gives most of it, and here stands the last part; or the entry has one of its own, like an article that moved here
// from another website and kept its address, and then all of it stands here, from the slash at the start.
import { useRef } from 'react';
import { readablePath } from '../../../src/core/urls';
import { shownPath } from '../lib/address';
import type { ArticleForm } from '../lib/article';
import { addressOfEntry } from '../lib/records';
import { useSite } from '../lib/session';
import { useT } from '../i18n';
import type { Entry, ItemType } from '../screens/shared';
import { Field } from './kit';

interface Props { type: ItemType; entry: Entry | null | undefined; locale: string; slug: string; form: Pick<ArticleForm, 'slug' | 'path'>; set: (patch: Partial<ArticleForm>) => void; errs: Record<string, string> }

/** `slug`: the last part that a new entry gets when nobody writes one. */
export function AddressField({ type, entry, locale, slug, form, set, errs }: Props) {
  const t = useT();
  const { info } = useSite();
  const input = useRef<HTMLInputElement>(null);
  const was = { slug: entry?.slug ?? '' }, own = !!form.path || !type.url;
  const usual = (x: string) => (type.url ? shownPath(info, addressOfEntry(type, locale, info!.settings.defaultLocale, x)) : '');
  const write = (text: string) => {
    if (/^https?:\/\/[^/]+\//i.test(text)) set({ ...was, path: readablePath(text.replace(/^https?:\/\/[^/]+/i, '')) }); // copied from the bar of a browser
    else if (text.startsWith('/') || !type.url) set({ ...was, path: text && text.replace(/^\/*/, '/') });
    else set({ slug: text, path: '' });
  };
  const change = (path: string) => { set({ ...was, path }); input.current?.focus(); };
  return (
    <div>
      <Field label={t('blog.address')} error={errs.path ?? errs.slug} hint={own ? t(form.path ? 'blog.addressWhole' : 'blog.addressNone') : entry ? undefined : t('pages.addressNew', { address: usual(slug) })}>
        <input ref={input} className="inp" spellCheck={false} autoCapitalize="off" value={form.path ? (form.path === entry?.path ? shownPath(info, form.path) : form.path) : form.slug} placeholder={type.url ? entry?.slug : ''} onChange={(e) => write(e.target.value)} />
      </Field>
      {type.url && <button type="button" className="link" onClick={() => change(own ? '' : usual(form.slug.trim() || slug))}>{own ? t('blog.addressUsual', { address: usual(was.slug || slug) }) : t('blog.addressOwn')}</button>}
    </div>
  );
}
