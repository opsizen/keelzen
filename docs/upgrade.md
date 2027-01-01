# Upgrade and way back

Save what is open in the admin before you change the version, and reload its open tabs afterwards. A tab still runs the version that it was
opened with, and one of 1.0.5 or older cannot say so: it goes blank when it needs a file that is gone, and loses what was not saved.

## One source for every site

All websites run the same released files. What makes a website its own is its data (pages, design, stylesheet, pictures, menus, forms, keys,
settings) and the settings of its host (name of the Worker, domain, variables, secrets, email). **Nothing of a site lives in the source**: no
name, no color, no text, no key, no changed line. So one folder serves any number of sites, each can go to a new release at any time, and an
upgrade never meets a conflict.

When a site needs something that Keelzen cannot do with data and settings, that is a missing function: open an
[issue](https://github.com/opsizen/keelzen/issues) or send a pull request, and every site gets it with the next release.

## On Cloudflare Workers

You need a checkout of the release and a key of the website: in its admin open **Assistants & keys**, up to 1.0.3 **Agents & tokens**, and
make one that may only read. Give it in the variable `KEELZEN_TOKEN`, not in the command, which the terminal remembers. Write the number of the
version you want for `X.Y.Z`; the [list of releases](https://github.com/opsizen/keelzen/releases) has it.

```sh
git fetch --tags
git checkout vX.Y.Z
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

Read first [what an older release does with new things](#what-an-older-release-does-with-new-things): some of it you do before you go back.

```sh
npm run deploy:workers -- --name my-site --rollback
```

It undoes the last upgrade that this command made, looks at the site in the same way, and returns to the newer version when the older one does not work.
**The data is not turned back**: pages, requests and keys of today stay. What only the newer version can do is not there until the next upgrade.

If the command is cut off in the middle, run it again, or `--rollback`.

## On Node and Docker

Make a [backup](../README.md#backup) first, and stop Keelzen. Write the number of the new version for `X.Y.Z`; the
[list of releases](https://github.com/opsizen/keelzen/releases) has it.

On Node, in the folder of Keelzen:

```sh
git fetch --tags
git checkout vX.Y.Z
npm install
npm start
```

This works in every checkout. `git pull` works only on the branch `main`: at a version tag git answers that you are not on a branch.

`npm start` builds the new version first, and nobody can open the website meanwhile: for half a minute, on a busy computer for up to two minutes. The
ready-made package and the image for Docker are built already and answer a few seconds after their start.

With Docker, with the same `-p`, `-v` and `-e` as before:

```sh
docker pull ghcr.io/opsizen/keelzen:X.Y.Z
docker rm -f keelzen
docker run -d --name keelzen -p 8080:8080 -v keelzen-data:/data --restart unless-stopped ghcr.io/opsizen/keelzen:X.Y.Z
```

More is in [docs/docker.md](docker.md#upgrade), and for the ready-made package in [docs/small-hosts.md](small-hosts.md#upgrade).

After the upgrade from a release before 1.0.6 the server makes the sizes of the pictures on your published pages that are not there yet, by itself
and only while it has nothing else to do: for some minutes, or for hours with thousands of pictures. Look before the upgrade whether there is as
much room free on the disk as your pictures take, and how much memory the server may use: [docs/docker.md](docker.md#pictures).

### The way back on Node and Docker

Read first [what an older release does with new things](#what-an-older-release-does-with-new-things): some of it you do before you go back,
while the newer version still runs. Then stop Keelzen and start the version from before on the same data; `X.Y.Z` is its number now. On Node:

```sh
git checkout vX.Y.Z
npm install
npm start
```

With Docker:

```sh
docker pull ghcr.io/opsizen/keelzen:X.Y.Z
docker rm -f keelzen
docker run -d --name keelzen -p 8080:8080 -v keelzen-data:/data --restart unless-stopped ghcr.io/opsizen/keelzen:X.Y.Z
```

With the ready-made package you take the older zip: [docs/small-hosts.md](small-hosts.md#the-way-back).

**The data is not turned back**: what is new since the upgrade stays.

## What an older release does with new things

It goes on with everything it knows: every page answers, and you can edit and publish. What only the newer version can do stays stored and is
there again after the next upgrade. Only an app that tried to work in the meantime may ask you to connect it once more.

**Before you go back to a release before 1.0.3, make a key with the right admin** under **Assistants & keys** and keep it: those releases
know only keys, so nobody signs in with email and password there. `--rollback` refuses as long as there is no such key. Passwords and the
devices where people are signed in work again after the upgrade.

A release before 1.0.8 cannot sell. Your products, orders and the connection to PayPal stay stored, but

- the place of a product on a page stays empty, and the addresses of the checkout answer 404;
- the private links of your buyers answer 404 too, and no email about an order goes out. The files stay stored. After the next upgrade the links work again, and what
  waited is sent, but no email about a new version that has waited for more than seven days;
- nobody can renew, and nobody asks again about a refund that is `under_way`: the money may have gone back already, so do not send it a second time in your PayPal
  account. Keelzen reads after the next upgrade what became of it. Before you go back, `orders.check` says how it stands;
- nobody asks PayPal about an order that is still open. When a buyer approved the payment just before you went back, no money is taken as long as the
  older release runs. After the next upgrade Keelzen asks about it. PayPal closes such an order after some hours, or three days at the most, and the buyer then has to buy again. To be
  sure, take your products off sale with `products.set {"id":"…","onSale":false}` and wait until `orders.list {"status":"open"}` is empty.

The releases 1.0.8 to 1.0.11 do not have the page on which [a buyer gets the links again](sell.md#when-a-buyer-has-lost-the-link). In between

- `/_kz/shop/downloads` answers 404. You send a link with `orders.resend`. A link to it in a menu, the footer, a button or a text, like one that you chose in the admin, stays on your pages and leads nowhere, and
  no check names it: take it out and publish before you go back;
- [the easy address](sell.md#the-easy-address-and-where-buyers-find-it) `/my-downloads` answers 404 too, unless a page or a redirect of yours stands there. A link to it in a menu or the footer stays on your pages and leads
  nowhere, and **it stops every publish** with the error `broken_link`, as one on a page does: these releases do not know the address. Take the link out and publish before you go back. Or lead the address to a page of yours with a redirect, like
  `redirects.set {"from":"/my-downloads","to":"/contact"}`, and delete that after the next upgrade, because it goes first there too;
- links to the page in emails that have gone out answer 404 until the next upgrade. The private links in them go on working;
- an email with links that still waits goes out as the usual email of the newest of these orders, with its receipt and its link only, to the address that the order has now.

The releases 1.0.8 to 1.0.10 know no [unfinished purchases](sell.md#unfinished-purchases). They list what nobody has paid among the orders, with a minus number like -3. In between

- a purchase that is begun there gets a number at once, also when nobody pays it. After the next upgrade that number is free again, and the purchase goes away by itself like all others;
- a purchase that you began before and that is paid there keeps its minus number until the next upgrade, on the receipt and in the emails too. Then it gets the next proper number;
- the number of a paid order never changes, whichever release gave it.

The releases 1.0.8 and 1.0.9 know no discount codes. Your codes stay stored, and count again after the next upgrade. In between

- the checkout has no line for a code, and a link with a code opens it at the normal price;
- orders with a code, and their receipts, stay with the amount that was paid, but do not name the code or the discount. The downloads of an order that a code made free go on working;
- a buyer who was at PayPal with a code when you went back pays the lower price, also when the code has been used up since. An order whose code counted no more says that the last place at the launch price was gone.

They do not know [the switch for refunds](sell.md#all-sales-are-final) either. When you have switched refunds off, `orders.refund` and its button work again there for every order, and "All sales are final. No refunds." is shown nowhere, not at
the checkout and not with a receipt. After the next upgrade refunds are off again and the receipts that had the sentence have it back; an order that was made in between counts as bought while there were refunds.

In between, 1.0.6 and the releases before it

- say at an address that is gone for good what they say at every wrong one, without your own words for it;
- show a row for each day where a page puts the days with the same hours together;
- give the articles that came from WordPress the mark in the feed that they had in 1.0.6. Somebody who reads your feed may see the newest twenty once
  more as new, and again after the next upgrade;
- take an article for one that you have changed when 1.0.7 only gave it its mark back: what has changed in it on the old website since does not come with
  their import. It comes with the first import after the next upgrade.

A release before 1.0.6

- shows an article with an address of its own at the usual one, like `/blog/first-steps`. Its own address answers 404 until the next upgrade, and a
  link to it on your pages stops a publish: an admin key can publish all the same with `publish {"force":true}`;
- answers 404 at the addresses of a language that you took out, and a link to its pages stops a publish in the same way;
- lays out pages in Arabic, Hebrew, Persian and Urdu from left to right;
- answers 404 where only the redirect of a whole folder leads on, or no redirect at all: at an address that ends with the slug of an article, is
  written in capital letters or has an ending of WordPress. It shows the home page at `/?p=14907`, the page of the blog at `/blog/?p=14907`, and an
  empty page at an address that is gone for good;
- answers 404 at a page, a category or an article whose address begins with `/media/`, and at the page `/media`;
- takes the first of your addresses in the alphabet for the main one while your settings name none. When you added one, name the main one before you go back,
  with `site.update {"patch":{"primaryDomain":"example.com"}}`, and publish;
- leads the button at the top, the one in the bar on phones, the announcement and each link in a component, or in a menu that a language takes over from the
  main one, to the one page that you chose, whatever language it is in;
- tells visitors in its own words that a form could not be sent. A text that you wrote for it is there again after the upgrade and the next publish, unless
  you saved the form there;
- writes and answers addresses without the slash at the end;
- leads visitors in a circle who followed a change of an address on 1.0.5 that you took back in 1.0.6: from `/about` to `/about-us`, and now `/about`
  again. Their browser remembers the first change, and goes on doing so after the next upgrade. So before you go back, give such a page, category or
  article the address again that it had when you upgraded, here `/about-us`, and publish. Write it as the last part of the usual address (`slug`): the
  whole address of its own (`path`) is one that those releases do not know;
- leaves out the tags that show Google and others that the website is yours;
- has no search: its place on a page stays empty, what stands under it is there, and the header is without the field;
- shows the newest articles in place of the `related` ones, without the heading of that list, and the cover of an article twice where the text begins
  with the same picture;
- shows the standard text or your own at wrong addresses, and the page that stands there now has its address back for the time.

A release before 1.0.4

- shows the picture of your logo where a script of the site draws it;
- shows phones the same picture as every other screen, and a part that moves within one step of a scene as it is at the end;
- lists the item types by id. The order you gave them stays, also of a type that you save there;
- checks the menus of a language that is switched off too: a link there that leads nowhere stops the publish until you switch the language on and
  repair the menu.

A release before 1.0.3

- shows a video only as what is written between its tags, and pages without entrances, scenes and fading;
- shows texts in Inter, Lora or Great Vibes, whichever is nearest, in place of a font of your own. When you choose another font there, that one stays;
- runs no script of your site: `<my-logo>` shows what is written between its tags. Whatever is published or rolled back there, the scripts of the
  live site stay what they were, and visitors get them again after the upgrade;
- does not list what you changed in fonts and scripts, so **Undo** passes over it;
- shows a site whose stylesheet has `scroll-behavior`, `overscroll-behavior` or `transition-behavior` as before, but refuses to save the stylesheet
  again (`unsafe_css`, "script-like values"). Take these declarations out to save it there, and put them back after the upgrade;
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

`GET /_kz/health` with `Authorization: Bearer <key>` answers `{"ok":true,"version":"X.Y.Z","database":{"oldest":"1.0.0"},"adminToken":true}`, where `oldest` is the release up to which
the way back is open, and `adminToken` says whether there is a key with the right **admin**. MCP tells the version when an agent connects. Strangers are not told: `/healthz` only says that the server is up.
