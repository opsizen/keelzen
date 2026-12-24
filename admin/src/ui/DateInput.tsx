// A field for a day. The browser draws it and writes the day as the browser is set, so 03/04 can be March or April; under it the day is written out in
// the language of the admin.
import { useId, type ComponentProps } from 'react';
import { useI18n } from '../i18n';

export function DateInput({ className = 'inp', value = '', ...rest }: Omit<ComponentProps<'input'>, 'type'>) {
  const { fmt } = useI18n();
  const id = useId();
  return <span className="date"><input {...rest} className={className} type="date" value={value} aria-describedby={id} /><small id={id} aria-hidden="true">{value && fmt.fullDay(String(value))}</small></span>;
}
