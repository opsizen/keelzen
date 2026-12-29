# Fonts and scripts of a site

Every site runs the same Keelzen. What only one site needs, its typeface or a logo that moves, belongs to the data of that site: it is in
the draft, in every snapshot, in the static export and in the backup, and no file of Keelzen changes.

## A typeface of your own

In the admin: **Design**, **Fonts of this site**, **Add font files**. An agent calls `fonts_upload` once for each file. From the shell:

```sh
npm run keelzen -- cmd fonts.upload '{"family":"brand-sans","url":"https://example.com/brand-sans-latin.woff2","license":"SIL Open Font License 1.1"}' --site my-site
npm run keelzen -- cmd tokens.update '{"patch":{"fonts":{"heading":{"family":"brand-sans","weight":700}}}}' --site my-site
```

- Files are WOFF2, up to 2 MB each. Files with the same `family` belong together: weights, italic, and parts of the alphabet (latin,
  latin-ext, vietnamese). A variable font is one file for all weights.
- Keelzen reads weight, style, name, licence, characters and letter sizes from the file. When the file names no licence, you have to
  (`license`). Only use fonts that you may use on a website.
- A page loads the files that its text needs, from your own domain. Until they are there, the text stands in a font of the computer that
  Keelzen scales to the same width and height, so nothing jumps.
- Who may change the design (scope `design`) may add and delete fonts. A font that the design uses cannot be deleted.

## A script of your own

Most sites need none: menus, forms, tabs, accordions and lists work without one, and sections never hold scripts. For what only a program can
do there are **custom elements**: an admin adds one JavaScript file, and everybody who edits pages can use its elements.

```sh
npm run keelzen -- cmd scripts.set "@my-logo.json" --site my-site
```

with `{"id":"my-logo","code":"customElements.define('my-logo', class extends HTMLElement { … });"}` in `my-logo.json`. A section then has
`<my-logo height="40">Example Bakery</my-logo>`. In the admin: **Design**, **Scripts of this site**.

- One plain file up to 100 KB, at most 20 for a site. It loads only on pages that have one of its elements, or on every page with
  `"everywhere":true` or when it defines no element.
- When the code computes the names of its elements, name them: `"elements":["my-logo","my-mark"]`.
- Write between the tags what people read without the script: it may fail, and search engines may not run it. Reserve the room of what the
  script draws in the stylesheet of the site, and stop motion for `prefers-reduced-motion`.
- Do heavy work, like preparing WebGL, only when the element comes on the screen (`IntersectionObserver`), not when the page loads. One logo can
  hold up a phone for two seconds, and `validate` cannot see that: measure the page once with Lighthouse for phones.

### A logo that moves

An element can also be the logo in the header of every page:

```sh
npm run keelzen -- cmd site.update '{"patch":{"logo":{"src":"/media/logo.svg","alt":"Example Bakery","element":"my-logo"}}}' --site my-site
```

The header then has `<my-logo class="kzh-logo">` with the picture inside. People without JavaScript see the picture, and so does everybody until
the script runs. The element keeps the room of the picture from the start, whatever the script puts in its place, so nothing jumps: draw in the
same shape. It is 2.75rem high; the stylesheet of the site changes that with `.kzh-brand .kzh-logo{height:3.5rem}`.

- Only an element that a script of the site defines can be the logo, and it needs a picture from the media library.
- It takes the scope `design` to choose it, like every change of the logo, and `admin` to set the script.
- When the script is deleted the header shows the picture again, and `validate` says so. You change the picture and its text as before;
  `"element":null` takes the element out.

## Who may do what

A script runs in the browser of every visitor. Read it before you set it, like a program that you install.

| | Fonts | Scripts |
|---|---|---|
| See which there are, with size and who set them | `read` | `read` |
| Read the code | | `admin` |
| Add, change, delete, undo | `design` | `admin` |
| Publish the draft | `publish` | `publish` |

A connected app such as ChatGPT or Claude never has `admin`, so it cannot set a script. The check is where the data is written, so it holds for
MCP, HTTP, the admin and every command that is added later. The journal names who did it.

**Rollback and restore.** An older version of the site may have a script that an admin has removed since, perhaps because it was harmful. So
without `admin` a rollback brings back pages, design and fonts of that version, and leaves the scripts of the live site as they are; the
answer names those that differ (`scriptsKept`). `history.restore` does the same with the scripts of the draft. With `admin` the scripts come
along, and the answer says which came back (`scriptsBack`) and which went (`scriptsRemoved`). The next publish takes the scripts of the draft.

## What keeps a script in its place

- The content policy of the pages stays `script-src 'self'`: no code from other servers, no inline code, no `eval`. Sections still refuse
  `<script>`, `on…` attributes and `javascript:` addresses, also on custom elements.
- Files have the address `/_kz/site/<id>.<hash>.js`, the right type and `nosniff`. What is only in the draft answers 404 to visitors. A
  script of the site cannot become a service worker.
- **The preview has an origin of its own** (`Content-Security-Policy: sandbox` without `allow-same-origin`), in the admin and in a tab. A
  script in it cannot read the key of the admin, its cookies or its window. No cookie goes with what it loads, so the addresses of draft
  files carry a ticket that opens the files of this draft for two hours, and nothing else.

What you should know:

- **The live site and the admin share an address** when you open the admin at `https://your-domain/admin/`. A script on a *published* page
  is then a neighbour of the admin. This is why only an admin sets scripts. **Sign in to the admin with email and password** ([people.md](people.md)):
  no script can use that session. A key that you sign in with is stored in the browser instead (after **Remember on this device**, or for
  the tab), where such a script can read it; leave keys to agents and programs. On a server with several sites, or when somebody else writes the
  scripts, also open the admin under an address that shows no such site, because a script could draw a page that looks like the sign-in, and a
  password manager may fill in a form that such a script draws, for it goes by the address. It can also open the page that connects an app and
  read what is on it. It gets no page of the draft; a picture of the draft it can show, and so read, when it knows the address and the admin
  is open in the same browser. A browser that sends no `Sec-Fetch` headers (Safari before 16.4, or any browser when the site is opened over
  plain `http://`) does not say whether a person or a script asks, so there it can read pages of the draft too: use `https://` and a current browser.
- In the preview `localStorage` and cookies are refused, so a script has to catch that.
- For the same reason most players and maps of other websites stay black there. So the preview says in place of an `<iframe>` where it comes from
  and that it shows on the published page. When you open the preview in a tab, **Show it now** opens it by itself, as visitors get it.
- A script that you delete is gone from the pages with the next publish. A browser that has the page open keeps running it until it is
  loaded again.
