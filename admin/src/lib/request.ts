// A request that a visitor sent with a form of the site.
import type { Fmt } from '../i18n';
import { idAsWords } from './own';

export interface Lead { id: string; form: string; fields: Record<string, unknown>; locale: string; page: string | null; source: Record<string, string>; createdAt: string; status: string; notes?: string; notify?: { status: string; error?: string | null }; rows?: { name: string; label: string; value: string }[] }

/** Who asked, for what and for when, from the usual names of the fields; everything else is in the open request. */
export function whatOf(l: Lead, fmt: Fmt) {
  const f = (...names: string[]) => { for (const n of names) { const v = l.fields[n]; if (v) return Array.isArray(v) ? v.join(' · ') : String(v); } return ''; };
  const [date, time] = [f('date', 'day'), f('time')];
  const [isDay, isHour] = [/^\d{4}-\d\d-\d\d$/.test(date), /^\d\d:\d\d$/.test(time)];
  return { name: f('name', 'full_name', 'fullname') || f('email', 'phone') || idAsWords(l.form), phone: f('phone', 'tel'), email: f('email'), what: f('service', 'subject', 'topic'), when: isDay && isHour ? fmt.weekday(date, time) : [isDay ? fmt.weekday(date) : date, isHour ? fmt.clock(time) : time].filter(Boolean).join(' '), text: f('message', 'notes', 'comment') };
}
