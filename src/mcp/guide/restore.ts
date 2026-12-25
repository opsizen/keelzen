import type { Topic } from './topic.js';

export const restore: Topic = {
  id: 'restore',
  title: 'Taking back more than your last commands',
  before: 'take back an older change, the live version or the whole draft',
  text: () => `Look first: \`revisions_list {"since":"live"}\` says what changed since the last publish and who did it, and
\`preview_render {"path":"/","as":"live"}\` shows what visitors see now.

Take the smallest tool that does it. The first and the last change the draft only: publish afterwards.

- \`revisions_revert\` with an \`id\` from \`revisions_list\`: one record of any change, also old, somebody else's, or an undo. A deleted page
  comes back with its sections. It refuses when the record was changed again later; \`"force":true\` loses those later changes, so ask first.
  With others at work send it in a \`batch\` with \`ifUnchanged\`: then it loses only what you have read, and with \`undoes\` it does
  nothing when more would change with it, like another page that uses what goes away, or when one of them cannot be taken back. \`uses\`
  of \`revisions_get\` says what.
  With \`goes\`, like \`["section:home-hero"]\`, a delete in \`ops\` waits the same way until you know who else loses it.
- \`rollback {"snapshot":2}\` (numbers: \`history_list\`): the live site shows something wrong and must be right at once. Take the mistake
  out of the draft too, or the next publish brings it back.
- \`history_restore {"snapshot":2}\`: the whole draft back to a snapshot. It drops everybody's edits since, but keeps pages and entries with
  status draft, the entries they name, the notification settings and who gets the leads. The answer lists what it kept, moved and removed.
`,
};
