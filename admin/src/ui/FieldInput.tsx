// The input for one field of an entry, by the type that the field has. The form of articles and the form of every other list use it.
import { lazy, Suspense, useState, type InputHTMLAttributes } from 'react';
import { siteMedia } from '../../../src/core/media';
import { useSiteFmt } from '../lib/fmt';
import { useSite } from '../lib/session';
import { coerceField, loc, type TypeField } from '../screens/shared';
import { DateInput } from './DateInput';
import { Field, FieldGroup, Loading } from './kit';
import { PictureInput } from './Pictures';
import { RefPicker } from './RefPicker';

const BodyEditor = lazy(() => import('./BodyEditor'));

/** What was typed as a price, as the text of a number where it is one: "15,50" is 15.5. */
const numberText = (s: string) => String(coerceField({ name: '', label: '', type: 'money' }, s) ?? '');
/** A price, written like everywhere in the admin: 15.50 and not 15.5. While somebody types, it is what they typed. `value`: the text of a number. */
export function PriceInput({ value, onChange, onBlur, ...rest }: Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'> & { value: string; onChange: (value: string) => void }) {
  const fmt = useSiteFmt();
  const [typed, setTyped] = useState<string>();
  const text = typed !== undefined && numberText(typed) === value ? typed : value && Number.isFinite(Number(value)) ? fmt.price(Number(value)) : value;
  return <input {...rest} inputMode="decimal" value={text} onChange={(e) => { setTyped(e.target.value); onChange(numberText(e.target.value)); }} onBlur={(e) => { setTyped(undefined); onBlur?.(e); }} />;
}

/** `value` as lib/article.ts keeps it: text, a boolean, or a list for a ref. `big`: a picture is shown over the whole width. `version`: load the text again. `below`: see RefPicker. */
export function FieldInput({ field: f, label: name = f.label, value: v, onChange, error, hint, locale, readOnly, big, below, version = 0 }: { field: TypeField; label?: string; value: unknown; onChange: (v: unknown) => void; error?: string; hint?: string; locale: string; readOnly?: boolean; big?: boolean; below?: string; version?: number }) {
  const site = useSite();
  const label = name + (f.required ? ' *' : '');
  const text = String(v ?? '');
  const on = (e: { target: { value: string } }) => onChange(e.target.value);
  switch (f.type) {
    case 'richtext': return <FieldGroup label={label} error={error}><Suspense fallback={<Loading />}><BodyEditor key={version} value={text} onChange={onChange} label={label} locale={locale} readOnly={readOnly} /></Suspense></FieldGroup>;
    case 'image': return <FieldGroup label={label} error={error}>{big && text && <span className="mid cover"><img src={siteMedia(text, site.slug)} alt="" /></span>}<PictureInput value={text} label={label} readOnly={readOnly} onChange={onChange} /></FieldGroup>;
    case 'ref': return <FieldGroup label={label} error={error}><RefPicker field={f} label={label} locale={locale} readOnly={readOnly} below={below} value={v as string[]} onChange={onChange} /></FieldGroup>;
    case 'bool': return <label className="check"><input type="checkbox" checked={!!v} onChange={(e) => onChange(e.target.checked)} />{label}</label>;
    case 'select': return <Field label={label} error={error}><select className="inp" value={text} onChange={on}><option value="">—</option>{f.options?.map((o) => <option key={o.slug} value={o.slug}>{loc(o.name, locale)}</option>)}</select></Field>;
    case 'money': return <Field label={label} error={error}><PriceInput className="inp" value={text} onChange={onChange} /></Field>;
    case 'number': return <Field label={label} error={error}><input className="inp" type="number" step="any" value={text} onChange={on} /></Field>;
    case 'date': return <Field label={label} error={error}><DateInput value={text.slice(0, 10)} onChange={on} /></Field>;
    case 'text': return <Field label={label} hint={hint} error={error}><textarea className="inp grows" rows={hint ? 3 : 1} value={text} onChange={on} /></Field>;
    default: return <Field label={label} error={error}><input className="inp" value={text} onChange={on} /></Field>;
  }
}
