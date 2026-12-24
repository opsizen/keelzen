import { call, type Topic } from './topic.js';

const street = '12 Example Street';

const calls = {
  script: call('scripts_set', {
    id: 'copy-text', description: 'A button that copies the text beside it',
    code: "customElements.define('copy-text', class extends HTMLElement {\n  connectedCallback() {\n    if (this.querySelector('button')) return;\n    const text = this.textContent.trim(), button = document.createElement('button');\n    button.type = 'button';\n    button.className = 'kz-btn ghost';\n    button.textContent = this.getAttribute('label') || 'Copy';\n    button.addEventListener('click', () => navigator.clipboard.writeText(text));\n    this.append(' ', button);\n  }\n});",
  }),
  section: call('sections_create', { page: 'contact', html: `<section class='kz-section'><div class='kz-container'><p><copy-text label='Copy the address'>${street}</copy-text></p></div></section>` }),
};

/** The whole story for people is docs/fonts-and-scripts.md. */
export const fontsScripts: Topic = {
  id: 'fonts-scripts', title: 'Fonts and scripts of the site', before: 'use a font that is not built in, or something on a page needs a script',
  text: () => `### A font of the site

The built-in fonts have latin letters. For the typeface of the brand, or another alphabet, the site gets its own WOFF2 files:

1. \`fonts_upload\`, one call per file, with \`family\` (an id, like \`brand-sans\`), \`url\` or \`data\` (base64), and \`license\` when the file does not name one.
   Files with one \`family\` belong together: weights, italic, parts of the alphabet (latin, latin-ext, vietnamese). Prefer variable fonts: one file has all weights.
   Weight, style, characters and sizes are read from the file. Only use fonts that the owner may use on a website.
2. Choose it like a built-in one: \`tokens_update\` with \`fonts.heading.family\` and \`fonts.body.family\`. \`fonts_list\` has all ids.
3. Look at the preview, also at accents and other languages. A page loads only the files that its text needs, from the site itself, and the text does not jump.

Two families are enough. A family that is not used any more: \`fonts_delete\`.

### A script of the site

Sections never hold scripts, and most sites need none: menus, forms, tabs, accordions, lists and booking limits work without one. A script is right for
what only a program can do: a logo that moves, a calculator, a configurator. It is wrong for text, prices, links, layout and anything a class does, and
code of other companies (chat, tracking) does not load at all.

Only a key with the scope \`admin\` sets, reads or deletes one, because it runs in the browser of every visitor. With less, write what it should do and
ask the owner; \`scripts_list\` shows which there are.

- One plain file up to 100 KB, no \`import\` or \`export\`, nothing from other servers, no \`eval\`. It defines elements whose names have a hyphen:

  \`${calls.script}\`
- Then use the element in a section, with plain attributes. What is written between its tags is there without the script, for search engines and when
  the script fails: every page has to be readable like that.

  \`${calls.section}\`
- As the logo of the header: \`site_update\` with \`logo\` \`{"src":"/media/logo.svg","element":"my-logo"}\`. The picture stands inside the element, is seen
  without the script and keeps the room, so draw in its shape.
- It loads only on pages that have one of its elements. \`everywhere: true\`, or a script without elements, is for every page. When the code computes the
  names of its elements, name them in \`elements\`.
- Reserve the room of what it draws in the stylesheet (\`theme_setCss\`: height, \`aspect-ratio\`), so nothing moves when it starts. Stop motion for
  \`prefers-reduced-motion\`.
- People who edit sections choose the attributes: treat them as text, never as HTML or an address to load code from.
- \`validate\` names elements that no script defines (\`element_undefined\`).

Scripts are part of the draft: check in the preview, then publish. The preview page has an origin of its own, so \`localStorage\` and cookies are refused
there; catch that. \`undo\` and \`revisions_revert\` of a script need \`admin\`. After a \`rollback\` or \`history_restore\` with another key the scripts stay as
they are, and \`scriptsKept\` names those that differ in that version.`,
};
