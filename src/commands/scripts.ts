// Scripts of a site (core/scripts.ts). Setting, reading and deleting one is for admins; every other token sees which there are.
import { z } from 'zod';
import { define, o } from './registry.js';
import { fail } from '../core/errors.js';
import { idStr } from '../core/schema.js';
import { loadPublished } from '../core/publish.js';
import { MAX_SCRIPTS, MAX_SCRIPT_BYTES, definedElements, elementName, scriptBytes, scriptHash, scriptUrl, scriptWarnings, type SiteScript } from '../core/scripts.js';
import type { Site } from '../core/site.js';

/** What everybody may know about a script: not its code. `live`: the published site has exactly this version. */
function scriptView(site: Site, id: string, s: SiteScript) {
  const last = site.db.get<{ at: string; actor: string }>("SELECT at, actor FROM later_revisions WHERE entity='script' AND entity_id=? ORDER BY id DESC LIMIT 1", id);
  const live = loadPublished(site)?.scripts.get(id);
  return { id, elements: s.elements, everywhere: !!s.everywhere || !s.elements.length, ...(s.description ? { description: s.description } : {}), bytes: scriptBytes(s.code), by: last?.actor, at: last?.at, live: !!live && scriptHash(live) === scriptHash(s) };
}

define({
  name: 'scripts.list', title: 'List the scripts of the site', scope: 'read',
  description: 'The scripts that belong to the site: id, the custom elements each one defines, whether it is on every page, size, who set it last and when, and whether that version is live. Only an admin reads the code (scripts.get) or changes one (scripts.set, scripts.delete).',
  input: o({}),
  run: (ctx) => ({ scripts: [...ctx.site.scripts()].map(([id, s]) => scriptView(ctx.site, id, s)) }),
});

define({
  name: 'scripts.get', title: 'Read a script', scope: 'admin',
  input: o({ id: idStr }),
  example: { id: 'my-logo' },
  run(ctx, input) {
    const s = ctx.site.scripts().get(input.id) ?? fail('script_not_found', `No script "${input.id}".`, 'List them with scripts.list.', 'id');
    return { ...scriptView(ctx.site, input.id, s), url: scriptUrl(input.id, s), code: s.code };
  },
});

define({
  name: 'scripts.set', title: 'Create or replace a script', scope: 'admin', write: true, atomic: true,
  description: `One JavaScript file that belongs to the site: it defines custom elements that sections can use (<my-logo></my-logo>) and that can be the logo of the header (site.update, logo.element), or gives pages a behaviour. It runs in the browser of every visitor, with the rights of the site, so read the code first and set only what the owner wants. Up to ${MAX_SCRIPT_BYTES / 1000} KB, one plain file without import or export. It loads with defer from the site itself, on the pages that use one of its elements; without elements, or with everywhere:true, on every page. elements is read from the code when that says customElements.define("my-logo", …); name them yourself when the code computes the names. The content policy stays: no code from other servers, no eval. Pages must be readable without it. Part of the draft: preview it, then publish.`,
  input: o({
    id: idStr, code: z.string().min(1),
    elements: z.array(z.string()).max(20).optional().describe('Custom elements that the code defines, for example ["my-logo"].'),
    everywhere: z.boolean().default(false).describe('Load it on every page, not only where one of its elements is.'),
    description: z.string().max(300).optional().describe('What it does, for the people who look after the site.'),
  }),
  example: { id: 'my-logo', code: 'customElements.define("my-logo", class extends HTMLElement { connectedCallback() { this.classList.add("is-live"); } });', description: 'Logo that moves' },
  run(ctx, input) {
    const { site, actor } = ctx;
    const bytes = scriptBytes(input.code);
    if (bytes > MAX_SCRIPT_BYTES) fail('too_large', `The script is ${bytes} bytes; the limit is ${MAX_SCRIPT_BYTES} bytes.`, 'Make it smaller: minify it, and leave out libraries that it does not need.', 'code', { max: MAX_SCRIPT_BYTES });
    const others = site.scripts();
    const isNew = !others.delete(input.id);
    if (isNew && others.size >= MAX_SCRIPTS) fail('too_many_scripts', `A site can have up to ${MAX_SCRIPTS} scripts.`, 'Delete one that is not used (scripts.delete), or put two into one file.', 'id');
    const found = definedElements(input.code);
    const elements = [...new Set(input.elements ?? found.names)];
    if (!input.elements && !elements.length && found.computed) fail('elements_missing', 'The code defines custom elements, but their names are only known when it runs.', 'Name them: "elements": ["my-logo"].', 'elements');
    for (const name of elements) {
      if (!elementName(name)) fail('bad_element_name', `"${name}" cannot be the name of a custom element of a site.`, 'Use lowercase letters, digits and hyphens with at least one hyphen, like "my-logo"; kz-… belongs to Keelzen.', 'elements');
      const owner = [...others].find(([, s]) => s.elements.includes(name))?.[0];
      if (owner) fail('element_taken', `The script "${owner}" defines <${name}> already, and a page can define an element once.`, `Use another name, or delete that script first: scripts.delete {"id":"${owner}"}.`, 'elements', { script: owner, element: name });
    }
    const def: SiteScript = { code: input.code, elements, ...(input.everywhere ? { everywhere: true } : {}), ...(input.description ? { description: input.description } : {}) };
    site.putScript(actor, input.id, def);
    const warnings = scriptWarnings(input.code, ctx.platform.ports.jsFault);
    const unnamed = found.names.filter((name) => !elements.includes(name));
    if (unnamed.length) warnings.push(`The code also defines ${unnamed.map((n) => `<${n}>`).join(', ')}, which elements does not name: a page that has only that element does not load the script.`);
    return { ...scriptView(site, input.id, def), created: isNew, url: scriptUrl(input.id, def), ...(warnings.length ? { warnings } : {}) };
  },
});

define({
  name: 'scripts.delete', title: 'Delete a script', scope: 'admin', write: true, atomic: true,
  description: 'Takes the script out of the draft; the live site loses it at the next publish. Its elements in sections then show only what is written between their tags (validate names them).',
  input: o({ id: idStr }),
  example: { id: 'my-logo' },
  run(ctx, input) {
    if (!ctx.site.scripts().has(input.id)) fail('script_not_found', `No script "${input.id}".`, 'List them with scripts.list.', 'id');
    ctx.site.deleteScript(ctx.actor, input.id);
    return { deleted: input.id };
  },
});
