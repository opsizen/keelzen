# Publish a static copy to Cloudflare Workers (free plan)

There are two ways to use Cloudflare. This page is about the **static copy**: Keelzen runs on your own Docker or Node host and puts a
copy of the finished pages on Cloudflare. The other way runs [the whole of Keelzen on Cloudflare Workers](workers.md), without a host.

- **Choose the static copy** when you already run Keelzen on a host, have several sites there, or expect many visitors: page views are
  free and unlimited, and the site stays up when your host is down.
- **Choose [the whole of Keelzen on Workers](workers.md)** when you have no server and want one website that people and agents edit in
  place. Every page view then counts against the daily limits of the free plan.

Keelzen keeps running where agents edit the site (Docker or Node, through MCP). `keelzen deploy cloudflare` pushes the
**published** snapshot to Cloudflare:

- **Pages, media, sitemap, `_redirects`, `_headers`** become Workers static assets. They are served without running any code,
  and asset requests are free and unlimited.
- **A small Worker (about 100 KB)** runs only for paths that are not assets: `POST /_kz/lead` (form submissions) and
  `GET /_kz/health`. Other unmatched paths go back to the assets binding, which answers with `404.html`.
- **D1** (`keelzen-<slug>`) stores leads and rate-limit counters. `keelzen leads pull` copies new leads back into the local
  site so the admin and MCP tools can see them.
- **Email notification** of each lead is sent in the background (`ctx.waitUntil`). A failed email never fails the
  submission; the error is kept on the lead (`notify_error`).
- **Forms work without JavaScript**: a plain POST is answered with a 303 back to `<page>#kz-sent-<form>`. Every static page
  carries the form's success text hidden, and CSS `:target` shows it, so no query string or script is needed.
- **Same lead bodies as the Node server**: `application/x-www-form-urlencoded`, `multipart/form-data` (text fields only;
  a file part is refused with `lead_file_unsupported`, an empty file input is ignored) and JSON. Both targets parse them
  with `src/core/lead-body.ts`.

The commands on this page are for a source checkout (`npm run keelzen -- <command>`; in Windows PowerShell with the two hyphens in
quotes: `"--"`).

## Requirements

- Node 24 or newer (23.4 works too, only npm warns there about vitest, which runs the tests), and a source or built
  install with dev dependencies (`npm install`). Wrangler is pinned to `~4.160` because newer releases need Node's zstd
  support (Node 23.8 and later); `overrides` in `package.json` gives it a newer `ws`.
- A Cloudflare account that holds the site's zone, for example `example.com`.
- Environment variables (Keelzen never stores them and never prints them):
  - `CLOUDFLARE_API_TOKEN`
  - `CLOUDFLARE_ACCOUNT_ID`

### API token permissions

Create a custom token under **My Profile → API Tokens** with:

| Scope | Permission | Used for |
|---|---|---|
| Account | Workers Scripts: Edit | upload the Worker and its assets, rollback |
| Account | D1: Edit | create the database, apply the schema, pull leads |
| Account | Account Settings: Read | account check in preflight |
| Account | Email Routing Addresses: Read | preflight: is the recipient verified |
| Zone (the site's zone) | Workers Routes: Edit | attach custom domains |
| Zone | Zone: Read, DNS: Read | find the zone, detect conflicting records |
| Zone | Email Routing Rules: Read | preflight: is Email Routing enabled |

Check the exact names in the dashboard; Cloudflare renames permissions from time to time. `wrangler deploy` reports a
missing permission as an authentication error.

## Settings

Deploy settings are stored per site (no secrets). Change them with the `deploy.cloudflare.set` command (CLI, HTTP or MCP).
`deploy.cloudflare.get` shows them along with the go-live prerequisites. Send only what you want to change: every setting you leave out
stays as it is, also inside `email`. A list you send replaces the saved one, so `"domains":[]` removes all domains.

```sh
npm run keelzen -- cmd deploy.cloudflare.set '{"domains":["example.com","www.example.com"],"email":{"from":"booking@example.com","to":["owner@example.net"]}}' --site my-site
```

| Field | Default | Meaning |
|---|---|---|
| `accountId` | env | Cloudflare account. `CLOUDFLARE_ACCOUNT_ID` wins when set. |
| `workerName` | `kz-<slug>` | Worker name. |
| `domains` | none | Custom domains. With none, the site is served on `kz-<slug>.<subdomain>.workers.dev`. |
| `d1Name` | `keelzen-<slug>` | D1 database; created on the first deploy. |
| `email.provider` | `send_email` | `send_email` (Cloudflare Email Routing), `resend`, `webhook` or `none`. |
| `email.from` | `booking@<first domain>` | Sender address on the site's own domain. |
| `email.to` | none | Lead recipients. When set, they replace the recipients of every form (`notify.to`, as far as an admin token set or approved it, else the default ones of the site). With `send_email`, use the owner's verified destination address. |
| `analytics` | `cloudflare` | `cloudflare`: the page CSP in `_headers` allows Cloudflare Web Analytics. `none`: strict same-origin CSP. |

### Web Analytics and the page CSP

When Web Analytics is on for the site, Cloudflare injects its beacon into every page
(`<script defer src="https://static.cloudflareinsights.com/beacon.min.js">`), and the beacon posts to
`https://cloudflareinsights.com/cdn-cgi/rum`. A strict `script-src 'self'` blocks it: the browser logs a CSP error and
Lighthouse Best Practices drops. With `analytics: "cloudflare"` (the default) the deployed `_headers` adds exactly those two
origins:

```
script-src 'self' https://static.cloudflareinsights.com; connect-src 'self' https://cloudflareinsights.com
```

Everything else stays the same. If you do not use Web Analytics, set `analytics` to `none` and also turn Web Analytics off
in the dashboard (**Analytics & Logs → Web Analytics**), otherwise the beacon is still injected and blocked:

```sh
npm run keelzen -- cmd deploy.cloudflare.set '{"analytics":"none"}' --site my-site
```

`keelzen export` (a plain static export) keeps the strict CSP. A running Keelzen has the same choice in the variable
`KEELZEN_ANALYTICS`: on by default [on Workers](workers.md#web-analytics), off on Node and Docker.

## Email options

1. **Cloudflare Email Routing (`send_email` binding, the default).** Free. It only delivers to **verified destination
   addresses** in the same account, which fits the usual "notify the owner" case.
   - Enable **Email → Email Routing** on the zone of the sender domain. Cloudflare adds the MX and SPF records it needs.
   - Add the owner's address under **Destination addresses** and click the link in Cloudflare's confirmation email.
   - The deploy adds `send_email: [{ name: "EMAIL", destination_address | allowed_destination_addresses }]`, built from
     `email.to` (or, when it is empty, the forms' `notify.to`). Cloudflare then refuses to send anywhere else.
2. **Resend** (`email.provider: "resend"`). Sends to any address once you verify the sender domain in Resend; check
   Resend's current free tier for limits. Set the key once with `npx wrangler secret put RESEND_API_KEY --name kz-<slug>`.
3. **Webhook** (`email.provider: "webhook"`). The Worker POSTs the message as JSON (`{to, from, replyTo, subject, text, html}`)
   to `NOTIFY_WEBHOOK`. Set it with `npx wrangler secret put NOTIFY_WEBHOOK --name kz-<slug>`.

Secrets set with `wrangler secret put` persist across deploys. If the preferred provider is not bound, the Worker falls back
to whatever is bound: `send_email`, then Resend, then the webhook. When nothing is bound, the lead is stored with
`notify_error`.

The export's `_kz/forms.json` holds the effective recipients (`notify.to`), so it is **never uploaded as a public asset**. They
are those that an admin token set for the form, else those that the notification settings (`notifications.set`) name at the time of the
export. What somebody without admin access writes into a form does not count, also after a restore and a publish.
The deploy removes it from the assets directory (and lists it in `.assetsignore`), then embeds it at the top of the Worker
module as `globalThis.__KZ_FORMS__`. Sender, provider and recipient override come from the deploy settings through the
`KZ_NOTIFY` variable. On Cloudflare, the deploy settings decide who receives mail; `notifications.set` configures the Node
server.

## Commands

```sh
# 1. See exactly what would be deployed. Needs no credentials and runs `wrangler deploy --dry-run` to validate.
npm run keelzen -- deploy cloudflare --site my-site --domain example.com --domain www.example.com --dry-run --out ./cf-build

# 2. Read-only checks against the account: token, account, D1, zone and DNS conflicts per domain,
#    Email Routing enabled, destinations verified. --domain, --account and --worker-name check those values (needed
#    before the first deploy, when nothing is saved yet); without them preflight checks the saved settings.
npm run keelzen -- deploy cloudflare --site my-site --domain example.com --domain www.example.com --preflight

# 3. Go live. Exports, bundles, creates D1 if missing, applies the schema, runs wrangler deploy, and prints versionId + URLs.
npm run keelzen -- deploy cloudflare --site my-site --domain example.com --domain www.example.com

# Roll back to an earlier version (ids: printed by deploy, or `npx wrangler versions list --name kz-my-site`).
npm run keelzen -- deploy cloudflare --site my-site --rollback <version-id>

# Copy new leads from D1 into the local site (idempotent; resumes where it stopped).
npm run keelzen -- leads pull --site my-site --from cloudflare
```

`--account`, `--worker-name` and `--domain` are saved to the site settings after a successful deploy, so later deploys need
only `--site`. Preflight and dry runs never save them. The preflight result lists the `worker` and `domains` it checked. The same operations are commands (`deploy.cloudflare.publish`, `.rollback`, `.preflight`, `leads.pull`) and
MCP tools, all with scope `admin`. On a server they read credentials from the server's environment only.

A deploy is atomic for visitors. Wrangler uploads the changed assets first, then creates a new Worker version with them and
routes all traffic to it. Pages already open in a browser may briefly load assets from the previous version.

## Local test with wrangler dev

```sh
npm run keelzen -- deploy cloudflare --site my-site --dry-run --out ./cf-build
cd cf-build
npx wrangler d1 execute DB --local --file schema.sql
npx wrangler dev
curl -X POST localhost:8787/_kz/lead -H "Accept: application/json" -d "_form=contact&name=Test&phone=555"
curl localhost:8787/_kz/lead -H "Accept: application/json" -F _form=contact -F name=Test -F phone=555
npx wrangler d1 execute DB --local --command "SELECT * FROM leads"
```

Locally, `send_email` writes `.eml` files under `.wrangler/tmp/email` instead of sending them.

## Costs and limits (Workers Free, December 2026)

| Item | Free plan | Keelzen usage |
|---|---|---|
| Static asset requests | free, unlimited | every page view |
| Worker requests | 100,000/day | form posts, health, 404s that are not navigations |
| CPU per request | 10 ms | lead handling is small: no heavy libraries, D1 waits do not count as CPU (not yet measured on Cloudflare) |
| Assets | 20,000 files, 25 MiB each | about 10 files per page and locale, plus image variants |
| `_redirects` | 2,000 static + 100 dynamic | [redirects](#redirects): 2 lines or more for an address, 1 or 2 for a folder, 12 for the endings of WordPress |
| `_headers` | 100 rules | 3 |
| D1 | 5 GB, 5M rows read and 100k rows written per day | 4 rows written per lead |
| Email Routing | free, verified destinations only | 1 email per lead |

For a small business site this stays at $0. Going over the Worker request limit returns errors only on Worker paths
(forms); pages are assets and keep working.

## Redirects

Keelzen writes the [redirects of the site](blog.md#when-the-blog-comes-from-another-website) into the file `_redirects`, with a line for each way to
write an old address: with a slash at the end and without, and with capital and small letters in percent codes. Cloudflare reads this file before it
looks for a page, and the file cannot say everything. What does not work, or not in every case, stands with its reason in the answer of the deploy and
of `keelzen export` as `redirectsLeft`, and in the admin under **Copy at Cloudflare**:

- **Gone for good.** Visitors read "Page not found", but the status is 404, not 410.
- **Short addresses of WordPress**, like `/?p=14907`: the file does not know what stands behind a `?`, so visitors see the home page.
- **A folder in which the site has pages or files**: its redirect would go before them, so it is left out. Add the old addresses one by one.
- **Smaller copies of WordPress pictures**, like `photo-300x200.jpg`. The pictures themselves are found.
- **What is too much for the file**: more than 2,000 lines for single addresses or 100 for folders, or a line of more than 2,000 characters.

What WordPress puts behind the address of an article, like `/feed/` or `/amp/`, leads to the article in the static copy too. An ending that a page of the
site has itself is left out: with lists of several pages, `/page/9/` of a shorter list answers "Page not found".

A running Keelzen also finds an article by the last part of an old address or in capital letters, leads the days of a month where you lead the month,
and `www.example.com` to `example.com`. The static copy does none of this: add a redirect for each such address, and see below for `www`. What
`keelzen import check` says of the addresses of an old website is about a running Keelzen, so ask the copy for some of them before the domain moves.

Where a page has a former address back, a running Keelzen shows it at the address in between too, and the copy leads from there to it. A browser that
remembers the opposite from before goes in a circle there, and no redirect helps.

## Notes

- Custom domains need the zone in the same account and no existing CNAME record on that host. Preflight flags such
  records. Delete them before the first deploy, because the custom domain creates its own DNS record.
- `www` and the apex are separate custom domains with the same content; canonical links point to the first domain. Add a
  Cloudflare Redirect Rule if `www` should redirect to the apex.
- Windows and macOS do not tell capital letters from small ones in the names of files. When the site has addresses like `/Blog/old` and
  `/blog/new`, a deploy from there stops and names them (`capitals_only`): give one another address, or deploy from Linux.
- Rolling back does not touch D1: leads stay.
- A picture whose file is damaged has no smaller sizes. The copy shows its original, and the answer of the deploy names it as `picturesLeft`.
- The Docker runtime image does not include wrangler. Run deploys from a Node install (`npm install`), or add wrangler to
  the image.
