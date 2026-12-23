// The Settings screen: the closing line and the profile links of the footer.
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { makeSession, SessionCtx, SiteCtx, type SiteState } from '../src/lib/session';
import Settings from '../src/screens/Settings';
import { ConfirmProvider, ToastProvider } from '../src/ui/kit';

afterEach(cleanup);

/** The screen of a site with these settings, opened in a language; `saved`: the patches it sent. */
function open(more: Record<string, unknown>, locales = ['en'], locale = 'en') {
  const saved: any[] = [];
  const settings = { name: 'Salon', locales, defaultLocale: 'en', currency: 'USD', timezone: 'UTC', ...more };
  const site: SiteState = { slug: 'salon', info: { slug: 'salon', settings, domains: [], published: 1 }, error: undefined, reload: () => {}, locale, setLocale: () => {}, call: async (_name: string, input: any): Promise<any> => { saved.push(input.patch); return {}; } };
  const session = makeSession({ id: 't', name: 'n', scopes: ['design'], site: 'salon' }, [{ name: 'site.update', title: '', scope: 'design', write: true }], () => {});
  render(<ToastProvider><ConfirmProvider><SessionCtx.Provider value={session}><SiteCtx.Provider value={site}><Settings /></SiteCtx.Provider></SessionCtx.Provider></ConfirmProvider></ToastProvider>);
  return saved;
}
const standard = () => screen.getByRole('checkbox', { name: /Standard line/ }) as HTMLInputElement;
const line = () => screen.queryByRole('textbox', { name: 'Closing line of the footer' }) as HTMLInputElement | null;
const write = (el: HTMLElement, value: string) => fireEvent.change(el, { target: { value } });
const save = () => fireEvent.click(screen.getByRole('button', { name: 'Save' }));

describe('the closing line of the footer', () => {
  it('is the standard one until the person writes another', async () => {
    const saved = open({});
    expect([standard().checked, line()]).toEqual([true, null]);
    save();
    await waitFor(() => expect(saved).toHaveLength(1));
    expect(saved[0].footer).toEqual({ note: null });

    fireEvent.click(standard());
    expect(line()!.value).toBe('© {year} Salon');
    write(line()!, 'Texts under CC BY 4.0');
    save();
    await waitFor(() => expect(saved).toHaveLength(2));
    expect(saved[1].footer).toEqual({ note: 'Texts under CC BY 4.0' });
  });

  it('can be empty, which is not the standard line, and can go back to that one', async () => {
    const saved = open({ footer: { note: '' } });
    expect([standard().checked, line()!.value]).toEqual([false, '']);
    save();
    await waitFor(() => expect(saved).toHaveLength(1));
    expect(saved[0].footer).toEqual({ note: '' });
    fireEvent.click(standard());
    save();
    await waitFor(() => expect(saved).toHaveLength(2));
    expect(saved[1].footer).toEqual({ note: null });
  });

  it('is changed only for the language that is open', async () => {
    const saved = open({ footer: { note: '© {year} Salon' } }, ['en', 'vi'], 'vi');
    write(line()!, 'CC BY 4.0');
    save();
    await waitFor(() => expect(saved).toHaveLength(1));
    expect(saved[0].footer).toEqual({ note: { en: '© {year} Salon', vi: 'CC BY 4.0' } });
  });
});

describe('the profiles on social networks', () => {
  const field = () => screen.getByLabelText(/^Profiles on social networks/) as HTMLTextAreaElement;

  it('are one address per line, also as people type it', async () => {
    const saved = open({ business: { sameAs: ['https://github.com/example'] } });
    expect(field().value).toBe('https://github.com/example');
    write(field(), 'https://github.com/example\n\n linkedin.com/company/example \n');
    save();
    await waitFor(() => expect(saved).toHaveLength(1));
    expect(saved[0].business).toEqual({ sameAs: ['https://github.com/example', 'https://linkedin.com/company/example'] });
    write(field(), '');
    save();
    await waitFor(() => expect(saved).toHaveLength(2));
    expect(saved[1].business).toEqual({ sameAs: null });
  });

  it('a line that is no web address is named, and nothing is saved', async () => {
    const saved = open({});
    for (const wrong of ['our page', 'me@example.com', 'javascript:alert(1)']) {
      write(field(), `https://github.com/example\n${wrong}`);
      save();
      await waitFor(() => expect(field().closest('.field')!.textContent).toContain(`“${wrong}” is not a web address`));
    }
    expect(saved).toEqual([]);
  });
});
