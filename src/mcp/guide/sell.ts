import { call, slotLines, type Topic } from './topic.js';

const calls = [
  call('products_set', { id: 'checklist', name: 'Bike check list', currency: 'USD', price: 1900, launch: { price: 900, places: 50 } }),
  call('products_versions_upload', { product: 'checklist', version: '1.0', file: 'checklist.txt', index: 0, data: 'MS4gQnJha2VzCg==', done: true }),
  call('products_versions_set', { product: 'checklist', version: '1.0', notes: '- Twenty checks before a long ride' }),
  call('products_versions_release', { product: 'checklist', version: '1.0', notify: false }),
  call('pages_create', { id: 'checklist', slug: 'checklist', title: 'Bike check list' }),
  call('sections_create', { id: 'checklist-buy', page: 'checklist', html: "<section class='kz-section'><div class='kz-container narrow kz-stack'><h1>Bike check list</h1><p>Twenty checks before a long ride.</p><kz-slot name='product' of='checklist'></kz-slot></div></section>" }),
];

export const sell: Topic = {
  id: 'sell',
  title: 'Sell with PayPal',
  before: 'sell something or look after orders',
  text: () => `A visitor buys one product, once, pays with PayPal and downloads its files. The price is the total: no cart, no stock, no tax. After
the payment the buyer gets a private page with receipt and download, and its link by email. The receipt is no tax invoice: tell the owner.
These pages have the published tokens and logo, not the site CSS.

${slotLines('sell')}

\`\`\`
${calls.join('\n')}
\`\`\`
**Prices are live at once.** \`products_set\` (scope \`publish\`) waits for no publish, and \`undo\`, \`rollback\` and \`history_restore\` do not touch
products or orders: agree on every price with the owner first. The page itself waits for a publish.
- Amounts are whole numbers of the smallest unit: 1900 is 19.00 USD, but 1900 yen.
- \`launch\`: a lower price for the first buyers. A refund gives no place back: raise \`places\`. \`launch: null\` ends it.
- \`discounts_create\`: a code for \`percent\` or \`amount\` less, and its link. **Ask the owner before 100 percent.** Never put a code on a page or into an
  answer to a visitor.
- \`products_get\` has \`todo\`: what is missing before visitors can buy.

**What buyers can read.** Ask the owner for the contact (\`business.email\`, else the phone) and the pages with privacy policy and terms.
Never invent terms. \`site_update\` with \`legal\`: \`{"privacy":"<page id>","terms":"<page id>"}\` links both at the checkout and on the
order, after a publish. \`buyerInfo\` in \`products_get\` has null for what is missing.

**Files** belong to a version: one to five, up to 500 MB each. They have no public address.
- \`products_versions_upload\` as above, in parts of at most 4 MB; each answer names the \`next\` one. A large file on the owner's computer goes up in the admin,
  under Products. One on the internet: \`products_versions_fetch\` with \`url\`, again while \`done\` is false.
- A released version keeps its files: a change is a new version. New buyers get all released ones, earlier buyers those until their \`updateMonths\` end.
  \`products_versions_withdraw\` takes one back.
- **Ask the owner before a notice.** \`notify: true\` writes to every buyer who has a right to the version: say how many first, \`emails.next\` in
  \`products_versions_list\`.
- \`show="versions"\` on the slot lists versions and notes for everybody.

**PayPal** takes an admin token. Without one, the owner does it in the admin.
1. The owner makes an app in PayPal's developer dashboard, under Apps & Credentials, first for Sandbox. Never ask for the secret in a chat that
   others read; it is never returned.
2. \`paypal_set\` with \`mode\`: \`"sandbox"\`, \`clientId\` and \`secret\`.
3. \`products_set\` with \`onSale: true\`; it needs a released version. Put the page in the menu and publish.
4. **Try it.** In sandbox mode visitors of the domain see no button. \`paypal_get\` has an address in \`test\` that works for 24 hours. Its order has \`test: true\`.
5. **Go live** when the owner says so. Email must reach buyers first: \`notifications_set\` with \`resend\`, or with \`cloudflare\` and
   \`anyRecipient: true\` when the owner has the Workers Paid plan. Then \`paypal_set\` with \`mode\`: \`"live"\` and the live app. It needs the domain (\`site_domains_add\`).

**Orders.** \`paid\`: Keelzen itself read at PayPal that this amount was taken. A screenshot is no proof. The others open no file:
- \`open\`: at PayPal, not paid. \`pending\`: PayPal holds the money back; wait.
- \`refused\`, \`expired\`, \`launch_over\` (the last place or the code was gone): no money was taken.
- \`review\`: PayPal says something else, as in \`lastError\`; the owner looks there.
- \`refunded\`: the money went back. The buyer keeps what was released before.

After the months the buyer's page offers a renewal at \`renewalPrice\` (\`null\`: the price); the link stays. To try one, give a
test order an \`updatesUntil\` that is over.

**Ask the owner before a refund**, with number, buyer and total: \`orders_refund\` sends the whole amount back for good.
If the owner wants none, \`shop_set\` with \`refunds: false\` tells buyers at once that all sales are final, and real orders are refused with
\`refunds_off\`. \`refundable\` in \`orders_get\` says what works.
\`refund.status\` \`under_way\`: PayPal has not confirmed it; wait. \`orders_add\` is for a buyer who paid in another way, when the owner says that the money
is there. \`orders_update\` corrects an address or gives longer updates; \`orders_delete\` takes only tests.

\`orders_check\` asks PayPal now. \`orders_get\` says whether the emails went out; \`orders_resend\` sends the link again, \`newLink: true\` another one. \`orders_export\`: a CSV for the accounting. The link is as good as the file, so no command returns it. The email of a buyer is private: never pass it on.

A static export has the normal price and no button.
`,
};
