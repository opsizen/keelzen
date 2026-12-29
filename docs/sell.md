# Sell with PayPal

A page of your website shows a product with its price and a button. The visitor enters an email address, pays at PayPal and comes back to a page
that says it is paid, with a receipt and the download. The same private link goes to the buyer by email. The order is in your list of orders, and an email
tells you about it. What you sell is files: a theme, a guide, a program.

A visitor buys one product at a time, once. The price that you set is the total: Keelzen adds no tax and no shipping, and has no cart and no
stock.

1. [Try it without an account](#try-it-without-an-account)
2. [Connect PayPal and try its sandbox](#connect-paypal-and-try-its-sandbox)
3. [Go live](#go-live)
4. [Products and prices](#products-and-prices)
5. [Versions and files](#versions-and-files)
6. [What the buyer gets](#what-the-buyer-gets)
7. [Email](#email)
8. [Orders](#orders)
9. [When something is wrong](#when-something-is-wrong)

Everything here is done with commands: your agent runs them (`products_set`, topic `sell` of the site guide), or you do, in the shell as shown.
In Windows PowerShell put the two hyphens in quotes, `npm run keelzen "--" cmd ...`.

## Try it without an account

Keelzen brings a small stand-in for PayPal that runs on your computer and moves no money. You need
[the source](../README.md#install-from-source): the ready-made package and the image for Docker do not have it. Every step works in a new
folder, with a site that you have set up as in the README. The site is called `my-site` here.

**1. Start the practice PayPal** in a terminal, and leave it running:

```sh
npm run paypal:practice
```

It prints its address, `http://127.0.0.1:4010`. Another port: `npm run paypal:practice -- --port 4011`.

**2. Start Keelzen with it**, in a second terminal. When Keelzen is running already, stop it first with Ctrl+C.

```sh
KEELZEN_PAYPAL_URL=http://127.0.0.1:4010 npm start
```

```powershell
$env:KEELZEN_PAYPAL_URL = "http://127.0.0.1:4010"; npm start
```

It says "Payments go to the practice PayPal". Set the site up now if it is new, and keep it running too.

To try it in the simulator of [Workers](workers.md#try-it-on-your-computer), use `npm run start:workers` in place of `npm start`. The address is then
`http://localhost:8787/`, and `npm run keelzen` does not reach that site: let your agent run the commands of the next steps, or send each one to
`http://localhost:8787/api/cmd/<name>` as a POST with its fields as JSON and the header `Authorization: Bearer <admin key>`.

**3. Make a product**, in a third terminal. Tell this one about the practice PayPal as well, because a product goes on sale only when there is
a PayPal. `KEELZEN_TOKEN` is the admin key that you got when you set the site up; the next step needs it.

```sh
export KEELZEN_PAYPAL_URL=http://127.0.0.1:4010
export KEELZEN_TOKEN=kz_...
npm run keelzen -- cmd products.set id=checklist "name=Bike check list" currency=USD price:=1900 --site my-site
```

```powershell
$env:KEELZEN_PAYPAL_URL = "http://127.0.0.1:4010"
$env:KEELZEN_TOKEN = "kz_..."
npm run keelzen "--" cmd products.set id=checklist "name=Bike check list" currency=USD price:=1900 --site my-site
```

`1900` is 19.00 USD: prices are whole numbers of the smallest unit.

**4. Give it a file, and put it on sale.** Take any file of yours in place of `checklist.pdf`. Buyers get it with the version that you release:

```sh
npm run product:upload -- checklist.pdf --to http://localhost:8080 --product checklist --version 1.0
npm run keelzen -- cmd products.versions.release product=checklist version=1.0 --site my-site
npm run keelzen -- cmd products.set id=checklist onSale:=true --site my-site
```

**5. Put it on a page.** Write this into a file `buy.json`:

```json
{"page":"home","id":"buy","html":"<section class=\"kz-section\"><div class=\"kz-container kz-stack\"><h2>Bike check list</h2><kz-slot name=\"product\" of=\"checklist\"></kz-slot></div></section>"}
```

Then add the section and publish. Before the first publish nobody can buy anything.

```sh
npm run keelzen -- cmd sections.create @buy.json --site my-site
npm run keelzen -- cmd publish --site my-site
```

**6. Buy it.** Open `http://localhost:8080/`, select **Buy now**, enter an address like `buyer@example.com` and select **Pay with PayPal**. The
practice PayPal asks what the buyer should do:

| Button | What you see then |
|---|---|
| Pay | "Paid. Thank you!", the receipt and the download |
| Cancel and go back | that no money was taken, and a way to start again |
| Pay, and PayPal refuses it | the same, with the advice to pay in another way |
| Pay, and PayPal holds it back | that the payment waits at PayPal and should not be made twice |

The email to the buyer and the one to you stand in the terminal of the server, because this site has no mail service yet. The link in the first one
opens the same page again.

**7. Look at the order:**

```sh
npm run keelzen -- cmd orders.list --site my-site
```

It has `"status": "paid"`, and `"test": true` because no real money is behind it. Close the browser after **Pay** instead of coming back, and
the order is paid a few minutes later all the same: Keelzen asks PayPal by itself.

The checkout with the practice PayPal opens only under names of your own computer or network, like `localhost`. The variable takes no address of another
computer; Keelzen then says so and does not start. Neither the admin nor an agent can set it.

## Connect PayPal and try its sandbox

The sandbox is PayPal's own copy for tests, with invented accounts. You need a PayPal account; to go live, a business account.

1. Start Keelzen without `KEELZEN_PAYPAL_URL`.
2. Open [developer.paypal.com/dashboard/applications](https://developer.paypal.com/dashboard/applications) and sign in. Under **Sandbox**
   create an app of the type **Merchant**. It shows a **Client ID** and a **Secret**.
3. Store both. The secret goes into a file, so that the terminal does not remember it: write this into `account.json`, and delete the file
   afterwards.

   ```json
   {"mode":"sandbox","clientId":"...","secret":"..."}
   ```

   ```sh
   npm run keelzen -- cmd paypal.set @account.json --site my-site
   ```

   Keelzen signs in at PayPal at once, and stores nothing when PayPal refuses. The secret is never shown again: not in an answer, not in the
   journal, not in a log. Only a key with the right **admin** can do this.
4. Give the product a file and put it on sale, as above. For the emails to the buyer set up a [mail service](#email) now, or choose the provider `log`.
5. Buy it. PayPal has made two test accounts for you, under **Testing Tools**, **Sandbox Accounts**: pay with the one of the type **Personal**.

**On a website with a domain visitors get no button in sandbox mode**, only the price. Anybody can have a test account at PayPal and would get your
product for nothing. For your own test `paypal.get` has an address in `test` for each product on sale. It opens the checkout for 24 hours; give it
only to people who test for you. Without a domain, on your own computer, the button is there.

PayPal leads the buyer back only to an address that you have given to the website. On the internet, also under an address of `workers.dev`, the
checkout therefore opens only after `site.domains.add` with the name that stands in the address bar.

```sh
npm run keelzen -- cmd paypal.get --site my-site
```

## Go live

1. The website has [its domain](../README.md#go-live), with https, and is published. [Email](#email) reaches buyers.
2. In the PayPal dashboard switch from **Sandbox** to **Live** and create an app there. It has a client ID and a secret of its own.
3. Store them with `paypal.set` as above, with `"mode":"live"`. It is refused while a product is on sale and email does not work. From now on visitors see the button and pay with real money.
4. `products.get id=checklist` has an empty `todo` when nothing is missing.
5. Buy the product once yourself, and send the money back in your PayPal account.

`paypal.set` also tells PayPal which address of your website it should call when something happens to a payment, and
`paypal.check` does it when you added the domain later. Nothing depends on that call: without it Keelzen asks PayPal by itself, only some
minutes later. Refunds that you make at PayPal are heard of only through it, or with `orders.check`.

`paypal.set mode=sandbox` goes back to the sandbox, `paypal.set mode=live` returns; both accounts stay stored. `"secret": null` takes one away.

## Products and prices

```json
{"id":"checklist","name":{"en":"Bike check list","de":"Fahrrad-Checkliste"},"currency":"EUR","price":1900,"launch":{"price":900,"places":50},"onSale":true}
```

- **A price counts at once**, without a publish, and no undo takes it back: PayPal charges what the product says at that moment. Whoever had the
  page open sees the new price first and is asked again. The text around it is normal content that you publish. So `products.set` needs a key with
  the right **publish**.
- **Currencies:** the 24 that [PayPal takes](https://developer.paypal.com/reference/currency-codes/). HUF, JPY and TWD have no decimals there, so
  `1900` is 1900 yen. In another currency, like VND, name the price in one of these, for example USD; the rest of your website keeps its own.
- **Launch price:** a lower price for the first buyers. The page shows it beside the normal one, with the number of places left. A place is kept
  for 30 minutes while somebody pays. Who takes longer still gets it when one is free; if not, nothing is charged, and the buyer reads the
  normal price. There are never more sales at this price than places. A refund does not give a place back; raise `places` for that.
- **Take it off sale** with `onSale:=false`. A product that has orders cannot be deleted.
- `updateMonths` (12 when you do not say it): for so many months after the payment a buyer also gets new versions. A change counts for later buyers.
- `renewalPrice` is stored for later: nothing uses it yet.

On a page, `<kz-slot name="product" of="checklist"></kz-slot>` shows price and button, and tells search engines the offer. With `show="price"` or
`show="button"` it is only that part. `show="versions"` lists the released versions with their dates and notes, for everybody to read and without a download.

A [static copy](deploy-cloudflare.md) has no server that could sell: it shows the normal price without a button, and the export says so.

## Versions and files

What you sell is a version of the product, with a label like `1.4`, notes in plain text and one to five files of any type. A file has at most 500 MB.
On Cloudflare Workers all files count toward [the storage of the installation](workers.md#limits-of-the-free-plan), 1 GB on the free plan.

These files are not in the media library. They have no address that somebody could guess, and no static copy has them.

A file comes in on one of three ways. Each of them goes on where it was after a break, for 24 hours; the version is made when it is not there yet.

- **From your computer**, in the folder with [the source](../README.md#install-from-source) of Keelzen. The key needs the right **publish**.
  When the command was stopped in the middle, run the same one again.

  ```sh
  export KEELZEN_TOKEN=kz_...          # PowerShell: $env:KEELZEN_TOKEN = "kz_..."
  npm run product:upload -- theme-1.4.zip --to https://www.example.com --product theme --version 1.4
  ```

  `--name` gives the file another name for the buyer. On a server with several websites `--site` says which one.
- **From an address**: `products.versions.fetch {"product":"theme","version":"1.4","url":"https://files.example.com/theme-1.4.zip"}`. It must open
  without signing in. A large file takes several calls: while the answer has `"done": false`, call again with the input in `next`. A host that cannot send parts of a file
  works up to 15 MB.
- **By your agent**, with `products.versions.upload`: parts of at most 4 MB as base64.

Then

- `products.versions.set {"product":"theme","version":"1.4","notes":"- New colors"}` writes the notes. Lines that begin with `- ` become a list, and the
  notes may be [in several languages](#products-and-prices), like the name of the product. They can change at any time.
- `products.versions.release {"product":"theme","version":"1.4"}` gives it to the buyers: new ones, and those whose updates have not ended. Nobody gets an email about it.
  From now on the files stay as they are; a change is a new version.
- `products.versions.withdraw` takes it back: nobody can download it any more, also not who has bought it. `products.versions.release` brings it back.
- `products.versions.delete` deletes the files and frees their storage.
- `products.versions.list product=theme` shows all versions with the size and the SHA-256 of each file.

A product goes on sale only with a released version, and the last one stays while it is on sale.

## What the buyer gets

After the payment PayPal leads the buyer to a page of the order: product, amount, date, order number, your name and address from the settings, and a
download for each file with its size and its SHA-256. The address of the page is a private link that needs no account. Whoever has it can download, so treat it like
the file itself. It works for as long as the order counts as paid; after a refund it opens no file.

The page has every version that was released before the updates end: the moment of the payment plus `updateMonths`, by the calendar. Bought on 31 January with
one month, it is the last day of February. What was released until then can be downloaded later too.

The page shows a **receipt, and that is no tax invoice**: it has no number of an invoice, no tax and no address of the buyer. If your country asks for an
invoice, write it with your own accounting. The order has the email address, the amount and the ids at PayPal.

## Email

The buyer gets the private link in the language of the purchase, and you get an email about each order at the addresses of your
notifications, without the link. Both go through the mail service of the website, `notifications.set`. If it does not answer, Keelzen tries
again: after one minute, then five, thirty, two hours and six hours, also after a restart.

**With live PayPal a product is on sale only while email reaches buyers.** The providers do this:

| Provider | Buyers get their email |
|---|---|
| `resend` | yes. The free plan sends [100 emails a day](https://resend.com/docs/knowledge-base/account-quotas-and-limits) |
| `cloudflare`, on Workers | with the paid plan of Workers. On the free plan Cloudflare sends [only to addresses that you have verified](https://developers.cloudflare.com/email-service/platform/limits/) in your account, so buyers get nothing |
| `none`, `log`, `webhook` | no. A product cannot go on sale, and when you choose one of them later, the button disappears from the pages |

The link leads to the domain of the website. `orders.get` shows under `emails` whether each one went out, and why not. A buyer who lost it, or whose email
was wrong at the service, gets it again:

```sh
npm run keelzen -- cmd orders.resend id=ord_... --site my-site
```

With `newLink:=true` the buyer gets another link and the one before ends at once: for a link that somebody passed on.

## Orders

`orders.list` has the newest first; a key with the right **content** can read them, like the requests of your forms. Only `paid` means that you
have the money: Keelzen has read at PayPal that the payment was completed, with the amount and the currency of this order.

| Status | What it means | What you do |
|---|---|---|
| `open` | the buyer is at PayPal, or has left | nothing; Keelzen asks PayPal for three days |
| `pending` | PayPal holds the payment back | wait, and send nothing yet; `lastError` has PayPal's reason |
| `paid` | the money is there, and the buyer has the download | nothing |
| `refused` | PayPal did not take the payment | nothing |
| `launch_over` | the last place at the launch price was gone, so nothing was charged | nothing |
| `expired` | it was never paid | nothing |
| `refunded` | you or PayPal sent the money back | nothing |
| `review` | PayPal says something else than the order, like another amount | look at the payment in your PayPal account; `lastError` says what is different |

`orders.check id=ord_...` asks PayPal about one order now. `orders.get` also has `downloads`: how often the buyer has downloaded a file, and when last. `"test": true` marks orders of the practice PayPal and of the sandbox.

## When something is wrong

- **The page shows the price without a button.** `products.get` has the reasons in `todo`.
- **The checkout says that the product cannot be bought.** It is off sale, PayPal is in sandbox mode, or the test address is older than 24 hours.
- **"PayPal does not accept the client ID and secret."** Both must be of the same app, and of the mode that you named: a live app does not work
  in the sandbox.
- **"It cannot be put on sale".** The message says what is missing: PayPal, a released version, or email that reaches buyers.
- **The buyer got no email.** `orders.get` says why under `emails`. Repair it, then `orders.resend`. The page after the payment had the download too.
- **The buyer reads "This link does not work".** It was cut off in the email, or you have sent a new one since. `orders.resend` sends the one that works.
- **An order stays `open` although the buyer has paid.** Call `orders.check`. `lastError` says when PayPal could not be asked.
- **The buyer reads that Keelzen waits for PayPal.** The payment was asked for and the answer has not come. Keelzen goes on asking; the buyer must not
  pay again.
