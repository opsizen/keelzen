# The admin

React, TypeScript and plain CSS, built by Vite into one page at `/admin/`. It has no rights of its own: every button is a command of the API, the same that assistants use, and it runs with the rights of whoever is signed in.

`npm run build:admin` builds it, `npm run test:admin` runs its tests, `npm run e2e:admin` walks through it in a browser.

| Where | What |
|---|---|
| `src/shell/` | The frame: menu, bar, state of the site, panel of changes, the bar at the bottom of a phone |
| `src/screens/` | One file for each screen, with a CSS file beside it for what only this screen has |
| `src/ui/kit.tsx`, `src/ui/parts.tsx` | The parts that screens are built from |
| `src/styles/` | `tokens.css` colours, type and sizes; `parts.css` the look of the parts; `shell.css` the frame |
| `src/lib/` | No markup: menu (`nav.ts`), what is not live yet (`live.tsx`, `log.ts`), who did it (`who.ts`), dates and money (`fmt.ts`) |
| `src/i18n/` | One JSON file for each language |

## Building a screen

1. Start with `PageHead`: the name, one line of what it is for, and at most one main button.
2. Put things in a `Card`. A table (`.tbl`, `.fold` for phones) or `.rows` goes to its edges with `pad={false}`; a form goes in `.stack`, short fields side by side in `.grid.g2`.
3. Two columns are `.with-side`: the work in `.main-c`, what goes with it in `.side-c`. `.with-side.even` has two columns of the same width. They follow the width of the page, not of the window. A screen reaches both edges, however wide it is; `npm run e2e:admin` measures it.
4. What is typed and not saved shows in a `Saver` at the lower edge, which is there only while there is something to save. `useUnsaved` asks before it gets lost, `useSaveKey` saves with Ctrl+S. When a save is refused, `toMarked` leads to the first field that is marked. `uncover` (lib/focus.ts) keeps it, and what the Tab key reaches, clear of the bars that stand over the page; a new bar gets its name there. A screen that keeps what is typed in every language names in `unsavedIn` of `PageHead` those in which something is not saved: nobody is asked there before another language, and the choice of the languages marks them. **Discard** takes back only what the screen shows.
5. A question is a `Modal`, a short form a `FormModal`. A `SidePanel` is for something to read beside the page.
6. What few people need stands in a `Fold`, closed. Who changed what, with the old and the new value, is `Pieces` in a `Story`.
7. Never leave a hole: `Loading` while it loads, `ErrorBox` with "Try again" when it fails, `Empty` with the next step when nothing is there. A screen, an editor or a dialog with a file of its own is an `onDemand` in a `Part` (`ui/Part.tsx`), never a `lazy` in a `Suspense`: after an upgrade that file is gone.
8. A small red "Not live yet" beside a thing is `<NotLive of="entry:<id>" />`; it shows only while that thing waits. The input for a field that the site made up itself is `<FieldInput field={…}>`, the one for a day `<DateInput>`, which writes it out in words.
9. Say `s.can('command')` before a button, and add the screen with its command to `lib/nav.ts`. Who may not change it does not see it in the menu; its address shows it for reading, with one line that says who can change it.
10. Give the screen its words in `find.<screen>` of each language file: what people call it when they search, separated by commas.
11. Read what is stored when the screen opens, and never keep it anywhere else: after an undo in the panel `site.renew()` reads the site again and opens the screen anew. Where a command knows no version, compare what is stored now with what was read, and ask with `useClash` before saving over it.
12. The editor of a page or an article says with `useViewed` where visitors find it, for **View site**.

## Placing things

Most places need no CSS of their own. Take these classes in the markup, and let the CSS file of the screen say only what is different:

| Class | What it does |
|---|---|
| `.row`, with `.wrap`, `.between`, `.end`, `.low` | Things in one line, in the middle of its height; `.grow` takes the room that is left |
| `.stack` | Things under each other |
| `.mid` | A small square or round with one thing in its middle; a picture fills it |
| `.whole` on a link in `.rows` | The whole line can be pressed; a button after the link still works by itself |
| `.sift` | The choices (`.picks`) and the search over a list |
| `.sub`, `.hint`, `small`, `time` | What is said less loudly: one size, one grey |
| `.ellipsis`, `.clamp`, `.wrap-any` | Long names: one line, two lines, or broken anywhere |
| `.vh`, `.vh-phone`, `.no-phone`, `.only-phone` | Text for screen readers only, everywhere or on a phone; what is there on one size only |
| `.bare` | A field without a frame, because the part around it has one |
| `.inbox` on `.with-side`: `.inbox-l`, `.inbox-r`, `.inbox-d` | A list by days (`.day-h`) and beside it the one that is open; on a phone one of the two (`.one`) |
| `.cell` in a `.tbl` | A field that looks like the text of the table until somebody goes there |
| `.choice` | A choice with a title and a line that explains it |

A `button` and an `a` start without any look, so a new one needs a class or a rule. A link inside a text is underlined by itself. The CSS has a size that
it should keep: before a new rule look for the part that does it, and move a rule to `parts.css` when a second screen needs it.

## What the colours mean

- **Red** (`--keel`, `.btn.live`, `.not-live`) is only for what visitors do not see yet and for publishing it.
- **Yellow** (`--signal`, `.count`, `<Tag kind="waits">`) is only for what waits for a person, like a new request.
- **Ink** is everything else that is main: `<Btn kind="pri">`, what is chosen, the focus. Green says that all is well.
- `<Tag>` for good and bad brings its own sign, so no arrow or triangle goes into the text.
- `<Btn kind="bad">` takes something away. It has an outline and a sign, so it is no red button for those who do not see the colour.
- A kind of content has the same colour everywhere: `<Tile kind="page">`. It is a hue (`--h`); how light and how strong it is follows from the theme. People are round, assistants are square: `<Face who={…}>`.

Saving changes the draft. Only `publish` changes what visitors see, and only the panel of changes calls it: `openPanel(true, 'entry:<id>')` opens it with that change on top.
Selling is the exception: products, versions, discount codes, orders and the switch for refunds in the settings count at once, so their forms say so, and `<TestMark>` (`ui/Shop.tsx`) stands above them while no real money moves.

## Writing texts

- Each text is a whole sentence in `en.json` and in every other language; the test `languages.test.ts` compares them. Never put two texts together to make one.
- Say what somebody gets, in words of their own trade: "Visitors see it after you publish", not "Draft saved".
- A text with a number is two texts, `key.one` and `key.other`; `t('key', { n })` picks one. Names and values go in as `{name}`. A
  language may have these forms where English has one text, and one text where English has forms.
- Several names go in as a list, `t('key', { names: [...] })`: the program writes "A, B and C" or 「A、B」. Beside a label `rowOf` writes them without "and".
- A sentence about who did something has a text for a name, one for "you" and one for nobody (`useSaid`).
- Names of days and languages come from the browser, small in many languages: `upper` at the start of a row.
- Dates, hours, numbers and money come from `useSiteFmt()`, in the time zone and currency of the site.
- `who` gives the name of whoever did something. "You" is only for the account that is signed in.

## Before it is done

- [ ] 390 and 1440 wide, light and dark: nothing is cut off, nothing scrolls sideways.
- [ ] With texts 40 % longer than the English ones, and with a tall script like Hindi: lines may wrap, so no height is fixed around a text.
- [ ] By keyboard alone: everything can be reached, the focus shows, Esc closes what is open.
- [ ] Empty, with one record, with 200, with a very long name, and without a picture.
- [ ] For somebody who may only read, and for somebody who may only write texts.
- [ ] CSS says `inline-start` and `inline-end`, not left and right. No colour outside `tokens.css`.
