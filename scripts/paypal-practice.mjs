// npm run paypal:practice [-- --port 4010] — a small stand-in for PayPal on this computer, to try selling without an account (docs/sell.md). It answers the
// calls that Keelzen makes (src/core/paypal.ts) like PayPal does, and where PayPal shows its payment page, this shows four buttons: pay, cancel, refused, pending.
// Its own page, "/", stands for the account of the seller: it lists the payments, and sends the money of one back, or a part of it.
// Start Keelzen with KEELZEN_PAYPAL_URL set to its address. It keeps everything in memory, forgets it when it ends, and moves no money.
// The tests use the same server, and `tamper` to have it say something else than the truth.
import http from 'node:http';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

export const PORT = 4010;

/** Whether an address can be that of this server: http, on this computer, without a path. The same rule as practiceOrigin in src/core/paypal.ts. */
export function onThisComputer(url) {
  try {
    const u = new URL(url);
    return u.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(u.hostname) && !u.username && !u.password && u.pathname === '/' && !u.search && !u.hash;
  } catch {
    return false;
  }
}

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const id = () => crypto.randomBytes(12).toString('hex').toUpperCase().slice(0, 17);
const read = (req) => new Promise((resolve, reject) => {
  let text = '';
  req.setEncoding('utf8').on('data', (part) => { text += part; }).on('end', () => resolve(text)).on('error', reject);
});
const page = (title, body) => `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title>
<style>body{font:16px/1.6 system-ui,sans-serif;max-width:32rem;margin:3rem auto;padding:0 1rem}button{display:block;width:100%;margin:.6rem 0;padding:.7rem;font:inherit;cursor:pointer}strong{font-size:1.5rem}</style>
<h1>${title}</h1>${body}</html>`;

/**
 * Starts it on 127.0.0.1. `port` 0: any free one. The answer: `url`, `stop()`, `orders` by the id at PayPal, `calls` (each "METHOD /path"), `webhooks`, `choose(order, how)`, which does
 * what a click on the page does, `refund(order, value)`, which sends the money back at PayPal, or only a part like "10.00", `tamper`, a function
 * that gets each order before it is sent and may change it, and `noRefund`, the name of the reason for which it refuses a refund that Keelzen asks for.
 */
export async function startPractice({ port = 0 } = {}) {
  const orders = new Map(), done = new Map(), calls = [], webhooks = [], tokens = new Set();
  const self = { orders, calls, webhooks, tamper: undefined, noRefund: undefined };

  /** What the buyer did: the address where the browser goes on. */
  const choose = (order, how) => {
    if (how !== 'cancel') Object.assign(order, { status: 'APPROVED', how });
    const to = new URL(how === 'cancel' ? order.cancel : order.back);
    to.searchParams.set('token', order.id);
    if (how !== 'cancel') to.searchParams.set('PayerID', 'PRACTICEBUYER');
    return to.href;
  };
  const shown = (order) => {
    const { how: _, back: _b, cancel: _c, ...out } = structuredClone(order);
    return self.tamper?.(out) ?? out;
  };
  const refuse = (status, name, issue, description) => ({ status, body: { name, message: description, debug_id: 'practice', details: [{ issue, description }] } });

  const create = (body, base) => {
    const [unit] = body.purchase_units ?? [], where = body.payment_source?.paypal?.experience_context ?? {};
    if (body.intent !== 'CAPTURE' || !unit?.amount?.value || !where.return_url || !where.cancel_url) return refuse(422, 'UNPROCESSABLE_ENTITY', 'MISSING_REQUIRED_PARAMETER', 'A required field is missing.');
    if ([...orders.values()].some((o) => o.purchase_units[0].invoice_id === unit.invoice_id && o.purchase_units[0].payments)) return refuse(422, 'UNPROCESSABLE_ENTITY', 'DUPLICATE_INVOICE_ID', 'This invoice was paid already.');
    const order = { id: id(), intent: 'CAPTURE', status: 'PAYER_ACTION_REQUIRED', purchase_units: [{ reference_id: 'default', ...unit }], back: where.return_url, cancel: where.cancel_url };
    order.links = [{ rel: 'self', method: 'GET', href: `${base}/v2/checkout/orders/${order.id}` }, { rel: 'payer-action', method: 'GET', href: `${base}/checkoutnow?token=${order.id}` }];
    orders.set(order.id, order);
    return { status: 201, body: shown(order) };
  };
  const capture = (order) => {
    const [unit] = order.purchase_units;
    if (unit.payments) return refuse(422, 'UNPROCESSABLE_ENTITY', 'ORDER_ALREADY_CAPTURED', 'Order already captured.');
    if (order.status !== 'APPROVED') return refuse(422, 'UNPROCESSABLE_ENTITY', 'ORDER_NOT_APPROVED', 'Payer has not yet approved the order for payment.');
    if (order.how === 'refused') { order.status = 'PAYER_ACTION_REQUIRED'; return refuse(422, 'UNPROCESSABLE_ENTITY', 'INSTRUMENT_DECLINED', 'The instrument presented was declined by the processor or bank.'); }
    const pending = order.how === 'pending';
    unit.payments = { captures: [{ id: id(), status: pending ? 'PENDING' : 'COMPLETED', ...(pending ? { status_details: { reason: 'PENDING_REVIEW' } } : {}), amount: { ...unit.amount }, custom_id: unit.custom_id, invoice_id: unit.invoice_id, final_capture: true }] };
    order.status = 'COMPLETED';
    return { status: 201, body: shown(order) };
  };

  /** The money goes back, all that is left of it or a part. */
  const refund = (order, value) => {
    const [unit] = order.purchase_units, c = unit.payments?.captures[0], digits = c?.amount.value.split('.')[1]?.length ?? 0, back = (unit.payments?.refunds ?? []).reduce((n, r) => n + Number(r.amount.value), 0), left = c ? Number(c.amount.value) - back : 0;
    if (c?.status === 'REFUNDED') return refuse(422, 'UNPROCESSABLE_ENTITY', 'CAPTURE_FULLY_REFUNDED', 'The capture has already been fully refunded.');
    if (!['COMPLETED', 'PARTIALLY_REFUNDED'].includes(c?.status)) return refuse(422, 'UNPROCESSABLE_ENTITY', 'REFUND_NOT_ALLOWED', 'This payment cannot be refunded in its current state.');
    if (Number(value ?? left) > left) return refuse(422, 'UNPROCESSABLE_ENTITY', 'REFUND_AMOUNT_EXCEEDED', 'The refund amount must be less than or equal to the capture amount that has not yet been refunded.');
    const made = { id: id(), status: 'COMPLETED', amount: { value: Number(value ?? left).toFixed(digits), currency_code: c.amount.currency_code }, create_time: new Date().toISOString(), links: [{ rel: 'up', method: 'GET', href: `/v2/payments/captures/${c.id}` }] };
    (unit.payments.refunds ??= []).push(made);
    c.status = back + Number(made.amount.value) >= Number(c.amount.value) ? 'REFUNDED' : 'PARTIALLY_REFUNDED';
    delete c.status_details;
    return { status: 201, body: made };
  };

  const api = async (req, url) => {
    const text = await read(req);
    if (url.pathname === '/v1/oauth2/token') {
      if (!/^Basic /.test(req.headers.authorization ?? '')) return { status: 401, body: { error: 'invalid_client', error_description: 'Client Authentication failed' } };
      const token = `practice-${crypto.randomBytes(12).toString('hex')}`;
      tokens.add(token);
      return { status: 200, body: { access_token: token, token_type: 'Bearer', expires_in: 32400 } };
    }
    if (!tokens.has(/^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1])) return { status: 401, body: { error: 'invalid_token', error_description: 'Token signature verification failed' } };
    // A repeated call with the same id gets the same answer, and nothing happens twice.
    const key = req.method === 'POST' && req.headers['paypal-request-id'] ? `${url.pathname} ${req.headers['paypal-request-id']}` : undefined;
    if (key && done.has(key)) return done.get(key);
    let body = {};
    try { body = text ? JSON.parse(text) : {}; } catch { return refuse(400, 'INVALID_REQUEST', 'MALFORMED_REQUEST_JSON', 'The request JSON is not well formed.'); }
    const paid = /^\/v2\/payments\/captures\/([^/]+)\/refund$/.exec(url.pathname)?.[1], payment = paid && [...orders.values()].find((o) => o.purchase_units[0].payments?.captures[0].id === paid);
    const [, order, step] = /^\/v2\/checkout\/orders\/([^/]+)(\/capture)?$/.exec(url.pathname) ?? [], found = orders.get(order);
    const answer = payment && req.method === 'POST' ? (self.noRefund ? refuse(422, 'UNPROCESSABLE_ENTITY', self.noRefund, 'The refund was refused.') : refund(payment, body.amount?.value)) : url.pathname === '/v2/checkout/orders' && req.method === 'POST' ? create(body, `http://${req.headers.host}`)
      : url.pathname === '/v1/notifications/webhooks' && req.method === 'GET' ? { status: 200, body: { webhooks } }
        : url.pathname === '/v1/notifications/webhooks' ? (webhooks.push({ id: id(), url: body.url, event_types: body.event_types }), { status: 201, body: webhooks.at(-1) })
          : !found ? refuse(404, 'RESOURCE_NOT_FOUND', 'INVALID_RESOURCE_ID', 'Specified resource ID does not exist.')
            : step && req.method === 'POST' ? capture(found) : { status: 200, body: shown(found) };
    if (key) done.set(key, answer);
    return answer;
  };

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const html = (status, body) => res.writeHead(status, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }).end(body);
    try {
      if (url.pathname === '/') {
        if (req.method === 'POST') {
          const params = new URLSearchParams(await read(req)), order = orders.get(params.get('token')), whole = params.get('how') === 'all', amount = order?.purchase_units[0].payments?.captures[0].amount.value;
          if (amount) refund(order, whole ? undefined : (Number(amount) / 10).toFixed(amount.split('.')[1]?.length ?? 0));
          return res.writeHead(303, { location: '/' }).end();
        }
        const paid = [...orders.values()].filter((o) => o.purchase_units[0].payments).map((o) => {
          const [unit] = o.purchase_units, [c] = unit.payments.captures;
          return `<h2>${esc(unit.description ?? '')}</h2><p>${esc(c.amount.value)} ${esc(c.amount.currency_code)}, ${esc(c.status)}</p>${['COMPLETED', 'PARTIALLY_REFUNDED'].includes(c.status) ? `<form method="post" action="/"><input type="hidden" name="token" value="${esc(o.id)}"><button name="how" value="all">Send the money back</button><button name="how" value="part">Send a tenth of it back</button></form>` : ''}`;
        });
        return html(200, page('Practice PayPal', `<p>This stands in for PayPal on this computer. Start Keelzen with <code>KEELZEN_PAYPAL_URL</code> set to this address, and buy something on your website.</p>${paid.length ? `<p>These payments are in the account of the seller:</p>${paid.join('')}` : ''}`));
      }
      if (url.pathname === '/checkoutnow') {
        const params = req.method === 'POST' ? new URLSearchParams(await read(req)) : url.searchParams, order = orders.get(params.get('token')), how = params.get('how');
        if (!order) return html(404, page('Practice PayPal', '<p>There is no such payment. The practice PayPal forgets all of them when it is started again.</p>'));
        if (req.method === 'POST' && ['pay', 'cancel', 'refused', 'pending'].includes(how)) return res.writeHead(303, { location: choose(order, how) }).end();
        const [unit] = order.purchase_units, button = (value, text) => `<button name="how" value="${value}">${text}</button>`;
        return html(200, page('Practice PayPal', `<p>${esc(unit.description ?? '')}<br><strong>${esc(unit.amount.value)} ${esc(unit.amount.currency_code)}</strong></p><p>No real money moves here. What should the buyer do?</p>
<form method="post" action="/checkoutnow"><input type="hidden" name="token" value="${esc(order.id)}">${button('pay', 'Pay')}${button('cancel', 'Cancel and go back')}${button('refused', 'Pay, and PayPal refuses it')}${button('pending', 'Pay, and PayPal holds it back')}</form>`));
      }
      calls.push(`${req.method} ${url.pathname}`);
      const { status, body } = await api(req, url);
      res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
    } catch (e) {
      res.writeHead(500, { 'content-type': 'application/json' }).end(JSON.stringify({ name: 'INTERNAL_SERVER_ERROR', message: String(e) }));
    }
  });
  await new Promise((resolve, reject) => { server.once('error', reject).listen(port, '127.0.0.1', resolve); });
  self.url = `http://127.0.0.1:${server.address().port}`;
  self.choose = choose;
  /** What a seller does at PayPal: the held payment comes through, or the money goes back. */
  self.finish = (order, status = 'COMPLETED') => { const [c] = order.purchase_units[0].payments.captures; c.status = status; delete c.status_details; };
  self.refund = refund;
  self.stop = () => new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); });
  return self;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  // PowerShell drops the "--" of "npm run paypal:practice -- --port 4011", and the port then arrives as a bare number.
  const { values, positionals } = parseArgs({ strict: false, allowPositionals: true, options: { port: { type: 'string' } } }), port = Number(values.port ?? positionals[0] ?? PORT);
  const { url } = await startPractice({ port }).catch((e) => {
    if (e.code !== 'EADDRINUSE') throw e;
    console.error(`paypal-practice: port ${port} is already in use. Choose another one: npm run paypal:practice -- --port ${port + 1}`);
    process.exit(1);
  });
  console.log(`\nThe practice PayPal runs on ${url}. It moves no money. Leave it running, and start Keelzen in another terminal:\n
  PowerShell    $env:KEELZEN_PAYPAL_URL="${url}"; npm start
  other shells  KEELZEN_PAYPAL_URL=${url} npm start\n`);
}
