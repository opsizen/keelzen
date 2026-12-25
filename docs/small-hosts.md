# Run Keelzen on a small host

Building Keelzen from its source takes more memory than many small Node hosts give. The ready-made package is built already: you unpack
it, install a few packages and start. It is for hosting with a Node panel (cPanel and others) and for small servers.

1. [What the host needs](#what-the-host-needs)
2. [Install with a panel](#install-with-a-panel)
3. [Install in a shell](#install-in-a-shell)
4. [Where the data is](#where-the-data-is)
5. [Upgrade](#upgrade) and [the way back](#the-way-back)
6. [Backup](#backup)
7. [When something does not work](#when-something-does-not-work)

## What the host needs

- [Node.js](https://nodejs.org/) 23.4 or newer. If the panel offers a list, take 24 or 26; 22 is too old.
- A folder that is kept when you replace the program, for the data.
- A program that keeps running. Hosts for static files or for PHP only cannot run Keelzen.

If your host has none of this, [Cloudflare Workers](workers.md) runs Keelzen without a server.

## Install with a panel

Panels use different words for the same things. Those of **Setup Node.js App** in cPanel are in brackets.

1. Download `keelzen-<version>.zip` from the [newest release](https://github.com/opsizen/keelzen/releases/latest).
2. Make two folders in your home folder and outside the public web folder (`public_html`): `keelzen` for the program and
   `keelzen-data` for the data.
3. Upload the zip into `keelzen` and unpack it there, so that `package.json` is directly in `keelzen`.
4. Make the application:

   | The panel asks for | Enter |
   |---|---|
   | Node version | 24 or 26 |
   | Folder of the application (*Application root*) | `keelzen` |
   | Startup file, entry file (*Application startup file*) | `scripts/start.mjs` |
   | Start command, if it asks for one instead | `npm start` |
   | Install or build command, if it asks for one | `npm install --omit=dev` |

5. Add two environment variables:

   | Name | Value |
   |---|---|
   | `KEELZEN_DATA` | the full path of the data folder, like `/home/<your user>/keelzen-data` |
   | `KEELZEN_SETUP_KEY` | a long random text that you make up; nobody can set up your site without it |

6. Install the packages (*Run NPM Install*) and start or restart the application.
7. Open `https://example.com/_kz/setup` with your domain, enter your setup key, name your site and choose its language. Store the **admin
   key** that the next page shows once. The admin is at `/admin/`, agents connect to `/mcp`. Visitors see only that the website is not
   published yet, until you or an agent publish it for the first time.

Then add your domain in the admin: **Settings**, **Address of the website**. The other settings are in the [README](../README.md#settings).

## Install in a shell

With the zip in the current folder:

```sh
mkdir keelzen
unzip keelzen-*.zip -d keelzen
cd keelzen
npm install --omit=dev
KEELZEN_DATA=../keelzen-data npm start
```

It prints the address to open, with the setup key in it. Set `KEELZEN_DATA` at every start, or for good as the
[README](../README.md#settings) shows for systemd; without it the data is in `.data` in the folder of the program.

The command line works as in the README, with the same `KEELZEN_DATA`:

```sh
KEELZEN_DATA=../keelzen-data npm run keelzen -- sites
```

## Where the data is

Everything you create is in the data folder: databases, pictures, tokens. Nothing of it is in the program, so with a
data folder outside `keelzen` you can replace the program at any time.

If you did not set `KEELZEN_DATA`, the data is in `keelzen/.data`. The name starts with a dot, so many file managers hide it until you
switch on hidden files. Move it out before the first upgrade: stop Keelzen, move the folder to `keelzen-data`, set `KEELZEN_DATA`,
start again.

**Some hosts replace the whole folder of the application at every deploy.** There the data must be outside of it, or on the disk that the
host calls persistent. Without one, every deploy deletes your site.

## Upgrade

Save what is open in the admin before you begin, and reload its open tabs at the end: one of 1.0.5 or older goes blank when it needs a file
that is gone, and loses what was not saved.

1. Make a [backup](#backup) and stop the application.
2. In the folder `keelzen` delete `dist`, `admin`, `assets`, `docs` and `scripts`. **Do not delete the data**: if there is a folder
   `.data` in `keelzen`, move it out first, as above.
3. Unpack the new zip into `keelzen` and let it replace the files that are there.
4. Install the packages again (*Run NPM Install*, or `npm install --omit=dev`) and start the application.

Sites, pictures, tokens and settings are as before. `CHANGELOG.md` in the package says what is new.

### The way back

Take the same four steps with the zip of the version from before; the [list of releases](https://github.com/opsizen/keelzen/releases) has it.
**The data is not turned back**: pages, requests and keys of today stay. What the older version does with them stands in
[docs/upgrade.md](upgrade.md#what-an-older-release-does-with-new-things).

## Backup

Stop the application, download the data folder or copy it to a safe place, and start again. To restore, stop the application and put the
folder back. It also brings back the people and tokens of its day: [what to do then](people.md#after-a-backup-is-put-back). The copy holds the
data of your visitors, so keep it private.

## When something does not work

- **"Image sizes are off"** in the log: `sharp`, the package that makes smaller AVIF and WebP sizes of your pictures, could not be installed
  or does not run on this processor. Everything else works, and pictures are shown in the size you uploaded, so upload them no larger than
  needed. To try again, run `npm install --omit=dev --include=optional` and restart.
- **"Port 8080 is already in use"**: set the environment variable `PORT` to another number, for example 38080. A panel that starts the
  application itself (cPanel) connects your domain without this port, but the number still has to be free.
- **"Keelzen cannot write to its data folder"**: the message names the folder and the user that needs it. Check the path in `KEELZEN_DATA`.
- **`npm install` is stopped by the host**: it ran out of memory. `npm install --omit=dev --omit=optional` installs less, without `sharp`.
