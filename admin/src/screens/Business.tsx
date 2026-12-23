// Business: what an owner changes most, for a key that may write: opening hours, phone, e-mail, address, and the line at the top of
// every page (site.update merge patch with only what changed). Times are shown as the site shows them.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ADDRESS, formOf, KINDS, lastDayOf, mistakes, overnight, patchOf, quarters, untilAfter, zoneOf, type BusinessForm } from '../lib/business';
import { useSaveSettings, useTyped, useUnsaved } from '../lib/editing';
import { refused } from '../lib/refused';
import { siteHref } from '../lib/router';
import { useSession, useSite } from '../lib/session';
import { useI18n } from '../i18n';
import { LinkInput, useSitePaths } from '../ui/LinkInput';
import { Btn, Card, Field, Icon, PageHead } from '../ui/kit';
import { same } from './shared';
import { formatTime, t as siteText } from '../../../src/i18n';
import type { DayHours } from '../../../src/core/hours';

/** What the server names in an error, and the field of this screen. */
const FIELDS: Record<string, string> = { 'business.phone': 'phone', 'business.email': 'email', 'business.directionsUrl': 'directionsUrl', 'business.mapEmbed': 'mapEmbed', 'business.hours': 'hours', 'announcement.text': 'texts', 'announcement.href': 'href', 'announcement.until': 'until' };

export default function Business() {
  const { t, lang } = useI18n();
  const s = useSession();
  const site = useSite();
  const st = site.info!.settings;
  const tz = zoneOf(st);
  const paths = useSitePaths();
  const stored = formOf(st);
  const { form: f, set, dirty, clash, saved } = useTyped<BusinessForm>(stored);
  useUnsaved(dirty);
  const update = useSaveSettings(clash);
  const canEdit = s.can('site.update');
  // The settings were read when the site was opened; an agent may have changed the hours since.
  const { reload } = site;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => reload(), []);
  const [busy, setBusy] = useState(false);
  /** Mistakes show from the first try to save, and go as soon as they are corrected. */
  const [tried, setTried] = useState(0);
  const [refusal, setRefusal] = useState<Record<string, string>>({});
  /** Saved and not published since the screen opened; `leads`: requests still go to the address from before. */
  const [done, setDone] = useState<{ leads: boolean } | null>(null);
  const box = useRef<HTMLFormElement>(null);
  // Fourteen lists of a day in quarters of an hour: each text is made once.
  const time = useMemo(() => { const made = new Map<string, string>(); return (hhmm: string) => made.get(hhmm) ?? made.set(hhmm, formatTime(hhmm, site.locale)).get(hhmm)!; }, [site.locale]);
  const found = tried ? mistakes(f, stored, st) : {};
  const err = (field: string) => (found[field] ? t(found[field], { from: time('00:00'), to: time('23:59') }) : refusal[field]);
  // On a phone the field can be out of sight.
  useLayoutEffect(() => { if (tried) box.current?.querySelector<HTMLElement>('[aria-invalid=true],.has-err input,.has-err select,.alert.bad')?.focus(); }, [tried, refusal]);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setRefusal({});
    setDone(null);
    setTried((n) => n + 1);
    if (Object.keys(mistakes(f, stored, st)).length) return;
    const patch = patchOf(f, stored, st);
    if (!patch) { saved(f); return; }
    setBusy(true);
    try {
      const r = await update(patch) as { warnings?: string[] } | null;
      if (!r) return;
      setTried(0);
      saved(f);
      setDone({ leads: !!r.warnings?.length });
      site.reload();
    } catch (x) {
      setRefusal(Object.fromEntries(Object.entries(refused(x, t, Object.keys(FIELDS))).map(([k, v]) => [FIELDS[k] ?? k, v])));
    } finally { setBusy(false); }
  };

  const moved = !same(f.address, stored.address);
  const linkHint = (field: 'directionsUrl' | 'mapEmbed') => (moved && f[field] && f[field] === stored[field] ? <span className="warn-t">{t('business.moved')}</span> : t(`business.${field}Hint`));
  const kinds = [...new Set([...KINDS, f.type])].map((k) => ({ k, label: KINDS.includes(k) ? t('business.type.' + k) : k })).sort((a, b) => Number(a.k === 'LocalBusiness') - Number(b.k === 'LocalBusiness') || a.label.localeCompare(b.label, lang));
  const many = st.locales.length > 1;
  const offer = !!done && !dirty && s.can('publish');
  const written = Object.values(f.texts).find((x) => x.trim());
  const lastDay = f.until && lastDayOf(f.until, tz);
  const ends = f.until && !isNaN(Date.parse(f.until)) ? new Intl.DateTimeFormat(site.locale, { dateStyle: 'long', timeStyle: 'short', timeZone: tz }).format(new Date(f.until)) : '';
  return (
    <>
      <PageHead title={t('nav.business')} sub={t('business.sub')} />
      <form ref={box} className="stack with-bar" onSubmit={save} noValidate>
        <fieldset disabled={!canEdit}>
          <div className="split">
            <div className="stack">
              <Card title={t('business.hours')} actions={<span className="sub">{t('business.zone', { zone: tz })}</span>} pad={false}>
                <Week days={f.days} lang={lang} time={time} error={err} onChange={(days) => set({ days })} />
                {err('hours') && <p className="card-b err" role="alert">{err('hours')}</p>}
              </Card>
              <Card title={t('business.line')}>
                <div className="form">
                  {st.locales.map((l) => (
                    <Field key={l} label={many ? t('business.textIn', { locale: l.toUpperCase() }) : t('business.text')} hint={!many ? t('business.textHint') : l === st.locales.at(-1) ? t('business.textHintMany') : undefined} error={l === st.locales[0] ? err('texts') : undefined}>
                      <input className="inp" lang={l} value={f.texts[l] ?? ''} placeholder={many ? written : undefined} onChange={(e) => set({ texts: { ...f.texts, [l]: e.target.value } })} />
                    </Field>
                  ))}
                  <div className="grid g2">
                    <Field label={t('business.link')} hint={t('business.linkHint')} error={err('href')}><LinkInput value={f.href} paths={paths} onChange={(href) => set({ href })} /></Field>
                    <Field label={t('business.lastDay')} error={err('until')} hint={!ends ? t('business.lastDayHint') : Date.parse(f.until) <= Date.now() ? <span className="warn-t">{t('business.ended', { when: ends })}</span> : t('business.ends', { when: ends })}>
                      <input className="inp" type="date" value={lastDay} onChange={(e) => set({ until: e.target.value ? untilAfter(e.target.value, tz) : '' })} />
                    </Field>
                  </div>
                </div>
              </Card>
            </div>
            <Card title={t('business.contact')}>
              <div className="form">
                <div className="grid g2">
                  <Field label={t('business.phone')} hint={t('business.phoneHint')} error={err('phone')}><input className="inp" type="tel" autoComplete="off" value={f.phone} onChange={(e) => set({ phone: e.target.value })} /></Field>
                  <Field label={t('business.phoneDisplay')} hint={t('business.phoneDisplayHint')} error={err('phoneDisplay')}><input className="inp" autoComplete="off" value={f.phoneDisplay} placeholder={f.phone} onChange={(e) => set({ phoneDisplay: e.target.value })} /></Field>
                </div>
                <Field label={t('business.email')} error={err('email')}><input className="inp" type="email" autoComplete="off" value={f.email} onChange={(e) => set({ email: e.target.value })} /></Field>
                <h3 className="h3">{t('business.address')}</h3>
                <div className="grid g2">
                  {ADDRESS.map((k) => <Field key={k} wide={k === 'street'} label={t('business.' + k)} hint={k === 'country' ? t('business.countryHint') : undefined}><input className="inp" autoComplete="off" value={f.address[k]} onChange={(e) => set({ address: { ...f.address, [k]: e.target.value } })} /></Field>)}
                </div>
                <Field label={t('business.directionsUrl')} hint={linkHint('directionsUrl')} error={err('directionsUrl')}><input className="inp" type="url" value={f.directionsUrl} onChange={(e) => set({ directionsUrl: e.target.value })} /></Field>
                {(stored.mapEmbed || f.mapEmbed) && <Field label={t('business.mapEmbed')} hint={linkHint('mapEmbed')} error={err('mapEmbed')}><input className="inp" value={f.mapEmbed} onChange={(e) => set({ mapEmbed: e.target.value })} /></Field>}
                <Field label={t('business.type')} hint={t('business.typeHint')}><select className="inp" value={f.type} onChange={(e) => set({ type: e.target.value })}>{kinds.map(({ k, label }) => <option key={k} value={k}>{label}</option>)}</select></Field>
              </div>
            </Card>
          </div>
          <div className="save-bar">
            <Btn kind={offer ? 'default' : 'pri'} type="submit" busy={busy}>{t('common.save')}</Btn>
            <div className="grow" role="status">
              {done && !dirty && <>{t(s.can('publish') ? 'business.saved' : 'business.savedAsk')}{done.leads && <span className="block warn-t">{t('business.leads')}</span>}</>}
            </div>
            {offer && <a className="btn pri" href={siteHref(site.slug, 'publish')}><Icon name="rocket" size={17} />{t('business.publish')}</a>}
          </div>
          {refusal.form && <p className="alert bad" role="alert" tabIndex={-1}><Icon name="warn" /><span>{refusal.form}</span></p>}
        </fieldset>
      </form>
    </>
  );
}

/** The seven days: open with one or more periods, closed, or not said. */
function Week({ days, lang, time, error, onChange }: { days: DayHours[]; lang: string; time: (hhmm: string) => string; error: (field: string) => string | undefined; onChange: (days: DayHours[]) => void }) {
  const { t } = useI18n();
  const name = (i: number) => siteText(lang, 'days.' + days[i % 7]!.day);
  const put = (i: number, d: DayHours) => onChange(days.map((x, j) => (j === i ? d : x)));
  const open = (d: DayHours, ranges: { opens: string; closes: string }[]): DayHours => ({ day: d.day, state: 'open', ranges });
  const like = (d: DayHours, from: DayHours): DayHours => (from.state === 'open' ? open(d, from.ranges) : { day: d.day, state: from.state });
  /** A day that opens gets the hours of the nearest open day above it, else below. */
  const usual = (i: number) => [...days.slice(0, i).reverse(), ...days.slice(i)].flatMap((d) => (d.state === 'open' ? [d.ranges] : []))[0] ?? [{ opens: '09:00', closes: '17:00' }];
  // The button that was pressed may be gone, or stand in another period: the focus goes to the new period, or to "add" of the same day.
  const box = useRef<HTMLDivElement>(null);
  const focus = useRef('');
  useEffect(() => { if (focus.current) box.current?.querySelector<HTMLElement>(focus.current)?.focus(); focus.current = ''; }, [days]);
  return (
    <>
      <div ref={box}>
        {days.map((d, i) => {
          const day = name(i);
          const ranges = d.state === 'open' ? d.ranges : [];
          const change = (n: number, x: Partial<{ opens: string; closes: string }>) => put(i, open(d, ranges.map((r, j) => (j === n ? { ...r, ...x } : r))));
          return (
            <div key={d.day} className="day" role="group" aria-label={day}>
              <b>{day}</b>
              <select className="inp" aria-label={`${day}: ${t('business.state')}`} value={d.state} onChange={(e) => put(i, e.target.value === 'open' ? open(d, usual(i)) : { day: d.day, state: e.target.value as 'closed' | 'unknown' })}>
                {(['open', 'closed', 'unknown'] as const).map((x) => <option key={x} value={x}>{t('business.day.' + x)}</option>)}
              </select>
              <div className="periods">
                {ranges.map((r, n) => {
                  const wrong = error(`days.${d.day}.${n}`);
                  const id = `err-${d.day}-${n}`;
                  const which = ranges.length > 1 ? `${day}, ${t('business.period', { n: n + 1 })}` : day;
                  const pick = (at: 'opens' | 'closes') => (
                    <select className="inp" aria-label={`${which}: ${t('business.' + at)}`} aria-invalid={!!wrong} aria-describedby={wrong && id} value={r[at]} onChange={(e) => change(n, { [at]: e.target.value })}>
                      {quarters(r[at], ...(at === 'closes' ? ['23:59'] : [])).map((x) => <option key={x} value={x}>{time(x)}</option>)}
                    </select>
                  );
                  return (
                    <div key={n} className={'period' + (wrong ? ' has-err' : '')}>
                      {pick('opens')}<span aria-hidden="true">–</span>{pick('closes')}
                      {ranges.length > 1 && <button type="button" className="icon-btn" aria-label={t('business.removePeriod', { day, n: n + 1 })} title={t('business.removePeriod', { day, n: n + 1 })} onClick={() => { focus.current = `.day:nth-child(${i + 1}) .add`; put(i, open(d, ranges.filter((_, j) => j !== n))); }}><Icon name="x" size={15} /></button>}
                      {n === ranges.length - 1 && <button type="button" className="icon-btn add" aria-label={t('business.addPeriod', { day })} title={t('business.addPeriod', { day })} onClick={() => { focus.current = `.day:nth-child(${i + 1}) .period:last-child select`; put(i, open(d, [...ranges, next(r.closes)])); }}><Icon name="plus" size={16} /></button>}
                      {wrong ? <span className="err" id={id}>{wrong}</span> : overnight(r) && <span className="hint">{t('business.overnight', { time: time(r.closes), day: name(i + 1) })}</span>}
                    </div>
                  );
                })}
              </div>
              {i > 0 && <Btn small kind="ghost" aria-label={`${t('business.same')} (${day})`} onClick={() => put(i, like(d, days[i - 1]!))}>{t('business.same')}</Btn>}
            </div>
          );
        })}
      </div>
      {days.some((d) => d.state === 'unknown') && <p className="card-b hint">{t('business.unknownHint')}</p>}
    </>
  );
}

/** A new period: an hour after the one before, for two hours, on the same day as long as there is room. */
function next(closes: string): { opens: string; closes: string } {
  const at = (h: number) => `${String(Math.min(h, 23)).padStart(2, '0')}:${h > 23 ? '45' : closes.slice(3)}`;
  const h = Number(closes.slice(0, 2));
  return { opens: at(h + 1), closes: at(h + 3) };
}
