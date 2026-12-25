// <kz-form name="…"> → an accessible HTML form that works without JavaScript (POST /_kz/lead, 303 back to
// <page>#kz-sent-<form>; the success text is in the page, hidden, and CSS :target shows it — static exports included).
// /_kz/site.js enhances it: fetch submit, inline field errors, booking date/time limits computed in the site time zone.
// Layout never jumps: field errors sit in the label row, the status line keeps its height.
import { getAttr } from '../core/html/ops.js';
import { escAttr, escHtml, htmlPattern } from '../core/util.js';
import { formatTime, onPage as t, pick, type Languages } from '../i18n/index.js';
import { dateLimits, failureText, resolveFormDef, slotTimes, WIRE, type FormField, type ResolvedForm } from '../core/forms.js';
import { formEntries } from '../core/form-data.js';
import type { RenderCtx } from './expand.js';

type Node = any;

/** autocomplete token by field name / type (WHATWG autofill). */
function autocompleteOf(f: FormField): string {
  const n = f.name;
  if (f.type === 'email' || /^e?mail$|_email$/.test(n)) return 'email';
  if (f.type === 'tel' || /^(phone|tel|mobile|cell)/.test(n)) return 'tel';
  if (/^(full_)?name$/.test(n)) return 'name';
  if (/^first_?name$|^given_name$/.test(n)) return 'given-name';
  if (/^last_?name$|^family_name$|^surname$/.test(n)) return 'family-name';
  if (/^(company|organization|business)$/.test(n)) return 'organization';
  if (/^(address|street)/.test(n)) return 'street-address';
  if (/^(zip|postal|postcode)/.test(n)) return 'postal-code';
  if (n === 'city') return 'address-level2';
  if (n === 'state' || n === 'region') return 'address-level1';
  if (n === 'country') return 'country-name';
  if (f.type === 'date' || f.type === 'time' || f.type === 'datetime') return 'off';
  return '';
}

/** Booking data for site.js: time zone, lead time, days ahead, slot grid, opening rows, closed-day message. */
function bookingAttr(def: ResolvedForm, L: string, site: Languages): string {
  const b = def.booking;
  if (!b) return '';
  const cfg = {
    tz: b.timezone, lead: b.leadTimeMinutes ?? 0, days: b.maxDaysAhead ?? 0, slot: b.slotMinutes ?? 30,
    hours: (b.openHours ?? []).map((r) => [r.day, r.open, r.close]),
    closed: pick(b.closedMessage, L, site) || t(L, 'lead.err.closed_day'), none: t(L, 'form.no_slots'),
  };
  return ` data-kz-booking="${escAttr(JSON.stringify(cfg))}"`;
}

export function formHtml(ctx: RenderCtx, el: Node): string {
  const name = getAttr(el, 'name') ?? '';
  const stored = ctx.data.forms.get(name);
  if (!stored) {
    ctx.warnings.push({ code: 'form_missing', message: `No form "${name}" (forms.create)`, data: { form: name } });
    return '';
  }
  const optionWarnings: string[] = [];
  const def = resolveFormDef(stored, formEntries(ctx.data), optionWarnings);
  for (const m of optionWarnings) ctx.warnings.push({ code: 'form_option_dropped', message: `Form "${name}": ${m}` });
  const L = ctx.locale;
  const P = (v: Parameters<typeof pick>[0]) => pick(v, L, ctx.data.settings);
  const n = ++ctx.formSeen;
  const idp = `kzf${n}-`;
  const firstOfName = !(ctx.formIds ??= new Set()).has(name);
  const anchor = firstOfName ? ` id="kz-form-${escAttr(name)}"` : '';
  ctx.formIds.add(name);
  const success = P(def.success) || t(L, 'form.sent');
  const sent = ctx.sent === name;
  const out: string[] = [];
  out.push(`<form${anchor} class="${escAttr(['kz-form', getAttr(el, 'class')].filter(Boolean).join(' '))}" action="/_kz/lead" method="post" data-kz-form="${escAttr(name)}"${bookingAttr(def, L, ctx.data.settings)}>`);
  const title = getAttr(el, 'title');
  if (title) out.push(`<p class="kz-form-title">${escHtml(title)}</p>`);
  const reqMark = `<span class="kz-req" aria-hidden="true">*</span>`;

  for (const f of def.fields) {
    const id = idp + f.name;
    const label = P(f.label) || f.name;
    const ph = f.placeholder ? P(f.placeholder) : '';
    if (f.type === 'hidden') {
      out.push(`<input type="hidden" name="${escAttr(f.name)}" value="${escAttr(ph)}">`);
      continue;
    }
    const err = `<span class="kz-fld-err" id="${id}-err" data-err-for="${escAttr(f.name)}"></span>`;
    const req = f.required ? ' required aria-required="true"' : '';
    const desc = ` aria-describedby="${id}-err"`;
    const width = f.width === 'half' ? ' half' : '';
    const head = (forId?: string) => `<div class="kz-fld-head"><label${forId ? ` for="${forId}"` : ''}>${escHtml(label)}${f.required ? reqMark : ''}</label>${err}</div>`;

    if ((f.type === 'radio' || f.type === 'checkbox') && f.options?.length) {
      const type = f.type;
      const items = f.options.map((o, i) => `<label class="check"><input type="${type}" name="${escAttr(f.name)}" value="${escAttr(o.value)}"${type === 'radio' && f.required ? ' required' : ''}${i === 0 ? desc : ''}><span>${escHtml(P(o.label) || o.value)}</span></label>`).join('');
      out.push(`<fieldset class="kz-fld${width}"${f.required && type === 'checkbox' ? ' data-kz-required' : ''}><legend class="kz-fld-head"><span>${escHtml(label)}${f.required ? reqMark : ''}</span>${err}</legend><div class="kz-choices">${items}</div></fieldset>`);
      continue;
    }
    if (f.type === 'checkbox') {
      out.push(`<div class="kz-fld${width}"><label class="check"><input type="checkbox" id="${id}" name="${escAttr(f.name)}" value="yes"${req}${desc}><span>${escHtml(label)}${f.required ? reqMark : ''}</span></label>${err}</div>`);
      continue;
    }

    let ctl: string;
    const common = ` id="${id}" name="${escAttr(f.name)}"${req}${desc}`;
    const phAttr = ph ? ` placeholder="${escAttr(ph)}"` : '';
    const maxLen = f.maxLength ? ` maxlength="${f.maxLength}"` : '';
    const auto = autocompleteOf(f);
    const ac = auto ? ` autocomplete="${auto}"` : '';
    if (f.type === 'textarea') {
      ctl = `<textarea${common}${phAttr}${maxLen} rows="4"></textarea>`;
    } else if (f.type === 'select' && f.options?.length) {
      const opts: string[] = [`<option value="">${escHtml(ph || t(L, 'form.choose'))}</option>`];
      let group: string | undefined;
      for (const o of f.options) {
        const g = P(o.group) || undefined;
        if (g !== group) {
          if (group !== undefined) opts.push('</optgroup>');
          if (g !== undefined) opts.push(`<optgroup label="${escAttr(g)}">`);
          group = g;
        }
        opts.push(`<option value="${escAttr(o.value)}">${escHtml(P(o.label) || o.value)}</option>`);
      }
      if (group !== undefined) opts.push('</optgroup>');
      ctl = `<select${common}${ac}>${opts.join('')}</select>`;
    } else if (f.type === 'time' && def.booking?.openHours) {
      const slots = slotTimes(def);
      ctl = `<select${common} data-kz-slots><option value="">${escHtml(ph || t(L, 'form.choose_time'))}</option>${slots.map((s) => `<option value="${s}">${escHtml(formatTime(s, L))}</option>`).join('')}</select>`;
    } else {
      // select without options (optionsFrom found no entries yet) falls back to a text input.
      const type = f.type === 'datetime' ? 'datetime-local' : f.type === 'select' ? 'text' : f.type;
      let extra = '';
      if (f.type === 'date') {
        const lim = dateLimits(def, f, ctx.now);
        if (lim.min) extra += ` min="${lim.min}"`;
        if (lim.max) extra += ` max="${lim.max}"`;
      } else if (f.type === 'number' || f.type === 'time' || f.type === 'datetime') {
        if (f.min !== undefined) extra += ` min="${escAttr(String(f.min))}"`;
        if (f.max !== undefined) extra += ` max="${escAttr(String(f.max))}"`;
        if (f.step !== undefined) extra += ` step="${f.type === 'number' ? f.step : f.step * 60}"`;
        if (f.type === 'number') extra += ' inputmode="decimal"';
      } else if (f.type === 'tel') extra += ' inputmode="tel"';
      else if (f.type === 'email') extra += ' inputmode="email" spellcheck="false" autocapitalize="off"';
      if (f.pattern) extra += ` pattern="${escAttr(htmlPattern(f.pattern))}"`;
      ctl = `<input type="${type}"${common}${phAttr}${maxLen}${ac}${extra}>`;
    }
    out.push(`<div class="kz-fld${width}">${head(id)}${ctl}</div>`);
  }

  out.push(`<div class="kz-hp" aria-hidden="true"><label>Leave this empty<input name="${WIRE.honeypot}" tabindex="-1" autocomplete="off"></label></div>`);
  out.push(`<input type="hidden" name="${WIRE.form}" value="${escAttr(name)}"><input type="hidden" name="${WIRE.locale}" value="${escAttr(L)}"><input type="hidden" name="${WIRE.page}" value="${escAttr(ctx.table.href(ctx.pagePath))}">`);
  out.push(`<div class="kz-fld kz-form-foot"><button class="kz-btn primary block" type="submit">${escHtml(getAttr(el, 'submit') ?? (P(def.submitLabel) || t(L, 'form.submit')))}</button>`);
  out.push(`<p class="kz-form-msg${sent ? ' ok' : ''}" role="status" aria-live="polite" data-ok="${escAttr(success)}" data-err="${escAttr(failureText(def, L, ctx.data.settings, ctx.data.settings.business.phone))}" data-sending="${escAttr(t(L, 'form.sending'))}" data-fix="${escAttr(t(L, 'lead.err.summary'))}">${sent ? escHtml(success) : firstOfName ? `<span class="kz-sent" id="kz-sent-${escAttr(name)}">${escHtml(success)}</span>` : ''}</p></div>`);
  out.push('</form>');
  return out.join('');
}
