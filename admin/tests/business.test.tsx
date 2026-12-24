// The Business screen: what an owner changes there is sent, and only that; mistakes stand at their field.
import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ApiError, type Scope } from '../src/lib/api';
import { dayStart, lastDayOf, quarters, untilAfter } from '../src/lib/business';
import { navItems } from '../src/lib/nav';
import { makeSession, SessionCtx, SiteCtx, type SiteState } from '../src/lib/session';
import Business from '../src/screens/Business';
import Seo from '../src/screens/Seo';
import Settings from '../src/screens/Settings';
import { ConfirmProvider, ToastProvider } from '../src/ui/kit';

afterEach(cleanup);

const DAYS = ['Mo', 'Tu', 'We', 'Th', 'Fr'];
const HOURS = [{ days: DAYS, opens: '09:30', closes: '19:30' }, { days: ['Sa'], opens: '09:00', closes: '19:00' }, { days: ['Su'], opens: '11:00', closes: '18:00' }];
const BUSINESS = { type: 'NailSalon', phone: '+15555550123', phoneDisplay: '(555) 555-0123', email: 'owner@example.com', address: { street: '1 Main Street', locality: 'Springfield' }, directionsUrl: 'https://maps.example.com/1', hours: HOURS };
const plain = (x: unknown) => JSON.parse(JSON.stringify(x));

/** The screen for a key with this scope; what is saved comes back from the server. `answer`: what site.update says. */
function open(more: Record<string, unknown> = {}, { scope = 'content' as Scope, locales = ['en'], locale = 'en', answer = (): unknown => ({}), ui = <Business /> } = {}) {
  const saved: any[] = [];
  let settings: any = { name: 'Salon', locales, defaultLocale: 'en', timezone: 'America/Chicago', business: BUSINESS, ...more };
  const session = makeSession({ id: 't', name: 'n', scopes: [scope], site: 'salon' }, [{ name: 'site.update', title: '', scope: 'content', write: true }, { name: 'publish', title: '', scope: 'publish', write: true }], () => {});
  const merge = (a: any, p: any): any => (p && typeof p === 'object' && !Array.isArray(p) ? Object.fromEntries(Object.entries({ ...(typeof a === 'object' ? a : {}), ...Object.fromEntries(Object.entries(p).map(([k, v]) => [k, merge(a?.[k], v)])) }).filter(([, v]) => v !== null)) : p);
  const call = async (name: string, input: any): Promise<any> => {
    if (name !== 'site.update') return { pages: [{ path: '/contact', title: 'Contact' }] };
    const r = answer();
    saved.push(plain(input.patch));
    settings = merge(settings, input.patch);
    return r;
  };
  const tree = () => {
    const site: SiteState = { slug: 'salon', info: { slug: 'salon', settings, domains: [], published: 1 }, error: undefined, reload: () => { if (view) act(() => view!.rerender(tree())); }, locale, setLocale: () => {}, call };
    return <ToastProvider><ConfirmProvider><SessionCtx.Provider value={session}><SiteCtx.Provider value={site}>{ui}</SiteCtx.Provider></SessionCtx.Provider></ConfirmProvider></ToastProvider>;
  };
  let view: ReturnType<typeof render> | undefined; // the screen reads the settings again when it opens
  view = render(tree());
  return saved;
}
const shown = (name: string) => (screen.getByLabelText(name) as HTMLSelectElement).selectedOptions[0]!.textContent;
const field = (name: string | RegExp) => screen.getByLabelText(name) as HTMLInputElement;
const put = (name: string | RegExp, value: string) => fireEvent.change(field(name), { target: { value } });
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const save = () => press('Save');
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
    expect(screen.queryByRole('link', { name: 'Check and publish' })).toBe(null);
    expect(field('Sunday: closes').value).toBe('17:00');
    save(); // nothing changed since
    await act(async () => {});
    expect(saved).toHaveLength(1);
  });

  it('closed, not listed, two periods, and the same as the day above', async () => {
    const saved = open();
    put('Monday: open or closed', 'closed');
    press('Same as above (Tuesday)');
    press('Add a period on Wednesday, for example after a break');
    expect(document.activeElement).toBe(field('Wednesday, period 2: opens'));
    put('Wednesday, period 1: closes', '12:00');
    put('Wednesday, period 2: opens', '13:00');
    put('Wednesday, period 2: closes', '18:00');
    press('Same as above (Thursday)');
    press('Remove period 2 of Thursday');
    expect(document.activeElement).toBe(screen.getByRole('button', { name: /^Add a period on Thursday/ }));
    put('Friday: closes', '02:00');
    expect(within(screen.getByRole('group', { name: 'Friday' })).getByText('until 2:00 AM on Saturday')).toBeTruthy();
    put('Saturday: open or closed', 'unknown');
    save();
    await waitFor(() => expect(saved).toHaveLength(1));
    expect(saved[0]).toEqual({ business: { hoursUnlisted: 'unknown', hours: [
      { days: ['Mo', 'Tu'], closed: true }, { days: ['We'], opens: '09:30', closes: '12:00' }, { days: ['We'], opens: '13:00', closes: '18:00' },
      { days: ['Th'], opens: '09:30', closes: '12:00' }, { days: ['Fr'], opens: '09:30', closes: '02:00' }, { days: ['Su'], opens: '11:00', closes: '18:00' },
    ] } });
  });

  it('a site without hours says nothing about a day until somebody does; one open day closes no other', async () => {
    const saved = open({ business: { type: 'LocalBusiness' } });
    expect(field('Tuesday: open or closed').value).toBe('unknown');
    put('Tuesday: open or closed', 'open');
    save();
    await waitFor(() => expect(saved).toEqual([{ business: { hoursUnlisted: 'unknown', hours: [{ days: ['Tu'], opens: '09:00', closes: '17:00' }] } }]));
    put('Tuesday: open or closed', 'unknown');
    save();
    await waitFor(() => expect(saved[1]).toEqual({ business: { hours: null } }));
  });

  it('shows the times as the site does in its language, and keeps one that is no quarter of an hour', () => {
    open({ business: { hours: [{ days: ['Mo'], opens: '09:10', closes: '23:59' }] } }, { locales: ['en', 'vi'], locale: 'vi' });
    expect(['Monday: opens', 'Monday: closes'].map(shown)).toEqual(['9:10', '23:59']);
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
    press(/^Add a period on Sunday/);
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
    await waitFor(() => expect(saved).toEqual([{ business: { address: { street: '5 New Road', locality: 'Springfield', region: null, postalCode: null, country: null }, geo: null, mapEmbed: 'https://maps.example.com/embed?a=1&b=2' } }]));
  });

  it('says when requests still go to the email address from before, and offers the publish to who may', async () => {
    open({}, { scope: 'publish', answer: () => ({ warnings: ['…'] }) });
    put(/^Email/, 'new@example.com');
    save();
    await screen.findByText(/still go to the email address from before/);
    expect(screen.getByRole('link', { name: 'Check and publish' }).getAttribute('href')).toBe('#/s/salon/publish');
    put(/^Email/, 'newer@example.com');
    expect(screen.queryByRole('link', { name: 'Check and publish' })).toBe(null);
  });

  it('what the server refuses stands at its field', async () => {
    open({}, { answer: () => { throw new ApiError({ code: 'invalid_input', message: 'x', data: [{ field: 'business.directionsUrl', message: 'Not like this.' }] }); } });
    put(/^Map link/, 'https://maps.example.com/3');
    save();
    await waitFor(() => expect(wrong(/^Map link/)).toBe('Not like this.'));
  });
});

describe('the line at the top of every page', () => {
  const UNTIL = '2099-02-20T00:00:00-06:00';
  it('has a text in each language; its end is the last day in the time zone of the site', async () => {
    const saved = open({ announcement: { text: 'New owners', until: UNTIL } }, { locales: ['en', 'vi'] });
    expect([field('Text (EN)').value, field(/^Text \(VI\)/).value, field(/^Last day/).value]).toEqual(['New owners', 'New owners', '2099-02-19']);
    expect(screen.getByText('Gone from February 20, 2099 at 12:00 AM on.')).toBeTruthy();
    put(/^Text \(VI\)/, 'Chủ mới');
    save();
    await waitFor(() => expect(saved).toEqual([{ announcement: { text: { en: 'New owners', vi: 'Chủ mới' }, href: null, until: UNTIL } }]));
    put(/^Last day/, '2099-07-04');
    put(/^Link/, 'example.com/new');
    save();
    await waitFor(() => expect(saved[1]).toEqual({ announcement: { href: 'https://example.com/new', until: '2099-07-05T00:00:00-05:00' } }));
    put('Text (EN)', '');
    put(/^Text \(VI\)/, ' ');
    save();
    await waitFor(() => expect(saved[2]).toEqual({ announcement: null }));
    expect([field(/^Link/).value, field(/^Last day/).value]).toEqual(['', '']);
  });

  it('is new with a text only, and says when it has ended', async () => {
    const saved = open();
    put(/^Last day/, '2020-01-31');
    expect(screen.getByText('Ended on February 1, 2020 at 12:00 AM. Visitors no longer see it.')).toBeTruthy();
    save();
    expect(wrong(/^Text/)).toContain('Write the text of the line');
    put(/^Text/, 'Closed today');
    put(/^Last day/, '');
    save();
    await waitFor(() => expect(saved).toEqual([{ announcement: { text: 'Closed today', href: null, until: null } }]));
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

describe('a key with the scope "content"', () => {
  it('has the screen Business, and reads the settings and SEO without changing them', async () => {
    const names = (scope: Scope) => navItems(makeSession({ id: 't', name: 'n', scopes: [scope], site: 'salon' }, [{ name: 'site.update', title: '', scope: 'content', write: true }], () => {}).can, []).map((n) => n.id);
    expect([names('content'), names('read')]).toEqual([['business'], []]);
    for (const [ui, name] of [[<Settings />, 'Save'], [<Seo />, 'Save']] as const) {
      open({}, { ui });
      expect(screen.getByRole('button', { name }).closest('fieldset')!.disabled).toBe(true);
      cleanup();
      open({}, { ui, scope: 'design' });
      expect(screen.getByRole('button', { name }).closest('fieldset')!.disabled).toBe(false);
      cleanup();
    }
  });
});
