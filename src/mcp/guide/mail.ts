import type { Topic } from './topic.js';

export const mail: Topic = {
  id: 'mail',
  title: 'Email about new leads',
  before: 'set up, change or repair who hears of new leads, and how',
  text: () => `Leads are always stored; this is about hearing of them. It takes an admin token. Without one, ask the owner to do it on the admin screen
Forms.

1. \`notifications_get\` shows \`state\`, the \`last\` result and \`unheard\`, the forms whose leads nobody hears of, also \`secretSet\` and delivery
   counts. Secrets are never returned or published.
2. \`notifications_set\` with a \`provider\`:

| Provider | Needs |
|---|---|
| \`cloudflare\` | no secret; when \`cloudflare.ready\`, else \`todo\` says what the owner does. To write to buyers also \`anyRecipient: true\`, topic \`sell\` |
| \`resend\` | \`from\` on a domain verified there, \`secret\` = API key; the call is in §3 of the main guide |
| \`webhook\` | \`secret\` = https URL receiving the message as JSON |
| \`log\` | no secret and no recipients: server log only, for tests |

3. \`notifications_test\`, and read what it answers.

**Who gets them.** Without \`to\` the leads go to \`business.email\` as it was at that call: when the business email changes later, they stay
where they went (\`notifications_get\`: \`fallback\` gets them, \`businessEmail\` is the new one). Ask the owner, and with an admin token send
\`to: null\` and \`businessEmail\`, the address they agreed to. While notifications are on, \`to\` counts only from an admin token:
otherwise the leads stay where they went, and the answer has the call for the owner.

**A form with recipients of its own** (\`notify.to\`) uses them only after an admin token has approved them by name, also when mail is turned on
later: until then its leads go to the default recipients, and \`notifications_get\` shows the addresses as \`unapproved\`. Name form and address
to the owner, and ask. The owner allows it on the admin screen **Forms**, where email is set up, or an admin token calls
\`notifications_set\` with \`approve: [{form, to}]\`, \`to\` with exactly the addresses that the form names.

**Per form**, in \`forms_create\` or \`forms_update\`: \`notify: {to, subject, replyToField, autoReply:{field, subject, body}}\` (placeholders \`{site}\`,
\`{form}\`, \`{<field>}\`).

**After a failure.** \`problem.text\` of \`notifications_get\` tells an owner without an admin key what is wrong and who can repair it;
\`last\` and \`obstacle\` have the details. Each lead shows \`notify.status\` (sent, pending, failed, off). When the settings are right again,
\`leads_renotify {"since":"2027-01-01"}\` (admin) re-sends every failed delivery (\`id\` instead for one; \`force:true\` re-sends one already sent).
`,
};
