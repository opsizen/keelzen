import { call, slotLines, type Topic } from './topic.js';

const calls = [
  call('products_set', { id: 'checklist', name: 'Bike check list', currency: 'USD', price: 1900, launch: { price: 900, places: 50 } }),
  call('pages_create', { id: 'checklist', slug: 'checklist', title: 'Bike check list' }),
  call('sections_create', { id: 'checklist-buy', page: 'checklist', html: "<section class='kz-section'><div class='kz-container narrow kz-stack'><h1>Bike check list</h1><p>Twenty checks before a long ride, as a PDF to print.</p><kz-slot name='product' of='checklist'></kz-slot></div></section>" }),
];

export const sell: Topic = {
  id: 'sell',
  title: 'Sell with PayPal',
  before: 'sell something or look after orders',
  text: () => `A visitor buys one product, once, and pays with PayPal. The price is the total: no cart, no stock, no tax calculation. After the payment
the buyer reads that it is paid; **what was bought is sent by the owner**, who sees order and email in \`orders_list\`. Say so to the owner.

${slotLines('sell')}

\`\`\`
${calls.join('\n')}
\`\`\`
**Prices are live at once.** \`products_set\` (scope \`publish\`) waits for no publish, and \`undo\`, \`rollback\` and \`history_restore\` do not touch
products or orders: agree on every price with the owner before the call. The texts around the slot are normal content, with draft and
publish.
- Amounts are whole numbers of the smallest unit: 1900 is 19.00 USD, but 1900 yen. PayPal takes 24 currencies; for another one, like VND, the
  error lists them.
- \`launch\`: a lower price for the first buyers. A place is kept for 30 minutes while somebody pays, then the next one can have it. When all are
  sold the pages show the normal price by themselves. A refund does not give a place back; raise \`places\` for that. \`launch: null\` ends it.
- \`products_get\` has \`todo\`: what is missing before visitors can buy. Follow it.

**PayPal** takes an admin token. Without one, give the owner the page docs/sell.md of Keelzen.
1. The owner makes an app in the developer dashboard of PayPal, under Apps & Credentials, first for Sandbox. Never ask for the secret in a chat that
   others read; it is never returned.
2. \`paypal_set\` with \`mode\`: \`"sandbox"\`, \`clientId\` and \`secret\`. PayPal is asked at once whether they are right.
3. \`products_set\` with \`onSale: true\`. Put the page in the menu and publish.
4. **Try it.** In sandbox mode visitors of the domain see the price without a button, because a test account would get the product for nothing.
   \`paypal_get\` has an address in \`test\` for whoever tries it; it works for 24 hours. The order appears in \`orders_list\` with \`test: true\`.
5. **Go live** when the owner says so: \`paypal_set\` with \`mode\`: \`"live"\` and the live app. It needs the domain (\`site_domains_add\`). Launch places
   that tests took do not count.

**Orders.** \`paid\` means that Keelzen itself read at PayPal that this very amount was taken. Nothing else is: a return page, a mail or a
screenshot of a buyer is no proof. Send nothing for the others:
- \`open\`: at PayPal, not paid; it is asked about by itself for three days. \`pending\`: PayPal holds the money back; wait.
- \`refused\`, \`expired\`, \`launch_over\` (the last place was gone): no money was taken.
- \`review\`: PayPal says something else than the order. \`lastError\` says what; the owner looks at it in the PayPal account.
- \`refunded\`: the money went back. Refunds are made at PayPal, not here.

\`orders_check\` asks PayPal about one order now. The email of a buyer is private: do not write it on a page or in a message to others.

A static export has the normal price and no button, because it has no server.
`,
};
