// Hours & contact: what an owner changes most. The week as a picture that is also the form, a day that is different (a holiday) in one short
// question, the line at the top of every page with its end, phone and address, and beside it the head and the foot of the site as they will look.
// Saving sends only what changed (site.update, a merge patch). Times are written the way of the language of the admin, in the time zone of the site.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { formOf, KINDS, lastDayOf, mistakes, overnight, patchOf, quarters, tidy, untilAfter, zoneOf, type BusinessForm } from '../lib/business';
import { writeContact, writeHours, writeLine, type Contact } from '../lib/chrome';
import { useSaveKey, useSaveSettings, useTyped, useUnsaved } from '../lib/editing';
import { dayName, openNow, span, useSiteFmt } from '../lib/fmt';
import { langName, rowOf, rowSign, upper } from '../lib/langs';
import { hourName, longDay, nowIn } from '../lib/moments';
import { refused } from '../lib/refused';
import { replaceRoute, siteHref, useRoute } from '../lib/router';
import { useSession, useSite } from '../lib/session';
import { LANGS, loadDict, useI18n } from '../i18n';
import { FormModal } from '../ui/FormModal';
import { Btn, Card, Field, Icon, PageHead, Saver, Tag, useLoad, useToast } from '../ui/kit';
import { LinkPick, useTargets } from '../ui/LinkPick';
import { LivePage, usePageHtml } from '../ui/LivePage';
import { Drop } from '../ui/parts';
import { Waiting } from '../ui/Waiting';
import { same, today } from './shared';
import { formatTime } from '../../../src/i18n';
import { addressOrder, postalAddress } from '../../../src/core/address';
import type { DayCode, DayHours } from '../../../src/core/hours';
import './Business.css';

/** What the server names in an error, and the field of this screen. */
const FIELDS: Record<string, string> = { 'business.phone': 'phone', 'business.email': 'email', 'business.directionsUrl': 'directionsUrl', 'business.mapEmbed': 'mapEmbed', 'business.hours': 'hours', 'announcement.text': 'texts', 'announcement.href': 'href', 'announcement.until': 'until' };
type Range = { opens: string; closes: string };
/** The days of the week as Date counts them. */
const CODES: DayCode[] = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];
type Err = (field: string) => string | undefined;

/** `locale`: the main language of the site, in which somebody may have named the country. */
const contactOf = (f: BusinessForm, locale: string): Contact => { const x = tidy(f); return { phone: x.phone, shown: x.phoneDisplay || x.phone, email: x.email, address: postalAddress(x.address, locale) }; };

export default function Business() {
  const { t, lang, fmt } = useI18n();
  const s = useSession();
  const site = useSite();
  const toast = useToast();
  const st = site.info!.settings;
  const tz = zoneOf(st);
  const targets = useTargets();
  const stored = formOf(st);
  const { form: f, set, dirty, clash, saved } = useTyped<BusinessForm>(stored);
  useUnsaved(dirty);
  const update = useSaveSettings(clash);
  const canEdit = s.can('site.update');
  // The settings were read when the site was opened; an assistant may have changed the hours since.
  const { reload } = site;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => reload(), []);
  const [busy, setBusy] = useState(false);
  /** Mistakes show from the first try to save, and go as soon as they are corrected. */
  const [tried, setTried] = useState(0);
  const [refusal, setRefusal] = useState<Record<string, string>>({});
  /** Saved since the screen opened, and requests still go to the address from before. */
  const [leads, setLeads] = useState(false);
  const [asking, setAsking] = useState(false);
  const wanted = useRoute().query.has('day') && canEdit; // from the search
  useEffect(() => { if (wanted) { setAsking(true); replaceRoute(siteHref(site.slug, 'business')); } }, [wanted, site.slug]);
  /** The country as it was while somebody types in it: the fields of the address change their order when it is written. */
  const [country, setCountry] = useState<string>();
  const box = useRef<HTMLDivElement>(null);
  const line = useRef<HTMLDivElement>(null);
  // Fourteen lists of a day in quarters of an hour: each text is made once.
  const time = useMemo(() => { const made = new Map<string, string>(); return (hhmm: string) => made.get(hhmm) ?? made.set(hhmm, fmt.clock(hhmm)).get(hhmm)!; }, [fmt]);
  const found = tried ? mistakes(f, stored, st) : {};
  const err: Err = (field) => (found[field] ? t(found[field], { from: time('00:00'), to: time('23:59') }) : refusal[field]);
  // On a phone the field can be out of sight.
  useLayoutEffect(() => { if (tried) box.current?.querySelector<HTMLElement>('[aria-invalid=true],.has-err input,.has-err select,.note.bad')?.focus(); }, [tried, refusal]);

  const save = async () => {
    if (busy || !canEdit || !dirty) return;
    setRefusal({});
    setTried((n) => n + 1);
    if (Object.keys(mistakes(f, stored, st)).length) return;
    const patch = patchOf(f, stored, st);
    if (!patch) { saved(f); setTried(0); return; }
    setBusy(true);
    try {
      const r = await update(patch) as { warnings?: string[] } | null;
      if (!r) return;
      setTried(0);
      saved(f);
      setLeads(!!r.warnings?.length);
      toast(t(s.can('publish') ? 'list.saved' : 'business.savedAsk'));
      site.reload();
    } catch (x) {
      setRefusal(Object.fromEntries(Object.entries(refused(x, t, Object.keys(FIELDS))).map(([k, v]) => [FIELDS[k] ?? k, v])));
    } finally { setBusy(false); }
  };
  useSaveKey(() => void save());
  const drop = () => { set(stored); setTried(0); setRefusal({}); };

  const moved = !same(f.address, stored.address);
  const linkHint = (field: 'directionsUrl' | 'mapEmbed') => (moved && f[field] && f[field] === stored[field] ? <span className="warn-t">{t('business.moved')}</span> : t(`business.${field}Hint`));
  const kinds = [...new Set([...KINDS, f.type])].map((k) => ({ k, label: KINDS.includes(k) ? t('business.type.' + k) : k })).sort((a, b) => Number(a.k === 'LocalBusiness') - Number(b.k === 'LocalBusiness') || a.label.localeCompare(b.label, lang));
  const now = openNow(st.business as Parameters<typeof openNow>[0], tz);
  return (
    <div className="with-side">
      <div className="main-c" ref={box}>
        <PageHead title={t('nav.business')} sub={now && <><Icon name="clock" size={16} />{t('home.' + now.k, { at: now.at ? fmt.clock(now.at) : '' })}</>} actions={canEdit && <Btn kind="pri" icon="calendar" onClick={() => setAsking(true)}>{t('business.day')}</Btn>} />
        <fieldset disabled={!canEdit} className="biz" onKeyDown={(e) => { if (e.key === 'Enter' && !e.defaultPrevented && (e.target as HTMLElement).matches('input:not([type=checkbox])')) void save(); }}>
          <Card title={t('business.hours')} actions={<Waiting of={['settings:hours']} />} pad={false}>
            <Week canEdit={canEdit} days={f.days} was={stored.days} tz={tz} time={time} error={err} onChange={(days) => set({ days })} />
            {err('hours') && <p className="box-b err" role="alert">{err('hours')}</p>}
          </Card>
          <div ref={line}><Line canEdit={canEdit} f={f} set={set} err={err} tz={tz} targets={targets} /></div>
          <div className="grid g2 biz-2">
            <Card title={t('business.reach')} actions={<Waiting of={['settings:phone', 'settings:email']} />}>
              <div className="stack">
                <Field label={t('business.phone')} hint={/^\s*[\d(]/.test(f.phone) && !/^\s*00/.test(f.phone) ? <span className="warn-t">{t('business.phoneNoCode')}</span> : t('business.phoneHint')} error={err('phone')}><input className="inp" type="tel" autoComplete="off" value={f.phone} onChange={(e) => set({ phone: e.target.value })} /></Field>
                <Field label={t('business.phoneDisplay')} hint={t('business.phoneDisplayHint')} error={err('phoneDisplay')}><input className="inp" autoComplete="off" value={f.phoneDisplay} placeholder={f.phone} onChange={(e) => set({ phoneDisplay: e.target.value })} /></Field>
                <Field label={t('business.email')} error={err('email')}><input className="inp" type="email" autoComplete="off" value={f.email} onChange={(e) => set({ email: e.target.value })} /></Field>
                {leads && !dirty && <p className="note warn" role="status"><Icon name="mail" /><span>{t('business.leads')}</span></p>}
                <Field label={t('business.type')} hint={t('business.typeHint')}><select className="inp" value={f.type} onChange={(e) => set({ type: e.target.value })}>{kinds.map(({ k, label }) => <option key={k} value={k}>{label}</option>)}</select></Field>
              </div>
            </Card>
            <Card title={t('business.address')} actions={<Waiting of={['settings:address']} />}>
              <div className="stack">
                <div className="grid biz-a">
                  {([...addressOrder(country ?? f.address.country, st.defaultLocale), 'country'] as const).map((k) => <Field key={k} wide={k === 'street' || k === 'country'} label={t('business.' + k)} hint={k === 'country' ? t('business.countryHint') : undefined}><input className="inp" autoComplete="off" value={f.address[k]} onFocus={() => setCountry(f.address.country)} onBlur={() => setCountry(undefined)} onChange={(e) => set({ address: { ...f.address, [k]: e.target.value } })} /></Field>)}
                </div>
                <Field label={t('business.directionsUrl')} hint={linkHint('directionsUrl')} error={err('directionsUrl')}><input className="inp" type="url" value={f.directionsUrl} onChange={(e) => set({ directionsUrl: e.target.value })} /></Field>
                {(stored.mapEmbed || f.mapEmbed) && <Field label={t('business.mapEmbed')} hint={linkHint('mapEmbed')} error={err('mapEmbed')}><input className="inp" value={f.mapEmbed} onChange={(e) => set({ mapEmbed: e.target.value })} /></Field>}
              </div>
            </Card>
          </div>
        </fieldset>
        {refusal.form && <p className="note bad" role="alert" tabIndex={-1}><Icon name="warn" /><span>{refusal.form}</span></p>}
        {dirty && canEdit && <Saver text={t('sections.unsaved')} busy={busy} onDrop={drop} onSave={() => void save()} />}
      </div>
      <Look f={f} stored={stored} version={site.info!.version ?? ''} />
      {asking && <OneDay days={f.days} time={time} tz={tz} locales={st.locales} old={Object.values(f.texts).find((x) => x.trim())} onClose={() => setAsking(false)} onDone={(x) => { set(x); setAsking(false); line.current?.scrollIntoView?.({ block: 'center' }); }} />}
    </div>
  );
}

/** The head and the foot of the home page, with what is typed in the form. */
function Look({ f, stored, version }: { f: BusinessForm; stored: BusinessForm; version: string }) {
  const { t } = useI18n();
  const { info, locale } = useSite();
  const main = info!.settings.defaultLocale;
  const page = usePageHtml(locale === main ? '/' : `/${locale}`, version);
  const line = tidy(f).texts, text = line[locale] || line[main] || Object.values(line).find(Boolean) || '';
  const over = !!f.until && Date.parse(f.until) <= Date.now();
  const what = JSON.stringify([f.days, contactOf(f, main), over ? '' : text, f.href]);
  const was = JSON.stringify([stored.days, contactOf(stored, main)]);
  const edit = useCallback((doc: Document) => {
    const [days, contact, top, href] = JSON.parse(what) as [DayHours[], Contact, string, string];
    const [oldDays, old] = JSON.parse(was) as [DayHours[], Contact];
    writeLine(doc, top, href);
    if (!same(days, oldDays)) writeHours(doc, days, locale);
    writeContact(doc, old, contact);
    // Of the foot only what is written on this screen: else the hours are out of sight.
    doc.querySelectorAll<HTMLElement>('.kzf-cols>div').forEach((x) => { x.hidden = !x.querySelector('.kz-hours,[href^="tel:"],[href^="mailto:"]') && ![...x.querySelectorAll('li')].some((li) => !li.querySelector('a')); });
  }, [what, was, locale]);
  return (
    <aside className="side-c">
      <div className="look"><p className="look-h"><b>{t('business.look')}</b><span>{t('list.draft')}</span></p>
        <LivePage page={page} width={390} title={t('business.look')} edit={edit} css={'main{max-height:8rem;overflow:hidden;mask-image:linear-gradient(#000 35%,transparent)}.kzf-bottom{display:none}.kzf{padding-block:2rem!important}'} /></div>
    </aside>
  );
}

// ---- the week ----
const min = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3));
/** A period as part of the day; what goes on after midnight stays in the row of the day it began. */
const spanOf = (r: Range): [number, number] => [min(r.opens), min(r.closes) + (overnight(r) ? 1440 : 0)];

/** The seven days: open with one or more periods, closed, or not said. Every day is a line on the same hours, so the week reads as a picture. */
function Week({ canEdit, days, was, tz, time, error, onChange }: { canEdit: boolean; days: DayHours[]; was: DayHours[]; tz: string; time: (hhmm: string) => string; error: Err; onChange: (days: DayHours[]) => void }) {
  const { t, lang } = useI18n();
  const name = (i: number) => dayName(lang, days[i % 7]!.day);
  const put = (i: number, d: DayHours) => onChange(days.map((x, j) => (j === i ? d : x)));
  const open = (d: DayHours, ranges: Range[]): DayHours => ({ day: d.day, state: 'open', ranges });
  const like = (d: DayHours, from: DayHours): DayHours => (from.state === 'open' ? open(d, from.ranges) : { day: d.day, state: from.state });
  /** A day that opens gets the hours it had, else those of the nearest open day above it, else below. */
  const usual = (i: number) => [was[i]!, ...days.slice(0, i).reverse(), ...days.slice(i)].flatMap((d) => (d.state === 'open' ? [d.ranges] : []))[0] ?? [{ opens: '09:00', closes: '17:00' }];
  // The button that was pressed may be gone, or stand in another period: the focus goes to the new period, or to the menu of the same day.
  const box = useRef<HTMLDivElement>(null);
  const focus = useRef('');
  useEffect(() => { if (focus.current) box.current?.querySelector<HTMLElement>(focus.current)?.focus(); focus.current = ''; }, [days]);
  /** On a phone a day opens when somebody taps it. */
  const [wide, setWide] = useState<DayCode>();
  const all = [...days, ...was].flatMap((d) => (d.state === 'open' ? d.ranges.map(spanOf) : []));
  const from = Math.min(480, ...all.map(([a]) => Math.floor(a / 60) * 60)), to = Math.max(1200, ...all.map(([, b]) => Math.ceil(b / 60) * 60));
  const place = ([a, b]: [number, number]) => ({ insetInlineStart: `${((a - from) / (to - from)) * 100}%`, width: `${((b - a) / (to - from)) * 100}%` });
  const every = to - from > 960 ? 240 : 180;
  const ticks = Array.from({ length: Math.floor((to - from) / 60) + 1 }, (_, i) => from + i * 60).filter((m) => m % every === 0 && m < to - 30);
  const { day: thisDay, minute } = nowIn(tz);
  const says = (d: DayHours) => (d.state === 'open' ? d.ranges.map((r, n) => <span key={n}>{n > 0 && rowSign(lang)}<span className="nowrap">{span(lang, r.opens, r.closes)}</span></span>) : t('business.day.' + d.state));
  return (
    <>
      <div ref={box} className="week">
        {days.map((d, i) => {
          const day = name(i);
          const ranges = d.state === 'open' ? d.ranges : [];
          const old = was[i]!;
          const moved = !same(d, old);
          const isToday = d.day === thisDay;
          const change = (n: number, x: Partial<Range>) => put(i, open(d, ranges.map((r, j) => (j === n ? { ...r, ...x } : r))));
          const bad = ranges.some((_, n) => error(`days.${d.day}.${n}`));
          return (
            <div key={d.day} className={'day' + (isToday ? ' now' : '') + (moved ? ' moved' : '') + (wide === d.day || bad ? ' open' : '') + (d.state === 'open' ? '' : ' shut')} role="group" aria-label={day}>
              <b className="row wrap day-n">{upper(day, lang)}{isToday && <Tag>{t('business.today')}</Tag>}</b>
              <button type="button" className="opener" aria-expanded={wide === d.day} onClick={() => setWide(wide === d.day ? undefined : d.day)}><span className="grow"><b>{upper(day, lang)}</b>{isToday && <Tag>{t('business.today')}</Tag>}</span><span>{says(d)}</span><Icon name="fold" size={16} /></button>
              <input type="checkbox" role="switch" checked={d.state === 'open'} aria-label={t('business.isOpen', { day })} onChange={(e) => put(i, e.target.checked ? open(d, usual(i)) : { day: d.day, state: 'closed' })} />
              <span className="day-o" aria-hidden="true">{t('business.day.' + d.state)}</span>
              <div className="periods">
                {d.state !== 'open' && <span className="shut-t">{t('business.day.' + d.state)}</span>}
                {ranges.map((r, n) => {
                  const wrong = error(`days.${d.day}.${n}`);
                  const id = `err-${d.day}-${n}`;
                  const which = ranges.length > 1 ? rowOf([day, t('business.period', { n: n + 1 })], lang) : day;
                  const pick = (at: 'opens' | 'closes') => (
                    <select className="inp" aria-label={`${which}: ${t('business.' + at)}`} aria-invalid={!!wrong} aria-describedby={wrong && id} value={r[at]} onChange={(e) => change(n, { [at]: e.target.value })}>
                      {quarters(r[at], ...(at === 'closes' ? ['23:59'] : [])).map((x) => <option key={x} value={x}>{time(x)}</option>)}
                    </select>
                  );
                  return (
                    <div key={n} className={'row wrap period' + (wrong ? ' has-err' : '')}>
                      {pick('opens')}<span aria-hidden="true">–</span>{pick('closes')}
                      {ranges.length > 1 && <button type="button" className="icon-btn" aria-label={t('business.removePeriod', { day, n: n + 1 })} title={t('business.removePeriod', { day, n: n + 1 })} onClick={() => { focus.current = `.day:nth-child(${i + 1}) .drop-box>button`; put(i, open(d, ranges.filter((_, j) => j !== n))); }}><Icon name="x" size={15} /></button>}
                      {wrong ? <span className="err" id={id}>{wrong}</span> : overnight(r) && <span className="hint">{t('business.overnight', { time: time(r.closes), day: name(i + 1) })}</span>}
                    </div>
                  );
                })}
              </div>
              <span className="day-b" aria-hidden="true">
                {ticks.map((m) => <i key={m} className="tick" style={{ insetInlineStart: `${((m - from) / (to - from)) * 100}%` }} />)}
                {moved && old.state === 'open' && old.ranges.map((r, n) => <i key={'w' + n} className="old" style={place(spanOf(r))} />)}
                {ranges.map((r, n) => <i key={n} className="hrs" style={place(spanOf(r))} />)}
                {isToday && minute >= from && minute <= to && <i className="mark" style={{ insetInlineStart: `${((minute - from) / (to - from)) * 100}%` }} />}
              </span>
              {canEdit && <Drop className="icon-btn" label={<><Icon name="dots" size={17} /><span className="vh">{t('business.more', { day })}</span></>}>{(close) => {
                const act = (icon: string, text: string, next: () => void) => <button type="button" className="drop-i" onClick={() => { close(); next(); }}><Icon name={icon} size={16} />{text}</button>;
                return <>
                  {d.state === 'open' && act('plus', t('business.addPeriod'), () => { focus.current = `.day:nth-child(${i + 1}) .period:last-child select`; setWide(d.day); put(i, open(d, [...ranges, next(ranges.at(-1)!.closes)])); })}
                  {i > 0 && act('up', t('business.sameAs', { day: name(i - 1) }), () => put(i, like(d, days[i - 1]!)))}
                  {act('copy', t('business.sameAll'), () => onChange(days.map((x) => like(x, d))))}
                  {d.state !== 'unknown' && act('eye', t('business.unlist'), () => put(i, { day: d.day, state: 'unknown' }))}
                </>;
              }}</Drop>}
            </div>
          );
        })}
        <p className="sub week-f"><span>{t('business.zone', { zone: tz.replaceAll('_', ' ') })}</span><span className="day-b" aria-hidden="true">{ticks.filter((_, i) => i % 2 === 0).map((m) => <small key={m} style={{ insetInlineStart: `${((m - from) / (to - from)) * 100}%` }}>{hourName(lang, m)}</small>)}</span></p>
      </div>
      {days.some((d) => d.state === 'unknown') && <p className="week-h hint">{t('business.unknownHint')}</p>}
    </>
  );
}

/** A new period: an hour after the one before, for two hours, on the same day as long as there is room. */
function next(closes: string): Range {
  const at = (h: number) => `${String(Math.min(h, 23)).padStart(2, '0')}:${h > 23 ? '45' : closes.slice(3)}`;
  const h = Number(closes.slice(0, 2));
  return { opens: at(h + 1), closes: at(h + 3) };
}

// ---- the line at the top ----
function Line({ canEdit, f, set, err, tz, targets }: { canEdit: boolean; f: BusinessForm; set: (x: Partial<BusinessForm>) => void; err: Err; tz: string; targets: ReturnType<typeof useTargets> }) {
  const { t, lang } = useI18n();
  const fmt = useSiteFmt();
  const site = useSite();
  const locales = site.info!.settings.locales;
  const many = locales.length > 1;
  const written = Object.values(f.texts).find((x) => x.trim());
  const ends = f.until && !isNaN(Date.parse(f.until)) ? fmt.date(f.until) : '';
  const over = !!ends && Date.parse(f.until) <= Date.now();
  return (
    <Card title={t('business.line')} actions={<><Waiting of={['settings:line']} />{canEdit && (written || f.href || f.until) && <Btn small kind="ghost" icon="x" onClick={() => set({ texts: Object.fromEntries(locales.map((l) => [l, ''])), href: '', until: '' })}>{t('business.lineOff')}</Btn>}</>}>
      <div className="stack">
        {locales.map((l) => (
          <Field key={l} label={many ? t('business.textIn', { locale: langName(l, lang) }) : t('business.text')} hint={!many ? t('business.textHint') : l === locales.at(-1) ? t('business.textHintMany') : undefined} error={l === locales[0] ? err('texts') : undefined}>
            <input className="inp" lang={l} value={f.texts[l] ?? ''} placeholder={many ? written : undefined} onChange={(e) => set({ texts: { ...f.texts, [l]: e.target.value } })} />
          </Field>
        ))}
        <div className="grid g2">
          <Field label={t('business.lastDay')} error={err('until')} hint={!ends ? t('business.lastDayHint') : over ? <span className="warn-t">{t('business.ended', { when: ends })}</span> : t('business.ends', { when: ends })}>
            <input className="inp" type="date" value={f.until && lastDayOf(f.until, tz)} onChange={(e) => set({ until: e.target.value ? untilAfter(e.target.value, tz) : '' })} />
          </Field>
          <div className={'field' + (err('href') ? ' has-err' : '')}><span className="lbl" aria-hidden="true">{t('business.link')}</span>
            <LinkPick label={t('business.link')} value={f.href} targets={targets} invalid={!!err('href')} onChange={(href) => set({ href })} />
            {err('href') ? <span className="err">{err('href')}</span> : <span className="hint">{t('business.linkHint')}</span>}
          </div>
        </div>
      </div>
    </Card>
  );
}

// ---- one day that is different ----
/** A text of the admin in a language of the site, when the admin speaks that language. */
async function sayIn(locale: string, key: string, vars: Record<string, string>): Promise<string> {
  const id = [locale, locale.split('-')[0]!].find((l) => LANGS.some((x) => x.id === l));
  if (!id) return '';
  const [dict, en] = await Promise.all([loadDict(id), loadDict('en')]);
  return dict === en && id !== 'en' ? '' : (dict[key] ?? '').replace(/\{(\w+)\}/g, (m, k: string) => vars[k] ?? m);
}

/** A holiday, or a day with other hours. The hours of the week stay as they are: the line at the top says it, and goes by itself after the last day. */
function OneDay({ days, time, tz, locales, old, onClose, onDone }: { days: DayHours[]; time: (hhmm: string) => string; tz: string; locales: string[]; old?: string; onClose: () => void; onDone: (x: Partial<BusinessForm>) => void }) {
  const { t, lang } = useI18n();
  const site = useSite();
  const now = today(tz);
  const [day, setDay] = useState(now);
  const [last, setLast] = useState('');
  const [closed, setClosed] = useState(true);
  /** The hours of that day of the week, from the first opening to the last closing; those of the first open day when it is closed then. */
  const usual = useMemo<Range>(() => {
    const code = day && CODES[new Date(`${day}T00:00:00Z`).getUTCDay()];
    const open = days.flatMap((d) => (d.state === 'open' ? [d] : []));
    const { ranges = [] } = open.find((d) => d.day === code) ?? open[0] ?? {};
    return ranges.length ? { opens: ranges[0]!.opens, closes: ranges.at(-1)!.closes } : { opens: '09:00', closes: '17:00' };
  }, [day, days]);
  const [typed, setTyped] = useState<Range>();
  const r = typed ?? usual;
  // Only a site with a form for appointments has somebody to tell that the form goes on offering this day.
  const books = useLoad(() => site.call<{ forms: { kind: string }[] }>('forms.list').then((x) => x.forms.some((f) => f.kind === 'booking'), () => false), [site.slug]).data;
  const [texts, setTexts] = useState<Record<string, string>>({});
  const [touched, setTouched] = useState(false);
  const end = last > day ? last : day;
  useEffect(() => {
    let live = true;
    const key = `business.say.${closed ? 'closed' : 'hours'}${end > day ? 'Long' : ''}`;
    void Promise.all(locales.map(async (l) => [l, day ? await sayIn(l, key, { day: longDay(l, day), last: longDay(l, end), from: formatTime(r.opens, l), to: formatTime(r.closes, l) }) : ''] as const)).then((x) => { if (live) setTexts(Object.fromEntries(x)); });
    return () => { live = false; };
  }, [day, end, closed, r, locales]);
  const add = (n: number) => new Date(Date.parse(`${now}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
  const pick = (at: 'opens' | 'closes') => <Field label={t('business.' + (at === 'opens' ? 'from' : 'to'))}><select className="inp" value={r[at]} onChange={(e) => { setTouched(true); setTyped({ ...r, [at]: e.target.value }); }}>{quarters(r[at]).map((x) => <option key={x} value={x}>{time(x)}</option>)}</select></Field>;
  const missing = locales.filter((l) => !texts[l]);
  return (
    <FormModal dirty={touched} title={t('business.day')} onClose={onClose} footer={<Btn kind="pri" disabled={!day || missing.length === locales.length} onClick={() => onDone({ texts: Object.fromEntries(locales.map((l) => [l, texts[l] ?? ''])), href: '', until: untilAfter(end, tz) })}>{t('business.dayGo')}</Btn>}>
      <div className="picks" role="group" aria-label={t('business.firstDay')}>{[[now, 'business.today'], [add(1), 'business.tomorrow']].map(([d, k]) => <button key={d} type="button" className={day === d && !last ? 'on' : ''} aria-pressed={day === d && !last} onClick={() => { setDay(d!); setLast(''); }}>{t(k!)}</button>)}</div>
      <div className="grid g2">
        <Field label={t('business.firstDay')}><input className="inp" type="date" min={now} value={day} onChange={(e) => { setTouched(true); setDay(e.target.value); }} /></Field>
        <Field label={t('business.untilDay')} hint={t('business.untilDayHint')}><input className="inp" type="date" min={day || now} value={last} onChange={(e) => { setTouched(true); setLast(e.target.value); }} /></Field>
      </div>
      <div className="row"><div className="seg" role="group" aria-label={t('business.hours')}>{[true, false].map((x) => <button key={String(x)} type="button" className={closed === x ? 'on' : ''} aria-pressed={closed === x} onClick={() => { setTouched(true); setClosed(x); }}>{t(x ? 'business.day.closed' : 'business.other')}</button>)}</div></div>
      {!closed && <div className="grid g2">{pick('opens')}{pick('closes')}</div>}
      <div className="stack say">{locales.filter((l) => texts[l]).map((l) => <p key={l} lang={l}>{texts[l]}</p>)}</div>
      {books && <p className="note"><Icon name="calendar" /><span>{t('business.dayBooks')}</span></p>}
      <p className="hint">{t('business.dayHint')}{missing.length > 0 && <> {t('business.dayMissing', { languages: missing.map((l) => langName(l, lang)) })}</>}{old && <> {t('business.dayOld', { text: old })}</>}</p>
    </FormModal>
  );
}
