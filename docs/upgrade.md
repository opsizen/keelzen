# Upgrade and way back

## One source for every site

All websites run the same released files. What makes a website its own is its data (pages, design, stylesheet, pictures, menus, forms, keys,
settings) and the settings of its host (name of the Worker, domain, variables, secrets, email). **Nothing of a site lives in the source**: no
name, no color, no text, no key, no changed line. So one folder serves any number of sites, each can go to a new release at any time, and an
upgrade never meets a conflict.

When a site needs something that Keelzen cannot do with data and settings, that is a missing function: open an
[issue](https://github.com/opsizen/keelzen/issues) or send a pull request, and every site gets it with the next release.

## On Cloudflare Workers

You need a checkout of the release and a key of the website: in its admin open **Agents & tokens** and make one with the right **read**. Give it in the
variable `KEELZEN_TOKEN`, not in the command, which the terminal remembers.

```sh
git fetch --tags
git checkout v1.0.3
npm ci
export KEELZEN_TOKEN=kz_...          # PowerShell: $env:KEELZEN_TOKEN = "kz_..."
npm run deploy:workers -- --name my-site --upgrade
```

The command

1. reads the version that runs, and stops when the folder has an older one or changed files;
2. says what is new, from `CHANGELOG.md`, and whether the way back stays open;
3. uploads the release as a new version of the Worker. Bindings, variables, secrets, domains, crons and the data stay;
4. waits until the address answers with the new version, and looks at the home page, the admin, MCP and a page with a form;
5. puts the version before back when one of them worked before and does not work now, says why, and ends with an error.

For the next site use its name and its key; the folder is built only once.

| Option | |
|---|---|
| `--dry-run` | does all but the upload |
| `--url https://www.example.com` | the address of the site, when the command cannot find it on Cloudflare |
| `--email`, `--no-email`, `--images`, `--no-images` | change that choice with the upgrade; without them it stays |
| `--allow-changes` | also from a folder with changed files. The next release does not have your changes |

### The way back

```sh
npm run deploy:workers -- --name my-site --rollback
```

It undoes the last upgrade that this command made, looks at the site in the same way, and returns to the newer version when the older one does not work.
**The data is not turned back**: pages, requests and keys of today stay. What only the newer version can do is not there until the next upgrade.

If the command is cut off in the middle, run it again, or `--rollback`.

## On Node and Docker

The upgrade is in the [README](../README.md#upgrade), [docs/docker.md](docker.md#upgrade) and [docs/small-hosts.md](small-hosts.md#upgrade). To go
back, start the older version on the same data.

## What an older release does with new things

It goes on with everything it knows: every page answers, and you can edit and publish. What only the newer version can do stays stored and is
there again after the next upgrade. Only an app that tried to work in the meantime may ask you to connect it once more.

**Before you go back to a release before 1.0.3, make a key with the right admin** under **Agents & tokens** and keep it: those releases know only
keys, so nobody signs in with email and password there. `--rollback` refuses as long as there is no such key. Passwords and the devices where
people are signed in work again after the upgrade.

In between, a release before 1.0.3

- shows a video only as what is written between its tags, and pages without entrances, scenes and fading;
- shows texts in Inter, Lora or Great Vibes, whichever is nearest, in place of a font of your own. When you choose another font there, that one stays;
- runs no script of your site: `<my-logo>` shows what is written between its tags. Whatever is published or rolled back there, the scripts of the
  live site stay what they were, and visitors get them again after the upgrade;
- does not list what you changed in fonts and scripts, so **Undo** passes over it;
- answers 404 at an old address with a space that you redirected;
- refuses the apps that somebody connected with email and password.

A release before 1.0.2

- sends no email through Cloudflare, which 1.0.2 brought: requests are stored and listed in the admin;
- takes the bookings of a form that follows your opening hours in the hours that you had when you went back, and keeps those as its own when
  you save the form there;
- refuses every app that you connected;
- has the standard text on the page "Page not found", and answers 404 where a file under `/media/` is redirected.

## The database

A new version may change the database at its first start: all of its changes or, when one fails, none. They go forward only and are tested with the data of every earlier
release. An older release goes on using a changed database, back to 1.0.0. If a release ever has to end that, `CHANGELOG.md` says so, `--upgrade`
warns before it starts, and `--rollback` refuses with the reason. Then only a backup from before the upgrade leads back.

## Which version runs

`GET /_kz/health` with `Authorization: Bearer <key>` answers `{"ok":true,"version":"1.0.3","database":{"oldest":"1.0.0"},"adminToken":true}`, where `oldest` is the release up to which
the way back is open, and `adminToken` says whether there is a key with the right **admin**. MCP tells the version when an agent connects. Strangers are not told: `/healthz` only says that the server is up.
