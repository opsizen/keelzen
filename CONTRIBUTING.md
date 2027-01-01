# Contributing

- Write code, comments, commit messages and docs in English.
- Keep `src/core`, `src/render`, `src/commands`, `src/import`, `src/mcp`, `src/http`, `src/export` and `src/i18n` free of Node APIs; put
  platform code behind the ports in `src/core/ports.ts` and implement it under `src/adapters/`. `npm run check` enforces this.
- That code also runs on Cloudflare Workers: no timers, random values or I/O while a module loads, no code generated from strings, and
  SQL without `BEGIN`, with at most 100 bound values and no long `LIKE` patterns. `tests/workers-runtime.test.ts` runs the whole app
  in the Workers simulator.
- Every new command goes through `define()` in `src/commands/` so it is available on MCP, HTTP and the CLI at once. Errors use
  `fail(code, message, fix)` with a fix an agent can act on. One that waits for other computers for many seconds is `slow`: it runs without the
  write lock and stores with `ctx.save`.
- What agents must know about a feature that only some sites need goes into a topic of the guide: one file in `src/mcp/guide/` and one line in
  its `index.ts`. Agents read all of the main guide (`src/mcp/skill.ts`) each time, so it only names the topic where the matter comes up.
- Interface text goes through `src/i18n/locales/*.json`, that of signing in, invitations, the setup page and the page and email of a
  buyer through `src/i18n/access/*.json`, which the small Worker of a static site does not carry;
  add the key to `en.json` first, then to every other language.
- Nothing of one website lives in the source ([docs/upgrade.md](docs/upgrade.md)): what a site needs becomes data, a setting or an option of the deploy.
- The database goes forward only: append a step to the lists at the end of `src/core/db-schema.ts`, never edit a released one. Older releases must go on
  working with it, or the step says `breaks` and `CHANGELOG.md` names the release. `tests/upgrade-releases.test.ts` (Workers) and `tests/upgrade-releases-node.test.ts` (Node) take the data of every tagged release up and back.
- Add or update tests in `tests/` and run `npm test` and `npm run typecheck` before opening a pull request.

## Add a language

Keelzen speaks English, Spanish, French, German, Norwegian, Japanese, Chinese (simplified), Hindi and Vietnamese.

These are the texts that Keelzen shows on every site: opening hours, forms and their errors, emails, the setup page, signing in. The admin
has its own in `admin/src/i18n/`.

1. Copy `src/i18n/locales/en.json` and `src/i18n/access/en.json` to `<id>.json` beside them and translate the texts. The id is the short tag
   of the language, `it` or `pt`. Places in braces like `{name}` stay as they are, wherever your sentence needs them; `connect.this_language`
   is the name that the language has for itself. Write what a person there would say to a customer, not a translation word by word.
2. In `src/i18n/languages.ts` add one line with the two imports and the id to the two lists below it. Dates, times and prices need nothing:
   the runtime writes them.
3. Run `npx vitest run tests/languages.test.ts`. It names every text that is missing or has other places in braces than the English one.

The same file holds the rules that few languages need: which one a tag means (`no` and `nn` are read as `nb`) and the fonts of a script.
A tag that belongs to none gets English texts. So does traditional Chinese (`zh-TW`, `zh-HK`, `zh-Hant`): it is not `zh` in other
characters but has words of its own, and people there read English rather than simplified texts that look like a mistake. Whoever adds it
names the files `zh-Hant.json`; nothing else has to change.

## The same checks at home

Every push of a branch or a version tag like `v1.2.3`, and every pull request, runs `.github/workflows/test.yml` on a clean Linux
machine. To run the same yourself:

- **Checks:** `npm install`, `npm test`, `npm run typecheck`, `npm run test:admin`.
- **Admin in a browser:** `npm run build`, then `npm run e2e:admin -- <full path of a folder for the screenshots>`. It takes the Chromium
  of Playwright; for another Chrome set `CHROME_PATH` to its program. The walk of selling alone, with a practice PayPal of its own:
  `node admin/scripts/e2e-shop.mjs <folder>`. After a change to a text editor or a dialog, run the steps of the
  article editor in WebKit too, the engine of Safari: `npx playwright-core install webkit` once, then
  `npm run e2e:admin -- <full path of another folder> webkit`. The git host takes WebKit from the ready image of Playwright, in the version of
  the installed `playwright-core`: whoever raises that version raises it at the root and in `admin/`.
- **Each way to install:** start a Keelzen that has no data yet. In a second terminal run
  `npm run smoke -- http://localhost:8080 --setup-key <key>` with the key from the address that the start prints. It signs in to the
  admin with the same browser as above; without one it only sends the requests of the admin, which does not show a broken screen. When Keelzen was started with
  the [practice PayPal](docs/sell.md#try-it-without-an-account), it also sells a file and downloads it; without it a line says that this was left out.
  - source: `npm start`
  - Cloudflare Workers: `npm run start:workers` (port 8787), and `npm run deploy:workers -- --name my-site --dry-run`
  - package: `npm run package`, unpack the zip from `dist-package/` into an empty folder, and run there `npm install --omit=dev` and `npm start`
  - Docker: `npm run docker:build`, then `docker run` as in the [README](README.md#docker), with the image `keelzen`

To start without data and keep what you have, set `KEELZEN_DATA` to a new folder. The Workers simulator always uses `.data/workers`.

Each job ends with `git status`: running Keelzen or its tests must not change a file of the checkout. When the README names a new way to
install, the workflow needs a job for it.
