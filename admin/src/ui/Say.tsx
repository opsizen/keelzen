// A sentence with parts that are more than text: <Say k="log.by" v={{ who: <b>Claude</b>, when }} />. The order of the parts is that of the language.
import { Fragment, type ReactNode } from 'react';
import { numberIn, template, useI18n } from '../i18n';

export function Say({ k, v = {} }: { k: string; v?: Record<string, ReactNode> }) {
  const { lang } = useI18n();
  return <>{template(lang, k, v.n).split(/\{(\w+)\}/).map((part, i) => <Fragment key={i}>{i % 2 ? (typeof v[part] === 'number' ? numberIn(lang, v[part]) : v[part]) : part}</Fragment>)}</>;
}
