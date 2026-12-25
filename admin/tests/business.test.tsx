// The Business screen: what an owner changes there is sent, and only that; mistakes stand at their field.
import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ApiError, type Scope } from '../src/lib/api';
import { dayStart, lastDayOf, quarters, untilAfter } from '../src/lib/business';
import { navGroups } from '../src/lib/nav';
import { hasUnsaved } from '../src/lib/router';
import { makeSession, SessionCtx, SiteCtx, type SiteState } from '../src/lib/session';
import Business from '../src/screens/Business';
import Settings from '../src/screens/Settings';
import { Shell } from '../src/shell/Shell';
import { ConfirmProvider, ToastProvider } from '../src/ui/kit';
import { stage } from './stage';

afterEach(cleanup);

const DAYS = ['Mo', 'Tu', 'We', 'Th', 'Fr'];
const HOURS = [{ days: DAYS, opens: '09:30', closes: '19:30' }, { days: ['Sa'], opens: '09:00', closes: '19:00' }, { days: ['Su'], opens: '11:00', closes: '18:00' }];
const BUSINESS = { type: 'NailSalon', phone: '+15555550123', phoneDisplay: '(555) 555-0123', email: 'owner@example.com', address: { street: '1 Main Street', locality: 'Springfield' }, directionsUrl: 'https://maps.example.com/1', hours: HOURS };
const plain = (x: unknown) => JSON.parse(JSON.stringify(x));

/** The screen for a key with this scope; what is saved comes back from the server. `answer`: what site.update says. */
function open(more: Record<string, unknown> = {}, { scope = 'content' as Scope, locales = ['en'], locale = 'en', answer = (): unknown => ({}), ui = <Business />, forms = [] as { kind: string }[] } = {}) {
  const saved: any[] = [];
  let settings: any = { name: 'Salon', locales, defaultLocale: 'en', timezone: 'America/Chicago', business: BUSINESS, ...more };
  const session = makeSession({ id: 't', name: 'n', scopes: [scope], site: 'salon' }, [{ name: 'site.update', title: '', scope: 'content', write: true }, { name: 'publish', title: '', scope: 'publish', write: true }], () => {});
  const merge = (a: any, p: any): any => (p && typeof p === 'object' && !Array.isArray(p) ? Object.fromEntries(Object.entries({ ...(typeof a === 'object' ? a : {}), ...Object.fromEntries(Object.entries(p).map(([k, v]) => [k, merge(a?.[k], v)])) }).filter(([, v]) => v !== null)) : p);
  const call = async (name: string, input: any): Promise<any> => {
    if (name === 'forms.list') return { forms };
    if (name !== 'site.update') return { pages: [{ path: '/contact', title: 'Contact' }] };
    const r = answer();
    saved.push(plain(input.patch));
    settings = merge(settings, input.patch);
    queueMicrotask(again); // the site is read again after every write
    return r;
  };
  const again = () => { if (view) act(() => view!.rerender(tree())); };
  const tree = () => {
    const site: SiteState = { slug: 'salon', info: { slug: 'salon', settings, domains: [], published: 1 }, error: undefined, reload: again, renew: async () => {}, epoch: 0, locale, setLocale: () => {}, call };
    return <ToastProvider><ConfirmProvider><SessionCtx.Provider value={session}><SiteCtx.Provider value={site}>{ui}</SiteCtx.Provider></SessionCtx.Provider></ConfirmProvider></ToastProvider>;
  };
  let view: ReturnType<typeof render> | undefined; // the screen reads the settings again when it opens
  view = render(tree());
  return saved;
}
const shown = (name: string | RegExp) => { const x = screen.getByLabelText(name) as HTMLSelectElement; return [...x.options].find((o) => o.value === x.value)!.textContent; };
const field = (name: string | RegExp) => screen.getByLabelText(name, { selector: 'input,select' }) as HTMLInputElement;
const put = (name: string | RegExp, value: string) => fireEvent.change(field(name), { target: { value } });
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const save = () => press('Save');
const toggle = (day: string) => fireEvent.click(screen.getByRole('switch', { name: `${day}: open` }));
/** A choice in the menu at the end of a day. */
const pick = (day: string, name: string | RegExp) => { press(`More for ${day}`); press(name); };
/** What stands at the field instead of its hint. */
const wrong = (name: string | RegExp) => field(name).closest('.field')!.querySelector('.err')?.textContent;

describe('the opening hours', () => {
  it('Sunday closes earlier: only the hours are sent, and a key that may not publish is told who does', async () => {
    const saved = open();
    expect(shown('Sunday: closes')).toBe('6:00 PM');
    put('Sunday: closes', '17:00');
    save();
    await screen.findByText(/after somebody who may publish does so/);
    expect(saved).toEqual([{ business: { hours: [...HOURS.slice(0, 2), { days: ['Su'], opens: '11:00', closes: '17:00' }] } }]);
    expect(field('Sunday: closes').value).toBe('17:00');
    expect(screen.queryByRole('button', { name: 'Save' })).toBe(null); // nothing changed since
  });

  it('closed, not listed, two periods, and the same as the day above', async () => {
    const saved = open();
    toggle('Monday');
    pick('Tuesday', 'Same hours as Monday');
    pick('Wednesday', /^Add a period/);
    expect(document.activeElement).toBe(field('Wednesday, period 2: opens'));
    put('Wednesday, period 1: closes', '12:00');
    put('Wednesday, period 2: opens', '13:00');
    put('Wednesday, period 2: closes', '18:00');
    pick('Thursday', 'Same hours as Wednesday');
    press('Remove period 2 of Thursday');
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'More for Thursday' }));
    put('Friday: closes', '02:00');
    expect(within(screen.getByRole('group', { name: 'Friday' })).getByText('until 2:00 AM on Saturday')).toBeTruthy();
    pick('Saturday', 'Leave this day out of the list');
    save();
    await waitFor(() => expect(saved).toHaveLength(1));
    expect(saved[0]).toEqual({ business: { hoursUnlisted: 'unknown', hours: [
      { days: ['Mo', 'Tu'], closed: true }, { days: ['We'], opens: '09:30', closes: '12:00' }, { days: ['We'], opens: '13:00', closes: '18:00' },
      { days: ['Th'], opens: '09:30', closes: '12:00' }, { days: ['Fr'], opens: '09:30', closes: '02:00' }, { days: ['Su'], opens: '11:00', closes: '18:00' },
    ] } });
  });

  it('the hours of one day for the whole week, and back to what is stored', async () => {
    const saved = open();
    pick('Saturday', 'Use these hours for every day');
    expect([shown('Monday: opens'), shown('Sunday: closes')]).toEqual(['9:00 AM', '7:00 PM']);
    press('Discard');
    expect([shown('Monday: opens'), shown('Sunday: closes')]).toEqual(['9:30 AM', '6:00 PM']);
    toggle('Sunday');
    toggle('Sunday'); // opens again with the hours that it had
    expect([shown('Sunday: opens'), screen.queryByRole('button', { name: 'Save' })]).toEqual(['11:00 AM', null]);
    expect(saved).toEqual([]);
  });

  it('a site without hours says nothing about a day until somebody does; one open day closes no other', async () => {
    const saved = open({ business: { type: 'LocalBusiness' } });
    expect(within(screen.getByRole('group', { name: 'Tuesday' })).getAllByText('Not listed')).toBeTruthy();
    toggle('Tuesday');
    save();
    await waitFor(() => expect(saved).toEqual([{ business: { hoursUnlisted: 'unknown', hours: [{ days: ['Tu'], opens: '09:00', closes: '17:00' }] } }]));
    pick('Tuesday', 'Leave this day out of the list');
    save();
    await waitFor(() => expect(saved[1]).toEqual({ business: { hours: null } }));
  });

  it('writes the times as the person reads them, whatever the language of the site, and keeps one that is no quarter of an hour', () => {
    open({ business: { hours: [{ days: ['Mo'], opens: '09:10', closes: '23:59' }] } }, { locales: ['en', 'vi'], locale: 'vi' });
    expect(['Monday: opens', 'Monday: closes'].map((x) => shown(x)!.replace(/\s/g, ' '))).toEqual(['9:10 AM', '11:59 PM']);
    expect(quarters('09:10')).toHaveLength(97);
  });

  it('a wrong period is named at the period, gets the focus, and nothing is saved', async () => {
    const saved = open();
    put('Sunday: closes', '11:00');
    save();
    expect(screen.getByRole('group', { name: 'Sunday' }).textContent).toContain('Opening and closing time are the same. For all day choose 12:00 AM to 11:59 PM.');
    expect(document.activeElement).toBe(field('Sunday: opens'));
    put('Sunday: closes', '17:00');
    expect(field('Sunday: opens').getAttribute('aria-invalid')).toBe('false');
    pick('Sunday', /^Add a period/);
    put('Sunday, period 2: opens', '16:00');
    save();
    expect(screen.getByText('This starts before another period of the day has ended.').id).toBe(field('Sunday, period 2: opens').getAttribute('aria-describedby'));
    expect(saved).toEqual([]);
  });
});

describe('phone, email and address', () => {
  it('a new number does not leave the old one for visitors to read', async () => {
    const saved = open();
    put(/^Phone(?! as)/, '+1 555 555 0199');
    save();
    expect(wrong(/^Phone as visitors/)).toContain('This is not the number that is called.');
    expect([field(/^Phone as visitors/), field(/^Phone(?! as)/)].map((x) => x.getAttribute('aria-invalid'))).toEqual(['true', null]);
    for (const same of ['(555) 555-0199', '0555 555 0199 ext. 3', '1-555-555-0199']) { put(/^Phone as visitors/, same); expect(wrong(/^Phone as visitors/)).toBeUndefined(); }
    put(/^Phone as visitors/, '');
    save();
    await waitFor(() => expect(saved).toEqual([{ business: { phone: '+1 555 555 0199', phoneDisplay: null } }]));
  });

  it('mistakes stand at their field; what was wrong before and is not touched does not stop the rest', async () => {
    const saved = open({ business: { ...BUSINESS, email: 'ask at the desk' } });
    put(/^Phone(?! as)/, 'call us');
    put(/^Map link/, 'our map');
    save();
    expect([wrong(/^Phone(?! as)/), wrong(/^Map link/), wrong(/^Email/)]).toEqual(['A number has digits, spaces and + ( ) . - only.', 'This is not a web address. It starts with https://.', undefined]);
    put(/^Phone(?! as)/, BUSINESS.phone);
    put(/^Map link/, 'maps.example.com/2');
    save();
    await waitFor(() => expect(saved).toEqual([{ business: { directionsUrl: 'https://maps.example.com/2' } }]));
    put(/^Email/, 'owner');
    save();
    expect(wrong(/^Email/)).toContain('name@example.com');
  });

  it('a new address asks about the map and drops the place of the old one', async () => {
    const saved = open({ business: { ...BUSINESS, geo: { lat: 1, lng: 2 }, mapEmbed: 'https://maps.example.com/embed' } });
    put('Street and number', ' 5 New Road ');
    expect(screen.getAllByText('The address is new. Does this still lead there?')).toHaveLength(2);
    put(/^Map on the page/, '<iframe src="https://maps.example.com/embed?a=1&amp;b=2" width="600"></iframe>');
    save();
    await waitFor(() => expect(saved).toEqual([{ business: { address: { street: '5 New Road' }, geo: null, mapEmbed: 'https://maps.example.com/embed?a=1&b=2' } }]));
  });

  it('asks for the parts of the address in the order of the country, once that is written', async () => {
    open();
    const parts = () => [...document.querySelectorAll('.biz-a .field')].map((x) => x.querySelector('.lbl')!.textContent!.replace(/\W.*/, ''));
    expect(parts()).toEqual(['Street', 'City', 'State', 'Postal', 'Country']);
    const country = field(/^Country/);
    act(() => country.focus());
    put(/^Country/, 'JP');
    expect(parts()).toEqual(['Street', 'City', 'State', 'Postal', 'Country']);
    act(() => country.blur());
    expect(parts()).toEqual(['Postal', 'State', 'City', 'Street', 'Country']);
  });

  it('a number without the code of the country says what that means', () => {
    open();
    put(/^Phone(?! as)/, '(555) 555-0100');
    expect(screen.getByText(/^Without the country code, like \+1/)).toBeTruthy();
    put(/^Phone(?! as)/, '+1 555 555 0100');
    expect(screen.queryByText(/^Without the country code/)).toBe(null);
  });

  it('a kind of business that the list does not know reads as words', () => {
    open({ business: { ...BUSINESS, type: 'HVACBusiness' } });
    expect(shown(/^Kind of business/)).toBe('HVAC business');
    cleanup();
    open({ business: { ...BUSINESS, type: 'BikeStore' } });
    expect(shown(/^Kind of business/)).toBe('Bike shop');
  });

  it('says when requests still go to the email address from before', async () => {
    open({}, { scope: 'publish', answer: () => ({ warnings: ['…'] }) });
    put(/^Email/, 'new@example.com');
    save();
    await screen.findByText(/still go to the email address from before/);
    expect(screen.getByText('Saved. Visitors see it after you publish.')).toBeTruthy();
  });

  it('the Enter key in a field saves', async () => {
    const saved = open();
    put(/^Email/, 'desk@example.com');
    fireEvent.keyDown(field(/^Email/), { key: 'Enter' });
    await waitFor(() => expect(saved).toEqual([{ business: { email: 'desk@example.com' } }]));
  });

  it('what the server refuses stands at its field', async () => {
    open({}, { answer: () => { throw new ApiError({ code: 'invalid_input', message: 'x', data: [{ field: 'business.directionsUrl', message: 'Not like this.' }] }); } });
    put(/^Map link/, 'https://maps.example.com/3');
    save();
    await waitFor(() => expect(wrong(/^Map link/)).toBe('This does not fit here. Please check it.'));
  });
});

describe('the line at the top of every page', () => {
  const UNTIL = '2099-02-20T00:00:00-06:00';
  it('has a text in each language; its end is the last day in the time zone of the site', async () => {
    const saved = open({ announcement: { text: 'New owners', until: UNTIL } }, { locales: ['en', 'vi'] });
    expect([field('Text (English)').value, field(/^Text \(Vietnamese\)/).value, field(/^Last day/).value]).toEqual(['New owners', 'New owners', '2099-02-19']);
    expect(screen.getByText('Gone from Feb 20, 2099, 12:00 AM on.')).toBeTruthy();
    put(/^Text \(Vietnamese\)/, 'Chủ mới');
    save();
    await waitFor(() => expect(saved).toEqual([{ announcement: { text: { en: 'New owners', vi: 'Chủ mới' } } }]));
    put(/^Last day/, '2099-07-04');
    put('Link', 'example.com/new');
    fireEvent.blur(field('Link'));
    save();
    await waitFor(() => expect(saved[1]).toEqual({ announcement: { href: 'https://example.com/new', until: '2099-07-05T00:00:00-05:00' } }));
    put('Text (English)', '');
    put(/^Text \(Vietnamese\)/, ' ');
    save();
    await waitFor(() => expect(saved[2]).toEqual({ announcement: null }));
    expect([field('Link').value, field(/^Last day/).value]).toEqual(['', '']);
  });

  it('is new with a text only, and says when it has ended', async () => {
    const saved = open();
    put(/^Last day/, '2020-01-31');
    expect(screen.getByText('Ended on Feb 1, 2020, 12:00 AM. Visitors no longer see it.')).toBeTruthy();
    save();
    expect(wrong(/^Text/)).toContain('Write the text of the line');
    put(/^Text/, 'Closed today');
    put(/^Last day/, '');
    save();
    await waitFor(() => expect(saved).toEqual([{ announcement: { text: 'Closed today', href: null, until: null } }]));
  });

  it('says a holiday in the languages of the site, with its end; the week stays as it is', async () => {
    const saved = open({ announcement: { text: 'New owners' } }, { locales: ['en', 'vi', 'nl'] });
    press('Close or change a day');
    put(/^First day/, '2099-12-24');
    fireEvent.change(within(screen.getByRole('dialog')).getByLabelText(/^Last day/), { target: { value: '2099-12-26' } });
    expect(await screen.findByText('We are closed from Thursday, December 24 to Saturday, December 26.')).toBeTruthy();
    expect(screen.getByText(/Please write it yourself for: Dutch\./)).toBeTruthy();
    // The line that stands there now is named before it goes.
    expect(screen.getByText(/^Your line “New owners” will be replaced/).closest('.note')).toBeTruthy();
    press('Use this line');
    put(/^Text \(Dutch\)/, 'Wij zijn gesloten.');
    save();
    await waitFor(() => expect(saved).toEqual([{ announcement: { text: { en: 'We are closed from Thursday, December 24 to Saturday, December 26.', vi: 'Chúng tôi nghỉ từ Thứ Năm, 24 tháng 12 đến hết Thứ Bảy, 26 tháng 12.', nl: 'Wij zijn gesloten.' }, until: '2099-12-27T00:00:00-06:00' } }]));
  });

  it('replaces a line that has ended without a word about it', async () => {
    open({ announcement: { text: 'Closed at Easter', until: '2020-04-14T00:00:00-05:00' } });
    press('Close or change a day');
    expect(await screen.findByText(/^We are closed on /)).toBeTruthy();
    expect(screen.queryByText(/will be replaced/)).toBe(null);
  });

  it('stands also beside what the hours of the week say for today, for as long as visitors read it', async () => {
    const always = { ...BUSINESS, hours: [{ days: [...DAYS, 'Sa', 'Su'], opens: '00:00', closes: '23:59' }] };
    const under = () => screen.getByRole('heading', { level: 1 }).parentElement!.querySelector('p')!.textContent;
    open({ business: always });
    expect(under()).toMatch(/^Open today until 11:59.PM$/);
    press('Close or change a day');
    await screen.findByText(/^We are closed on /);
    press('Use this line');
    save();
    await waitFor(() => expect(under()).toMatch(/^Open until 11:59.PM by your weekly hours\s*At the top of your website: “We are closed on .+\.”\s*$/));
    cleanup();
    open({ business: { ...BUSINESS, hours: [] }, announcement: { text: 'Free delivery' } });
    expect(under()).toMatch(/^At the top of your website: “Free delivery”\s*$/);
    cleanup();
    open({ business: always, announcement: { text: 'We are closed on Monday.', until: '2020-01-31T00:00:00Z' } });
    expect(under()).toMatch(/^Open today until 11:59.PM$/);
  });

  it('says at the field that the last day is before the first, and takes no such line', async () => {
    open();
    press('Close or change a day');
    const last = (value: string) => fireEvent.change(within(screen.getByRole('dialog')).getByLabelText(/^Last day/), { target: { value } });
    const use = () => (screen.getByRole('button', { name: 'Use this line' }) as HTMLButtonElement).disabled;
    put(/^First day/, '2099-12-24');
    last('2099-12-26');
    await screen.findByText(/^We are closed from /);
    expect(use()).toBe(false);
    last('2099-12-23');
    expect([within(screen.getByRole('dialog')).getByLabelText(/^Last day/).closest('.field')!.querySelector('.err')?.textContent, use(), screen.queryByText(/^We are closed /)]).toEqual(['This day is before the first day.', true, null]);
    put(/^First day/, '2099-12-23');
    await screen.findByText(/^We are closed on /);
    expect(use()).toBe(false);
  });

  it('says other hours of one day', async () => {
    open();
    press('Close or change a day');
    put(/^First day/, '2099-12-24');
    press('Other hours');
    put('To', '14:00');
    expect(await screen.findByText('Other hours on Thursday, December 24: 9:30 AM to 2:00 PM.')).toBeTruthy();
    press('Use this line');
    expect([field(/^Text/).value, field(/^Last day/).value]).toEqual(['Other hours on Thursday, December 24: 9:30 AM to 2:00 PM.', '2099-12-24']);
  });

  it('starts with the hours of that day of the week, until somebody writes others, and says that the booking form knows nothing of it', async () => {
    open({}, { forms: [{ kind: 'contact' }, { kind: 'booking' }] });
    press('Close or change a day');
    press('Other hours');
    const times = () => [shown('From'), shown('To')];
    put(/^First day/, '2099-12-26'); // a Saturday
    expect(times()).toEqual(['9:00 AM', '7:00 PM']);
    put(/^First day/, '2099-12-27');
    expect(times()).toEqual(['11:00 AM', '6:00 PM']);
    put('To', '15:00');
    put(/^First day/, '2099-12-28');
    expect(times()).toEqual(['11:00 AM', '3:00 PM']);
    expect(await screen.findByText(/^The appointment form does not know about this day/)).toBeTruthy();
    cleanup();
    open({}, { forms: [{ kind: 'contact' }] });
    press('Close or change a day');
    await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
    expect(screen.queryByText(/^The appointment form/)).toBe(null);
  });

  it.each(['America/Chicago', 'Asia/Ho_Chi_Minh', 'UTC', 'America/Havana', 'Africa/Cairo', 'Asia/Kathmandu', 'Pacific/Kiritimati'])('a day begins once in %s, also when the clocks change', (tz) => {
    for (let d = Date.UTC(2027, 0, 1); d < Date.UTC(2028, 0, 1); d += 864e5) {
      const day = new Date(d).toISOString().slice(0, 10);
      const until = untilAfter(day, tz);
      expect([day, lastDayOf(until, tz)]).toEqual([day, day]);
      expect(Date.parse(dayStart(day, tz))).toBeLessThan(Date.parse(until));
    }
  });
});

it('the preview has the language of the content, which can be chosen on this screen too; nobody is asked, and what is typed stays', async () => {
  const { now, show, sent } = stage(<Shell><Business /></Shell>, { route: 'business', settings: { locales: ['en', 'ja'], business: BUSINESS }, locale: 'ja' });
  const chosen = () => within(screen.getByRole('group', { name: 'Language of the content' })).getAllByRole('button', { pressed: true }).map((x) => x.textContent);
  const shows = () => sent('preview.render').at(-1).path;
  expect([chosen(), shows()]).toEqual([['Japanese'], '/ja']);
  put(/^Phone(?! as)/, '+1 555 555 0199');
  press('English');
  await waitFor(() => expect(now.locale).toBe('en'));
  show();
  expect([chosen(), shows(), field(/^Phone(?! as)/).value, hasUnsaved(), screen.queryByRole('dialog')]).toEqual([['English'], '/', '+1 555 555 0199', true, null]);
});

describe('a key with the scope "content"', () => {
  it('has the screen Business, and reads the settings without changing them', async () => {
    const names = (scope: Scope) => navGroups(makeSession({ id: 't', name: 'n', scopes: [scope], site: 'salon' }, [{ name: 'site.update', title: '', scope: 'content', write: true }], () => {}).can, []).flatMap((g) => g.items).map((n) => n.id);
    expect([names('content'), names('read')]).toEqual([['business'], []]);
    for (const [scope, closed] of [['content', true], ['design', false]] as const) {
      open({}, { ui: <Settings />, scope });
      expect(screen.getByLabelText('Name of the website').closest('fieldset')!.disabled).toBe(closed);
      cleanup();
    }
  });
});
