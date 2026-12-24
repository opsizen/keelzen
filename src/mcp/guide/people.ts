import { call, type Topic } from './topic.js';

const invite = call('people_invite', { name: 'Ann Miller', email: 'ann@example.com', role: 'publish', site: '{slug}' });

export const people: Topic = {
  id: 'people',
  title: 'People who sign in to the admin',
  before: 'give a person access to the admin, change it or take it back',
  text: ({ slug }) => `People sign in to the admin with email and password; access tokens (\`kz_…\`) are for agents and other programs. Never send a token to a
person who only wants to use the admin. All of this takes an admin token. Without one, ask the owner to do it on the admin screen People.

**Invite**, only when the owner named the person and the email address:

\`${invite.replace('{slug}', slug)}\`

The answer has a \`link\` that works once, for 7 days. Whoever opens it first chooses the password and gets the access, so treat it like a
password: show it only to the person who asked you, never write it into a page, a file or a public chat. \`mail\` says whether it went out by
email too; that needs \`cloudflare\` or \`resend\` (topic \`mail\`). When \`mail.sent\` is false, the owner passes the link on.

| Role | May |
|---|---|
| \`content\` | change texts, pictures, prices and forms; somebody else publishes |
| \`design\` | also change the design and the settings |
| \`publish\` | also publish: right for the owner of one website |
| \`admin\` | everything on every website, also people, tokens and domains; without \`site\` |

Leave \`site\` out only for somebody who works on every website of this installation. Take the smallest role that does the job, and ask the
owner before you give \`admin\`.

**Later.** \`people_list\` shows everybody with their \`id\`.
- Forgotten password: \`people_invite\` with only that \`id\` makes a new link. There is no other way to a new password, and nobody can read
  the old one.
- Another role, name or website: \`people_update\`. It counts at once, also for apps like ChatGPT that the person connected.
- Lost device: \`people_signOut\` ends every session and connected app; send a new link when the password may be known to others.
- Somebody leaves: \`people_remove\` (the owner's clear go-ahead). Look at \`auth_tokens_list\` as well: tokens they had go on working until
  they are revoked.
- The last admin cannot be removed or made smaller. Another email address is another person: invite that one, then remove the old one.

The journal (\`journal_list\`) names the person behind each change.
`,
};
