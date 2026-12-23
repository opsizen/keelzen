// Email through the binding EMAIL of the Worker (Cloudflare Email Service), the notification provider "cloudflare". It needs no key:
// https://developers.cloudflare.com/email-service/api/send-emails/workers-api/
import { sendError, type Mailer, type MailMessage } from '../../core/notify.js';
import type { HostMail } from '../../core/ports.js';
import type { EmailAddress, EmailBinding } from './types.js';

export const NO_EMAIL_BINDING = 'Deploy it again with the option --email: "npm run deploy:workers -- --name <your Worker name> --email". Later deploys keep it. The guide docs/workers.md says what to confirm in Cloudflare.';

const SENDER = 'Set up the domain of the sender: Cloudflare dashboard > Compute > Email Service > Email Sending > Onboard Domain. It must be in the same account as this Worker.';
const RECIPIENT = 'Confirm every recipient once: Cloudflare dashboard > Compute > Email Service > Email Routing > Destination Addresses. Add the address there; its owner then opens the email from Cloudflare and selects "Verify email address".';

/** What a person can do about an error code. */
const FIXES: Record<string, string> = {
  E_SENDER_NOT_VERIFIED: SENDER,
  E_SENDER_DOMAIN_NOT_AVAILABLE: SENDER,
  E_SENDER_DOMAIN_NOT_CONFIGURED: SENDER,
  E_EMAIL_SENDING_NOT_READY: 'Cloudflare is still setting up the domain of the sender. That takes minutes, at most a day; it is retried automatically.',
  E_RECIPIENT_NOT_ALLOWED: RECIPIENT,
  E_RECIPIENT_PLAN_RESTRICTED: RECIPIENT,
  E_RECIPIENT_SUPPRESSED: 'Cloudflare does not write to this address any more because earlier emails came back or were marked as spam. Take it off the suppression list in the dashboard under Compute > Email Service > Email Sending > Suppressions, or use another address.',
  E_ACCOUNT_SUSPENDED: 'Cloudflare paused email for this account. Ask the support of Cloudflare.',
};
/** Errors about the message itself: the same message fails again. Whatever else goes wrong can be put right in Cloudflare or passes. */
const HOPELESS = /^E_(VALIDATION_ERROR|FIELD_MISSING|TOO_MANY_|CONTENT_TOO_LARGE|HEADER)/;

const codeOf = (e: unknown): string => String((e as { code?: unknown } | null)?.code ?? '');
/** One recipient is refused, and Cloudflare then sends the message to none. */
const aboutRecipient = (e: unknown) => codeOf(e).startsWith('E_RECIPIENT_');
const reason = (e: unknown): string => {
  const text = String((e as Error | null)?.message ?? e), code = codeOf(e);
  return code && !text.includes(code) ? `${code}: ${text}` : text;
};

/** "Name <a@example.com>" in the form the binding takes; an address without a name stays a plain string. */
function addressOf(from: string): string | EmailAddress {
  const m = /^\s*"?([^"<]*?)"?\s*<([^<>]+)>\s*$/.exec(from);
  if (!m) return from.trim();
  return m[1] ? { email: m[2]!, name: m[1] } : m[2]!;
}

class BindingMailer implements Mailer {
  constructor(private readonly binding: EmailBinding) {}

  private async send1(m: MailMessage, to: string[]): Promise<unknown> {
    return this.binding.send({ from: addressOf(m.from), to, subject: m.subject, text: m.text, ...(m.html ? { html: m.html } : {}), ...(m.replyTo ? { replyTo: m.replyTo } : {}) });
  }

  async send(m: MailMessage): Promise<{ missed: string } | void> {
    try {
      await this.send1(m, m.to);
    } catch (e) {
      if (!aboutRecipient(e) || m.to.length < 2) throw this.failed(e);
      // One address that is not confirmed must not keep the others from hearing of the lead.
      const errors: { to: string; e: unknown }[] = [];
      for (const to of m.to) await this.send1(m, [to]).catch((err: unknown) => { errors.push({ to, e: err }); });
      if (errors.length === m.to.length) throw this.failed(errors[0]!.e);
      if (errors.length) return { missed: `Not sent to ${errors.map((x) => `${x.to} (${reason(x.e)})`).join(', ')}. ${FIXES[codeOf(errors[0]!.e)] ?? ''}`.trim() };
    }
  }

  private failed(e: unknown) {
    return sendError('Cloudflare', null, reason(e), !(e instanceof TypeError || HOPELESS.test(codeOf(e))), FIXES[codeOf(e)]);
  }
}

/** The email of this Worker. Without the binding nothing is lost: what waits is tried again, until a deploy brings it. */
export const hostMail = (binding: EmailBinding | undefined): HostMail => (binding ? { mailer: new BindingMailer(binding) } : {
  todo: NO_EMAIL_BINDING,
  mailer: { send: async () => { throw sendError('Cloudflare', null, 'this Worker has no email binding EMAIL', true, NO_EMAIL_BINDING); } },
});
