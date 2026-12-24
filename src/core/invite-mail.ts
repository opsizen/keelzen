// The email with an invitation, in the language of the site (nobody knows yet which one the person reads), and whether this installation can send it to the person at all.
import { KzError } from './errors.js';
import { MAIL_FONTS, redact, type MailMessage } from './notify.js';
import type { Person } from './people.js';
import type { Platform } from './platform.js';
import type { Site } from './site.js';
import { escAttr, escHtml } from './util.js';
import { t } from '../i18n/access.js';
import { formatDate, systemFonts, textLocale } from '../i18n/index.js';

/** Why an invitation was not sent: mail is off, goes to a log or a program instead of a person, or the mail service refused it. */
export type NotSent = 'off' | 'not_to_people' | 'failed';
export type InviteMail = { sent: true; to: string } | { sent: false; why: NotSent; error?: string; fix?: string };

/** `again`: for somebody who had a password already. */
interface Invite { link: string; expiresAt: string; again: boolean }

export function inviteMessage(locale: string, q: Invite & { name: string; site: string }): Pick<MailMessage, 'subject' | 'text'> & { html: string } {
  const L = textLocale(locale);
  const w = (key: string, vars: Record<string, string> = {}) => t(L, `invite.${key}`, vars);
  const what = q.again ? 'again' : 'first';
  const [hello, text, once, notYou] = [w('hello', { name: q.name }), w(`${what}.text`, { site: q.site }), w('once', { date: formatDate(q.expiresAt, L) }), w('not_you')] as const;
  const p = (s: string) => `<p style="margin:0 0 14px">${escHtml(s)}</p>`;
  return {
    subject: w(`${what}.subject`, { site: q.site }).replace(/[\r\n]+/g, ' ').slice(0, 200),
    text: [hello, text, q.link, once, notYou].join('\n\n'),
    html: `<!doctype html><html lang="${escAttr(L)}"><body style="margin:0;padding:24px;background:#f6f3ec;font:16px/1.5 ${systemFonts(L, MAIL_FONTS)};color:#0b1e2d">`
      + `<div style="max-width:560px;margin:0 auto;background:#fff;border-radius:14px;padding:24px">${p(hello)}${p(text)}`
      + `<p style="margin:0 0 14px"><a href="${escAttr(q.link)}" style="display:inline-block;padding:10px 20px;border-radius:6px;background:#0b1e2d;color:#fff;font-weight:600;text-decoration:none">${escHtml(w('button'))}</a></p>`
      + `${p(once)}<p style="margin:0;font-size:13px;color:#5d6b77">${escHtml(notYou)}</p></div></body></html>`,
  };
}

/** Send an invitation with the mail service of `site`. Never throws: whoever invites has the link and can pass it on. */
export async function sendInvite(platform: Platform, site: Site | undefined, person: Person, q: Invite): Promise<InviteMail> {
  const settings = site?.settings();
  const provider = settings?.notifications?.provider ?? 'none';
  if (!site || !settings || provider === 'none') return { sent: false, why: 'off' };
  // The link is as good as a password, and others than the person read a server log or the chat behind a webhook.
  if (provider === 'log' || provider === 'webhook') return { sent: false, why: 'not_to_people' };
  const { mailer, from, secret, reason } = platform.notifier.mailerFor(site);
  if (!mailer) return { sent: false, why: 'failed', error: reason };
  try {
    await mailer.send({ to: [person.email], from, ...inviteMessage(settings.defaultLocale, { ...q, name: person.name, site: settings.name }) });
    return { sent: true, to: person.email };
  } catch (e) {
    // What a mail service answers may repeat the message.
    const error = redact(String((e as Error)?.message ?? e), [secret, q.link, q.link.split('/').at(-1)]).slice(0, 300);
    return { sent: false, why: 'failed', error, ...(e instanceof KzError ? { fix: e.fix } : {}) };
  }
}
