// People who sign in to the admin with email and password (core/people.ts). All of it needs the scope admin.
import { z } from 'zod';
import { define, o, type Ctx } from './registry.js';
import { fail } from '../core/errors.js';
import { sendInvite } from '../core/invite-mail.js';
import { isLoopback } from '../core/oauth-clients.js';
import { mappedDomains, trustedOrigin } from '../core/origin.js';
import { ROLES } from '../core/people.js';
import type { Site } from '../core/site.js';

const role = z.enum(ROLES).describe('content: texts, pictures, prices, forms; design: also the design and settings; publish: also publish; admin: everything on every site, also people and tokens');

/** The site whose name and mail service an invitation uses: that of the person, else the one the admin works on, else the first. */
function siteOf(ctx: Ctx, own: string | null): Site | undefined {
  const { instance } = ctx.platform;
  const slug = [own, ctx.siteSlug, instance.sites()[0]?.slug].find((s) => s && instance.hasSite(s));
  return slug ? ctx.platform.site(slug) : undefined;
}

/**
 * The address that whoever invites works at now, so it is known to lead here; on the command line a domain that an admin mapped. Passwords need
 * https; only one's own computer goes without.
 */
function adminOrigin(ctx: Ctx, site: Site | undefined): string | undefined {
  const known = ctx.origin ?? (site && trustedOrigin(mappedDomains(ctx.platform, site.slug), site.settings()));
  if (!known) return undefined;
  const u = new URL(known);
  return isLoopback(u.hostname) || u.hostname.endsWith('.localhost') ? u.origin : `https://${u.host}`;
}

define({
  name: 'people.invite', title: 'Invite a person to the admin', scope: 'admin', write: true, instance: true, openWorld: true,
  description: 'Makes a link with which a person chooses a password and then signs in to the admin with email and password. It works once and for 7 days, is shown ONCE, and is as good as a password: give it only to that person. It also goes out by email when the site sends email (Cloudflare or Resend); `mail` says so. For somebody who is there already (forgotten password) send only `id`: the link before stops working, the old password only when the new one is chosen.',
  input: o({
    id: z.string().optional().describe('a person who is there already; leave the rest out'),
    name: z.string().min(1).max(80).optional(),
    email: z.string().min(3).max(254).optional(),
    role: role.optional(),
    site: z.string().optional().describe('the only site the person may work on; without it every site'),
    send: z.boolean().default(true).describe('false: only show the link'),
  }),
  example: { name: 'Ann Miller', email: 'ann@example.com', role: 'publish' },
  async run(ctx, input) {
    const { people } = ctx.platform;
    let id = input.id;
    if (id) {
      if (input.name ?? input.email ?? input.role ?? input.site) fail('invalid_input', 'Send either "id" or the data of a new person.', 'For another name, role or site call people.update. For another email remove the person and invite them again.', 'id');
    } else {
      const { name, email, role: as } = input;
      if (!name || !email || !as) return fail('invalid_input', 'A new person needs name, email and role.', 'Send {"name":"Ann Miller","email":"ann@example.com","role":"publish"}.', !name ? 'name' : !email ? 'email' : 'role');
      id = people.add({ name, email, role: as, site: input.site ?? null }).id;
    }
    const { secret, expiresAt } = people.invite(id);
    const person = people.get(id), site = siteOf(ctx, person.site);
    // Behind the #, so that no server log, no proxy and no other website ever sees it.
    const origin = adminOrigin(ctx, site), { localOrigin } = ctx.platform;
    const link = `${origin ?? localOrigin}/admin/#/invite/${secret}`;
    const mail = input.send ? await sendInvite(ctx.platform, site, person, { link, expiresAt, again: person.hasPassword }) : undefined;
    return { person, link, expiresAt, ...(mail ? { mail } : {}), note: `The link works once. Give it only to this person; it cannot be shown again.${origin ? '' : ` No domain is mapped to the site (site.domains.add), so the link begins with ${localOrigin}: put the address of your admin in its place.`}` };
  },
});

define({
  name: 'people.list', title: 'List people', scope: 'admin', instance: true,
  description: 'Who signs in with email and password: role, site (null = every site), the end of an invitation that waits, on how many devices they are signed in, and when they were last here.',
  input: o({ site: z.string().optional() }),
  run: (ctx, input) => ({ people: ctx.platform.people.list(input.site) }),
});

define({
  name: 'people.update', title: 'Change the name, role or site of a person', scope: 'admin', write: true, instance: true,
  description: 'Counts at once, also for the apps they connected. Another email is another person: remove this one and invite again.',
  input: o({ id: z.string(), name: z.string().min(1).max(80).optional(), role: role.optional(), site: z.string().nullable().optional().describe('null: every site') }),
  run: (ctx, { id, ...patch }) => ({ person: ctx.platform.people.update(id, patch) }),
});

define({
  name: 'people.signOut', title: 'Sign a person out everywhere', scope: 'admin', write: true, instance: true,
  description: 'Ends every device, every app they connected and the invitation that waits; the password stays. Send {"everybody":true} after a backup was put back: it brings back the sessions, links and people of its day, so look at people.list and auth.tokens.list too.',
  input: o({ id: z.string().optional(), everybody: z.literal(true).optional() }),
  run(ctx, input) {
    const { people } = ctx.platform;
    if (!input.id === !input.everybody) fail('invalid_input', 'Send either "id" or "everybody": true.', 'List people with people.list.', 'id');
    const who = input.id ? [people.get(input.id)] : people.list();
    for (const x of who) people.endAll(x.id);
    return { signedOut: who.map((x) => x.id) };
  },
});

define({
  name: 'people.remove', title: 'Remove a person', scope: 'admin', write: true, instance: true,
  description: 'They are signed out at once, and so are the apps they connected. What they changed stays, with their name in the journal. Tokens that an admin made stay too: look at auth.tokens.list.',
  input: o({ id: z.string() }),
  run(ctx, input) {
    const { name, email } = ctx.platform.people.remove(input.id);
    return { removed: input.id, name, email };
  },
});
