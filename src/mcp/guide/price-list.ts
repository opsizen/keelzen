import { call, type Topic } from './topic.js';

const types = [
  call('types_set', { id: 'price-group', def: { name: 'Price group', fields: [] } }),
  call('types_set', { id: 'price', def: { name: 'Price', fields: [{ name: 'groups', label: 'Groups', type: 'ref', to: 'price-group', many: true }, { name: 'price', label: 'Price', type: 'money' }, { name: 'note', label: 'Note', type: 'text' }] } }),
];
const prices = [
  ...['Tires', 'Brakes'].map((title) => call('entries_create', { type: 'price-group', title })),
  call('entries_create', { type: 'price', title: 'Same-day service', fields: { groups: ['tires', 'brakes'], price: 15 } }),
];

export const priceList: Topic = {
  id: 'price-list',
  title: 'Price list',
  before: 'put many prices on a site, like a menu or the list of a salon',
  text: () => `One entry per row, no table typed into a section. A change is then one \`entries_update\`.
\`\`\`
${[...types, ...prices].join('\n')}
\`\`\`
- Each price stands once, also that of an extra in several places: its \`groups\` name them all.
- \`price\` is a number, shown in the site currency; "from" or "per wheel" goes into \`note\`. \`batch\` sends many rows at once.
- One list per group: \`<kz-slot name="list" of="price" where="groups=tires" desc="note"></kz-slot>\`.
- Rows no longer offered: \`"status":"draft"\`, not deleted. \`preview_render {"path":"/services","asVisitor":true}\` leaves drafts out.
`,
};
