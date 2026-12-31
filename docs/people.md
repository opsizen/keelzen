# People sign in with email and password

Everybody who works on a website in the admin gets an access of their own: they sign in with their email address and a password that only
they know, and the history names them. Access tokens (`kz_…`), which the admin calls keys, stay for AI agents and other programs, and for
the first set-up.

1. [Invite somebody](#invite-somebody)
2. [What each role may do](#what-each-role-may-do)
3. [A forgotten password, a lost device, somebody who leaves](#a-forgotten-password-a-lost-device-somebody-who-leaves)
4. [After a backup is put back](#after-a-backup-is-put-back)
5. [What keeps others out](#what-keeps-others-out)
6. [When "Too many tries" does not end](#when-too-many-tries-does-not-end)
7. [What you should know](#what-you-should-know)

## Invite somebody

The page of the first set-up offers to make the first person: fill in your name, email and password there. In an installation that runs
already, sign in with an admin key.

1. In the admin open **People** and select **Invite a person**.
2. Enter name and email, choose what they may do and on which website, and select **Make the link**.
3. Give them the link. When the website [sends email](../README.md#hear-of-every-request) through Cloudflare or Resend, it goes to them
   by email too; the window says so.

The link works once, for 7 days, and is shown only at that moment. Whoever opens it first gets the access, so treat it like a password.
The person opens it, chooses a password and is signed in. From then on they sign in at `https://example.com/admin/`.

A password needs 12 characters. Three or four words that do not belong together are easy to remember and hard to guess. Common passwords,
rows of keys and passwords made of the name, the email or the name of the website are refused.

Agents with an admin token do the same with `people.invite`, `people.list`, `people.update`, `people.signOut` and `people.remove`; on the
server there is `npm run keelzen -- cmd people.invite '{"name":"Ann Miller","email":"ann@example.com","role":"admin"}'`.

## What each role may do

| Role | May |
|---|---|
| **Content** | change texts, pictures, prices in lists, opening hours and forms, and read the messages of visitors and [the orders](sell.md#orders), without [their discount codes](sell.md#who-reads-a-code); somebody else publishes |
| **Design** | also change the design and the settings |
| **Publish** | also publish, and [sell](sell.md#in-the-admin): products and their prices, discount codes, versions, refunds and whether there are any, buyers. Right for the owner of a website |
| **Admin** | everything on every website, also people, keys, domains and the connection to PayPal |

A person works on one website or on all; an admin always on all. Whoever works on all starts on the website of the address where they sign
in, and the name at the top left opens the others; at an address that belongs to no website, the admin lists them.

A change of the role counts with the next click, also for [assistants](assistants.md) like ChatGPT that the person connected: these never may
more than the person.

## A forgotten password, a lost device, somebody who leaves

- **Forgotten password:** an admin selects **New link** on the screen **People**. The old password works until a new one is chosen; then
  every device and every connected app of the person is signed out. Nobody can look a password up.
- **Lost device:** the person opens the menu with their picture at the top of the admin, on a phone **More** at its foot, then **Your
  account**, and signs out there. An admin selects **Edit** → **Sign out everywhere**.
- **Somebody leaves:** **Edit** → **Remove**. They are out with the next click, and so are the apps they connected. Their changes and their
  name in the history stay. Keys they know or made go on working: end those under **Assistants & keys**.
- **The only admin lost the password:** sign in with the admin key of the set-up and make a new link. Without it, on Node and Docker, use
  the command above, or `npm run keelzen -- token create --name me --scopes admin`. On Workers there is no command line, so keep the admin key in
  a safe place. The last admin cannot be removed.

Somebody stays signed in for a day, or for 30 days with **Remember on this device**.

## After a backup is put back

A backup brings back the people, links and sessions of its day, also of somebody you removed since. After putting one back:

1. End all of them: `npm run keelzen -- cmd people.signOut '{"everybody":true}'`, or an agent with an admin token does it. Everybody signs in
   again with the password of that day.
2. Look at **People** and at the keys under **Assistants & keys**, and remove who should not be there.

## What keeps others out

- **Passwords** are stored as PBKDF2-SHA-256 with 600,000 iterations and a salt of their own; the kind stands beside each hash, so it can
  change later. Links and sessions are stored as hashes too.
- **Trying passwords:** 10 tries in 10 minutes from one address, 10 in 15 minutes and 50 a day for one account from everywhere, 200 in 10
  minutes in all. When strangers have used those up, each address that did not try yet still gets 3 a day for an account, so your first tries
  at home or on the phone work also while somebody attacks. Of IPv6 a network (/64) counts as one address, and the networks of one customer
  (/48) together have 30 tries in 10 minutes and 10 of the extra ones a day. A browser where you signed in before has tries of its own.
  The answer and its time are the same for a wrong password and an email that nobody has. Behind a proxy set `KEELZEN_TRUST_PROXY`, or all
  visitors count as one address, and then strangers do use up your tries.
- **https:** passwords and sessions go only over https, except on your own computer.
- **The session** is in a cookie that no script can read (`HttpOnly`, `Secure`, `SameSite`, only for this host). Each sign-in makes a new one.
- **Other websites and scripts on your pages:** the cookie alone opens nothing. Each request also needs a key that stands only in the page of the
  admin, and the server puts it there only when a browser opens the admin as a page of its own. A script on a public page cannot fetch, frame
  or open that page and read it, and cannot install a service worker. Browsers from before 2023 do not say how they open a page; there you
  sign in again after reloading it.
- **The link** has its secret behind the `#`, which browsers send to no server. So it is in no log and in no referrer.

## When "Too many tries" does not end

Two things can still keep you out on a new browser: somebody on your own internet connection who tries passwords, and an attack from hundreds
of new networks every ten minutes, which uses up the computing time for all extra tries (400 in 10 minutes). It opens nothing, and ends some
minutes after the attack does. Until then you get in

- with a browser where you signed in before, or from another connection, like the mobile network of your phone;
- with a new link: another admin selects **New link** on the screen **People**, or on Node and Docker you use the
  [command](#a-forgotten-password-a-lost-device-somebody-who-leaves). Links are not touched by these limits;
- with a key: **Use a key** on the sign-in page. Make one under **Assistants & keys** while you can get in, for an admin, and keep it in your
  password manager.

**On Cloudflare Workers without any of these** let Cloudflare stop the others before they reach Keelzen; it needs your own domain there, and
the free plan is enough. In the [dashboard](https://dash.cloudflare.com/) open your domain, then **Security rules**, select **Create rule** →
**Custom rules**, and block requests whose URI path is `/api/session` and whose IP source address is not yours. Wait 10 minutes, sign in, make
a token, and delete the rule. An address on `workers.dev` has no such rules: there you can only wait, or add a domain first.

## What you should know

- A script on a public page of your site is a neighbour of the admin, because both have the same address. It cannot use your session, but it
  could draw a form that looks like the sign-in page. So add only scripts you trust. Strictest is an address of its own for the admin: map a
  second domain like `admin.example.com` to the site and send `site.update {"patch":{"primaryDomain":"example.com","redirectToPrimary":true}}`.
  `https://admin.example.com/admin/` then opens the admin, and no public page has that address.
- A key that you sign in to the admin with is kept in the browser where such a script can read it. For people, use passwords.
- A sign-in takes about half a second of computing, on purpose. On Cloudflare Workers it runs in the Durable Object, whose
  [limit](https://developers.cloudflare.com/durable-objects/platform/limits/) is 30 seconds of CPU time for a request. The 10 milliseconds of
  the free plan are for the Worker in front of it, which only passes requests on.
