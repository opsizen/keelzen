// What the server refuses, in words for a person and by field of the form. Its own words are for agents: they name commands, ids and inputs.
import type { useT } from '../i18n';
import { ApiError, errText } from './api';

type T = ReturnType<typeof useT>;

/** Words for a refusal with a reason of its own; undefined: the server says it well enough. */
function wordsFor(e: ApiError, t: T): string | undefined {
  const { holder, site } = (e.data ?? {}) as { holder?: { kind: 'page' | 'entry'; title: string }; site?: string };
  switch (e.code) {
    case 'address_taken': case 'slug_taken':
      return !holder ? undefined : holder.kind === 'page' ? t('refused.page', { title: holder.title }) : t('refused.entry', { title: holder.title });
    case 'address_reserved': return t('refused.server');
    case 'invalid_slug': return t('refused.slug');
    case 'translation_exists': return t('refused.translation');
    case 'site_exists': return t('refused.site');
    case 'domain_taken': return site ? t('refused.domainTaken', { site }) : undefined;
    case 'invalid_domain': return t('refused.domain');
    case 'field_required': return t('refused.required');
    default: return undefined;
  }
}

/** Words for an input that does not have the right form. */
function formOf(field: string, t: T): string | undefined {
  switch (field) {
    case 'slug': return t('refused.slug');
    case 'locales': return t('refused.locales');
    case 'currency': return t('refused.currency');
    default: return undefined;
  }
}

/** The refusal by field of the form; under `form` what belongs to none of `fields`. */
export function refused(e: unknown, t: T, fields: string[]): Record<string, string> {
  if (!(e instanceof ApiError)) return { form: errText(e) };
  const at = (field = '') => fields.find((f) => f === field) ?? fields.find((f) => field.startsWith(f + '.')) ?? 'form';
  if (e.code === 'invalid_input' && e.issues.length) {
    const out: Record<string, string> = {};
    for (const x of e.issues) out[at(x.field)] ??= formOf(at(x.field), t) ?? x.message;
    return out;
  }
  const field = at(e.field);
  return { [field]: wordsFor(e, t) ?? (field === 'form' ? errText(e) : e.message) };
}
