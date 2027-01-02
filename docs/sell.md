# Sell with PayPal

A page of your website shows a product with its price and a button. The visitor enters an email address, pays at PayPal and comes back to a page
that says it is paid, with a receipt and the download. The same private link goes to the buyer by email. Once it is paid, the order is in your list of orders with the next number, and an email
tells you about it. Whoever goes to PayPal and does not pay leaves [an unfinished purchase](#unfinished-purchases), which goes away by itself. What you sell is files: a theme, a guide, a program.

A visitor buys one product at a time, once. The price that you set is the total: Keelzen adds no tax and no shipping, and has no cart and no
stock.

1. [In the admin](#in-the-admin)
2. [Try it without an account](#try-it-without-an-account)
3. [Connect PayPal and try its sandbox](#connect-paypal-and-try-its-sandbox)
4. [Go live](#go-live)
5. [Products and prices](#products-and-prices)
6. [Discount codes](#discount-codes)
7. [Versions and files](#versions-and-files)
8. [What the buyer gets](#what-the-buyer-gets)
9. [What buyers can read about you](#what-buyers-can-read-about-you)
10. [After twelve months](#after-twelve-months)
11. [Email](#email)
12. [When a buyer has lost the link](#when-a-buyer-has-lost-the-link)
13. [Orders](#orders)
14. [Refunds](#refunds)
15. [Buyers by hand](#buyers-by-hand)
16. [When something is wrong](#when-something-is-wrong)

You do all of this [in the admin](#in-the-admin), on a computer or a phone. Your agent does the same with commands (`products_set`, topic `sell` of
the site guide), and so do you in the shell, as shown below. In Windows PowerShell put the two hyphens in quotes, `npm run keelzen "--" cmd ...`.

## In the admin

A website that sells nothing shows nothing about it. Open **Settings**, **Sell a download**, or look for "sell" with **Search**, and enter a name and a price.
From then on the menu has **Orders** and **Products**.

**Products** begins with a list of what is missing until visitors can buy, and **Start** leads through it:

1. **Connect PayPal** with the client ID and the secret of [your PayPal app](#connect-paypal-and-try-its-sandbox), in test mode first. The secret is never shown
   again. **Test the connection** asks PayPal whether it still works, and in test mode the address for your own test stands there. Only an admin sees this part.
2. **Release a version with a file.** Choose the file and write what is new while it goes up. When the connection breaks, it goes on where it was; after you have
   closed the window, choose the same file again within 24 hours. The question before a release says [how many buyers get an email](#a-new-version), and you can write to nobody. Then a sentence reminds you that buyers [read on the page of their order](#a-new-version) that an email comes.
3. **Set up email**, so that buyers get their link. It is done when email reaches every buyer: through Cloudflare that takes [the Workers Paid plan and a tick](#email).
4. **Put it on sale.**
5. **Put the button on a page.** Price and button come as a new section into the draft, or you copy the line into a section of yours. This is the only part that waits for a publish.

Name, price, launch price, the price of a renewal and the months of new versions count as soon as you save them. As long as it is a test, a mark that you cannot miss
stands above both screens.

The card **Discount codes** stands below the versions: there you [make a code, pass its link on, see who has used it and switch it off](#codes-in-the-admin).

The card **What buyers can read** shows the contact and the pages with privacy and terms that [buyers find now](#what-buyers-can-read-about-you), and leads to where you set them.

The card **Get my downloads again** is about [the page for buyers who have lost their link](#when-a-buyer-has-lost-the-link): it has the full address to copy, opens the page, and leads to **Menus**. It says when the page cannot send anything because email is not set up, and when
something of yours stands at `/my-downloads`, so that the address is the long one. To link to the page you need no address: wherever you choose a link, in **Menus**, for the button at the top, for the bar on phones and in a text, **Get my downloads again** stands among your pages, in the
language of the menu. Type "download" to find it.

**Orders** finds an order by email or number and shows each state; **Look at it** has those that need you, and the home screen names them too. An open order shows the payment, the end of the
updates, the emails, also when the buyer last got the links [at their own request](#when-a-buyer-has-lost-the-link) and why not if that failed, and the downloads, and with a discount code the price before, the discount and, [with the right **Publish**](#who-reads-a-code), the code. There you send the link again or make a new one, correct the address, change the end of the updates, write a note, ask PayPal again and
[refund](#refunds). Whether you give refunds at all is a switch under **Settings**, **Sell a download**: [it counts at once](#all-sales-are-final). **Add a buyer** is for somebody [who paid in another way](#buyers-by-hand), and **Export** gives the list as a table for your accounting.

The list, its counts and the export have only orders. When somebody went to PayPal and did not pay, a line under the search says so, like **3 unfinished purchases**, also while you have no order yet; without any there is no line. Select it, and you see
[the unfinished purchases](#unfinished-purchases), the newest first: the email address, the product, the amount, when each was begun and when it goes away by itself. None has a number. What you typed into the search counts there too, so you find a buyer who has
ordered and one who has not finished. Open one to **Ask PayPal again**: when it was paid, it becomes an order and you see it with its number. With the right **Publish** you can **Delete** it; somebody who is still at PayPal cannot pay for it any more then. When the buyer pays before you confirm, nothing is deleted and you see the order. For a real one
Keelzen asks PayPal first, and says why when it does not delete it. **Back** leads to your orders.

Who may do what is [a matter of the role](people.md#what-each-role-may-do): **Content** sees the orders and the unfinished purchases, **Publish** does everything but the connection to PayPal, and that takes an **Admin**.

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

When another program has port 8080, add a free one, `npm start -- --port 3000` (in PowerShell `npm start "--" --port 3000`), and write 3000 for 8080 wherever an address below has it. The links
that Keelzen itself prints and sends name the right port. When you change the port later, a link that was sent before still has the old one: send it again with
[`orders.resend`](#email), and it has the new one.

To try it in the simulator of [Workers](workers.md#try-it-on-your-computer), use `npm run start:workers` in place of `npm start`. The address is then
`http://localhost:8787/`, and `npm run keelzen` does not reach that site: let your agent run the commands of the next steps, or send each one to
`http://localhost:8787/api/cmd/<name>` as a POST with its fields as JSON and the header `Authorization: Bearer <admin key>`.

In the admin, `http://localhost:8080/admin/`, you now go through [the list under **Products**](#in-the-admin): PayPal is connected already. The next steps do the same with commands.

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

**4. Give it a file, and put it on sale.** Take any file of yours in place of `checklist.pdf`, with its path when it lies in another folder.
Buyers get it with the version that you release:

```sh
npm run product:upload -- checklist.pdf --to http://localhost:8080 --product checklist --version 1.0
npm run keelzen -- cmd products.versions.release product=checklist version=1.0 notify:=false --site my-site
npm run keelzen -- cmd products.set id=checklist onSale:=true --site my-site
```

```powershell
npm run product:upload "--" checklist.pdf --to http://localhost:8080 --product checklist --version 1.0
npm run keelzen "--" cmd products.versions.release product=checklist version=1.0 notify:=false --site my-site
npm run keelzen "--" cmd products.set id=checklist onSale:=true --site my-site
```

**5. Put it on a page.** The first command adds a section with the price and the button to the home page, the second one publishes. Before the
first publish nobody can buy anything.

```sh
npm run keelzen -- cmd sections.create page=home id=buy "html=<section class='kz-section'><div class='kz-container kz-stack'><h2>Bike check list</h2><kz-slot name='product' of='checklist'></kz-slot></div></section>" --site my-site
npm run keelzen -- cmd publish --site my-site
```

```powershell
npm run keelzen "--" cmd sections.create page=home id=buy "html=<section class='kz-section'><div class='kz-container kz-stack'><h2>Bike check list</h2><kz-slot name='product' of='checklist'></kz-slot></div></section>" --site my-site
npm run keelzen "--" cmd publish --site my-site
```

**6. Say whom to ask, and what the terms are.** Buyers look for a contact, a privacy page and your terms before they pay. The first two commands make two pages that are still
empty, the third one chooses them and gives the contact, and the last one publishes all of it. In the admin it is **Hours & contact** for the address, **Pages** for the two pages, and
**Settings**, **Pages** for the choice.

```sh
npm run keelzen -- cmd pages.create id=privacy slug=privacy title=Privacy --site my-site
npm run keelzen -- cmd pages.create id=terms slug=terms "title=Terms of sale" --site my-site
npm run keelzen -- cmd site.update patch.legal.privacy=privacy patch.legal.terms=terms patch.business.email=hello@example.com --site my-site
npm run keelzen -- cmd publish --site my-site
```

```powershell
npm run keelzen "--" cmd pages.create id=privacy slug=privacy title=Privacy --site my-site
npm run keelzen "--" cmd pages.create id=terms slug=terms "title=Terms of sale" --site my-site
npm run keelzen "--" cmd site.update patch.legal.privacy=privacy patch.legal.terms=terms patch.business.email=hello@example.com --site my-site
npm run keelzen "--" cmd publish --site my-site
```

What stands on these pages is [yours to write](#what-buyers-can-read-about-you).

**7. Buy it.** Open `http://localhost:8080/`, select **Buy now**. Below the button of the checkout stand the links **Privacy** and **Terms of sale**, and at its foot
`hello@example.com`. Enter an address like `buyer@example.com` and select **Pay with PayPal**. The practice PayPal asks what the buyer should do:

| Button | What you see then |
|---|---|
| Pay | "Paid. Thank you!", the receipt and the download |
| Cancel and go back | that no money was taken, and a way to start again |
| Pay, and PayPal refuses it | the same, with the advice to pay in another way |
| Pay, and PayPal holds it back | that the payment waits at PayPal and should not be made twice |

The email to the buyer and the one to you stand in the terminal of the server, because this site has no mail service yet. The link in the first one
opens the same page again.

**8. Leave purchases unfinished.** Begin three more and pay none of them, each with another address, so that you can tell them apart:

- with `cancel@example.com` select **Cancel and go back** at the practice PayPal;
- with `closed@example.com` close the tab when the practice PayPal asks;
- with `late@example.com` leave the practice PayPal open in its tab.

None of them is an order. In the admin, **Orders** has a line **3 unfinished purchases** under the search. Select it: each has its email address and when it goes away by itself, and with **Delete** you take one away, like `cancel@example.com`. Then leave out the
commands of this step and go on with the tab that is still open. With commands, this lists them:

```sh
npm run keelzen -- cmd orders.list unfinished:=true --site my-site
```

```powershell
npm run keelzen "--" cmd orders.list unfinished:=true --site my-site
```

All three have `"number": null`, and `removedAt` says when they go away by themselves, with the email address: after about three days, when nobody can pay them any more. You need not wait for that.
Delete one now, with the `id` of the first one, `cancel@example.com`, in place of `ord_...`:

```sh
npm run keelzen -- cmd orders.delete id=ord_... --site my-site
```

```powershell
npm run keelzen "--" cmd orders.delete id=ord_... --site my-site
```

Now go to the tab that is still open and select **Pay**. "Paid. Thank you!": who pays late gets the download like everybody else, and only now this purchase becomes an order, with the next number. In the admin it stands in the list of **Orders** then, and the line says **1 unfinished purchase**.

**9. Look at the orders:**

```sh
npm run keelzen -- cmd orders.list --site my-site
```

```powershell
npm run keelzen "--" cmd orders.list --site my-site
```

There are two, with the numbers 1 and 2, and `counts` says that one purchase is still `unfinished`. Each order has `"status": "paid"`, and `"test": true` because no real money is behind it. Close the
browser after **Pay** instead of coming back, and the purchase becomes a paid order a few minutes later all the same: Keelzen asks PayPal by itself.

**10. Let the new versions end, and renew.** A buyer gets [new versions for twelve months](#after-twelve-months). Release one, and the page of your first order, behind the link
in the email, has 1.0 and 1.1 to download:

```sh
npm run product:upload -- checklist.pdf --to http://localhost:8080 --product checklist --version 1.1
npm run keelzen -- cmd products.versions.release product=checklist version=1.1 notify:=false --site my-site
```

```powershell
npm run product:upload "--" checklist.pdf --to http://localhost:8080 --product checklist --version 1.1
npm run keelzen "--" cmd products.versions.release product=checklist version=1.1 notify:=false --site my-site
```

You need not wait twelve months for the end. An order of a test takes a day that is over, like yesterday, and its new versions end at this moment. Put the `id` of the order with the number 1 from the list in place of `ord_...`, or
choose yesterday in the admin, under **Orders**, **Change the end of the updates**. Then release the next version:

```sh
npm run keelzen -- cmd orders.update id=ord_... updatesUntil=2020-01-01 --site my-site
npm run product:upload -- checklist.pdf --to http://localhost:8080 --product checklist --version 1.2
npm run keelzen -- cmd products.versions.release product=checklist version=1.2 notify:=false --site my-site
```

```powershell
npm run keelzen "--" cmd orders.update id=ord_... updatesUntil=2020-01-01 --site my-site
npm run product:upload "--" checklist.pdf --to http://localhost:8080 --product checklist --version 1.2
npm run keelzen "--" cmd products.versions.release product=checklist version=1.2 notify:=false --site my-site
```

Load the page of the order again. 1.0 and 1.1 are still there to download, and 1.2 stands under "Released since then", without a download. Select **Renew for $19** and pay:
the same link has 1.2 too.

**11. Add a buyer by hand**, as for somebody who [paid by bank transfer](#buyers-by-hand):

```sh
npm run keelzen -- cmd orders.add product=checklist email=bank@example.com send:=true --site my-site
```

```powershell
npm run keelzen "--" cmd orders.add product=checklist email=bank@example.com send:=true --site my-site
```

While there is no mail service, the command prints the email to this buyer above its answer. Open the private link in it: there are the receipt and the download. In the admin it is **Orders**,
**Add a buyer**, **Add and send the link**, and the email stands in the terminal of the server.

This buyer is a test like the first one, because Keelzen runs with the practice PayPal: the order has `"test": true` and stays a test when you sell with real money later. It says `yes` under
`test` in [the export](#orders), hears of no new version then, and you can delete it. A buyer whom you add while Keelzen runs without the practice PayPal is a real sale.

**12. Give discount codes.** The first one takes half of the price off and counts once, the second one takes all of it off and counts twenty times:

```sh
npm run keelzen -- cmd discounts.create code=HALF percent:=50 product=checklist --site my-site
npm run keelzen -- cmd discounts.create code=TEAM percent:=100 uses:=20 product=checklist --site my-site
```

```powershell
npm run keelzen "--" cmd discounts.create code=HALF percent:=50 product=checklist --site my-site
npm run keelzen "--" cmd discounts.create code=TEAM percent:=100 uses:=20 product=checklist --site my-site
```

Each answer has an address under `links`. Open the one of `HALF`: the checkout shows the price before, $19, the discount, and $9.50 to pay. Enter an address, select **Pay with PayPal** and pay:
the practice PayPal asks for 9.50 USD, and the receipt names the code. Open the same address once more. It says "This discount code is used up.", and the price is $19 again.

Now open the one of `TEAM`. Nothing is to be paid, so the button is **Get the download**: it leads straight to the receipt and the download, and the practice PayPal hears nothing of it. You can also open
the checkout from the page, type `TEAM` under **Discount code** and select **Apply**: it shows the new price, and only **Get the download** makes the order.

**13. Lose the links, and get them again.** Buy the check list twice, once with the address `twice@example.com` and once with `Twice@example.com`. It is the same address for Keelzen. This finds both orders:

```sh
npm run keelzen -- cmd orders.list q=twice@example.com --site my-site
```

```powershell
npm run keelzen "--" cmd orders.list q=twice@example.com --site my-site
```

Put the `id` of the one with the lower number in place of `ord_...`. Its new versions end now, and then you release the next one and write to everybody who has a right to it:

```sh
npm run keelzen -- cmd orders.update id=ord_... updatesUntil=2020-01-01 --site my-site
npm run product:upload -- checklist.pdf --to http://localhost:8080 --product checklist --version 1.3
npm run keelzen -- cmd products.versions.release product=checklist version=1.3 notify:=true --site my-site
```

```powershell
npm run keelzen "--" cmd orders.update id=ord_... updatesUntil=2020-01-01 --site my-site
npm run product:upload "--" checklist.pdf --to http://localhost:8080 --product checklist --version 1.3
npm run keelzen "--" cmd products.versions.release product=checklist version=1.3 notify:=true --site my-site
```

Now be the buyer who has lost all of these emails. Open `http://localhost:8080/_kz/shop/downloads`, enter `twice@example.com` and select **Send me the links**. The page says what it says for every address. One email stands in the terminal
of the server, with both orders: the newer one with version 1.3, the other one with 1.2, and each with the link to its own page. [More about this page](#when-a-buyer-has-lost-the-link).

The page of the practice PayPal, `http://127.0.0.1:4010`, lists the payments. There you send the money of one back, or a part of it, as you would in your
PayPal account; `orders.check` reads it. [A refund](#refunds) from Keelzen works with it too, and `orders.delete` takes an order of a test away when you send its number too, like `number:=2`.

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
   npm run keelzen -- cmd paypal.set "@account.json" --site my-site
   ```

   Keelzen signs in at PayPal at once, and stores nothing when PayPal refuses. The secret is never shown again: not in an answer, not in the
   journal, not in a log. Only a key with the right **admin** can do this.
4. Give the product a file and put it on sale, as above. For the emails to the buyer set up a [mail service](#email) now, or choose the provider `log`.
5. Buy it. PayPal has made two test accounts for you, under **Testing Tools**, **Sandbox Accounts**: pay with the one of the type **Personal**.

**On a website with a domain visitors get no button in sandbox mode**, only the price. Anybody can have a test account at PayPal and would get your
product for nothing. For your own test `paypal.get` has an address in `test` for each product on sale. It opens the checkout for 24 hours; give it
only to people who test for you. Without a domain, on your own computer, the button is there.

The link of [a discount code](#discount-codes) does not open the checkout there either, and `discounts.get` says so. To try a code, add `&code=` and the code to the test address, or type the code at the checkout that
the test address opens.

PayPal leads the buyer back only to an address that you have given to the website. On the internet, also under an address of `workers.dev`, the
checkout therefore opens only after `site.domains.add` with the name that stands in the address bar.

```sh
npm run keelzen -- cmd paypal.get --site my-site
```

## Go live

1. The website has [its domain](../README.md#go-live), with https, and is published. [Email](#email) reaches every buyer, and not only addresses that are verified at Cloudflare.
2. In the PayPal dashboard switch from **Sandbox** to **Live** and create an app there. It has a client ID and a secret of its own.
3. Store them with `paypal.set` as above, with `"mode":"live"`. It is refused while a product is on sale and email does not reach every buyer. From now on visitors see the button and pay with real money.
4. Buyers find [whom to ask, your privacy page and your terms](#what-buyers-can-read-about-you): `products.get id=checklist` shows them under `buyerInfo`, with `null` for what is missing.
   Keelzen sells without them too. Whether the law asks for them where you and your buyers live is for you to find out.
5. `products.get id=checklist` has an empty `todo` when nothing is missing.
6. Buy the product once yourself, and send the money back with [orders.refund](#refunds). When you have [switched refunds off](#all-sales-are-final), it refuses this order too, because it is a real one:
   send the money back in your PayPal account, or switch refunds off only after this try.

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
- **Take it off sale** with `onSale:=false`. A product that has orders cannot be deleted, and neither can one that [an unfinished purchase](#unfinished-purchases) names, as long as that is there.
- `updateMonths` (12 when you do not say it): for so many months after the payment a buyer also gets new versions. A change counts for later buyers.
- `renewalPrice`: what [a renewal](#after-twelve-months) costs. An amount stays when the price changes, also one that was the same as the price. Without it, or with `null`, a renewal always
  costs as much as the product. In the admin an empty field means that. The launch price never counts for one.

On a page, `<kz-slot name="product" of="checklist"></kz-slot>` shows price and button, and tells search engines the offer. With `show="price"` or
`show="button"` it is only that part. `show="versions"` lists the released versions with their dates and notes, for everybody to read and without a download.

A [static copy](deploy-cloudflare.md) has no server that could sell: it shows the normal price without a button, and the export says so. It also names a link to the page where
[buyers get their downloads again](#the-easy-address-and-where-buyers-find-it), because that leads nowhere in the copy.

## Discount codes

A code makes a purchase cheaper, or free. The buyer types it at the checkout, or opens a link that brings it along. Everything about codes takes the right **publish**, also to read them, because whoever knows a
code can use it. Like prices they count at once, without a publish, and no undo touches them.

### Who reads a code

Whoever has the right **content** or **design** reads the orders, but not their codes: the admin says "with a discount code" and does not name it, `code` is `null` in `orders.list`, `orders.get` and `orders.check` and
empty in `orders.export`, and the filter `code` is refused with `forbidden`. What was paid, the price before and the discount are there for everybody who may read orders. With the right **publish** the code is there too.
The pages to which PayPal leads back keep to it: a buyer who has cancelled, or whose payment was refused, gets a link to try again with the code, and whoever opens such a page with only the id of an order gets it without
the code. The id of the order at PayPal (`paypal.order`, `paypal_order` in the export) opens the page where the buyer pays, which leads back as the buyer, so it takes the right **publish** as well. The id of the payment,
`paypal.capture`, is there for everybody who may read orders.
The email to you about a sale names the code, so it is for people who may know it: an admin says with `notifications.set` who gets it.

### Codes in the admin

Open **Products** and choose the product. The card **Discount codes** has the codes that count for it, also those for every product. Whoever does not have the right **publish** does not see the card.

1. **Make a code.** Select **New code**. Leave **Code** empty to get one that nobody can guess, or write your own, like `SPRING-20`. Say what it takes off, in percent or as an amount, whether it counts for this product or for
   every product, and how many orders can have it: one, when you change nothing. A last day, **Also for renewals** and a note for yourself are up to you. At 100 percent the form says that buyers get the product for
   nothing and without PayPal. Select **Create**.
2. **Pass it on.** The code and its private link stand there to copy. The link opens the checkout with the code. Later **Copy the link** stands beside each code, as long as the product is on sale.
3. **See who used it.** Each code says how often it was used, of how many, its last day, and whether it is usable, off, over or used up. **Who used it** lists the orders with it, and
   each leads to the order. Who began to pay with it and did not finish has not used it, and is not there.
4. **Switch it off** with the switch beside it. The checkout refuses it from that moment on; only who is at PayPal with it already keeps the price for 30 minutes. The same switch brings it back.

Behind the three dots you change a code or delete it. The code itself stays as it is. Once an order or [an unfinished purchase](#unfinished-purchases) names it, it cannot be deleted, and the admin says which of the two it is and offers to switch it off. An unfinished purchase goes away after three days at most, or when you delete it under **Orders**; then you can delete the code.

While PayPal is in its sandbox on a website with a domain, the link does not open for visitors. To try the code, an admin opens the test address in the card **PayPal** and types the code there.

In **Orders** an order with a code shows the price before, the discount and the code beside the amount; [without the right **publish**](#who-reads-a-code) it does not name the code. One that cost nothing says **Free with a code** under **Payment**: there is nothing to refund and nothing to ask PayPal. When
the code was used up, over or switched off before the buyer paid, no money was taken, and it stays [an unfinished purchase](#unfinished-purchases).

### Codes with commands

```sh
npm run keelzen -- cmd discounts.create percent:=20 product=checklist uses:=50 until=2027-12-31 "note=Newsletter" --site my-site
npm run keelzen -- cmd discounts.create code=THANKS-5 amount:=500 currency=USD renewals:=true --site my-site
```

```powershell
npm run keelzen "--" cmd discounts.create percent:=20 product=checklist uses:=50 until=2027-12-31 "note=Newsletter" --site my-site
npm run keelzen "--" cmd discounts.create code=THANKS-5 amount:=500 currency=USD renewals:=true --site my-site
```

The first one gets a code of ten characters that nobody can guess. A code of your own has 3 to 40 letters, digits and hyphens, and buyers may type it in small letters. One that is there already is never
overwritten.

| Field | What it says |
|---|---|
| `percent` or `amount` | one of the two: so many percent less, or so much less in the smallest unit of `currency`. An amount counts only for products in that currency |
| `product` | the only product that it counts for; without it every product |
| `uses` | how many orders can have it in all; 1 when you do not say it |
| `until` | the last day on which it counts, by the clock of your website; without it there is no end |
| `renewals` | `true`: it counts for [a renewal](#after-twelve-months) too; without it only for a new purchase |
| `note` | only for you, like whom it is for |
| `on` | `false` switches it off |

**The link.** The answer of a command has one under `links` for each product on sale that the code counts for. Give it to whom you mean, for example in a newsletter. A code on a public page is a price for everybody.

**What the buyer sees.** While a code counts for a product, its checkout has the line **Discount code**, and otherwise nothing shows that there are codes. With a code the page has the price before, the discount and what is to
be paid, and so have the receipt and both emails. **Apply**, or the Enter key while this line is there, only shows that price: an order, a use of the code and the emails come from the button below it that buys or
renews, also when nothing is to be paid. A code that does not exist, has ended or is used up gets a sentence that says so, and the buyer can go on at the normal price. After ten wrong codes in
ten minutes no code of this visitor is looked up for a while, so that nobody finds one by guessing; to buy without a code goes on.

**What it counts on** is the price of the moment: the launch price while there are places, else the normal one, and for a renewal the price of the renewal. Below 100 percent at least the smallest unit stays to be paid, and an amount
above the price leaves 0, never less.

**100 percent.** PayPal [takes no payment of 0](https://developer.paypal.com/api/rest/reference/orders/v2/errors/), so it is not asked. The buyer enters an email address, selects **Get the download** and has the same page, emails and months of
new versions as any other. It takes no place at the launch price. Whoever has such a code gets your product for nothing, so say how often it counts.

**How often it was used** is counted from the orders. A use is kept for 30 minutes while somebody is at PayPal, and is free again at once when they cancel. During that time they keep the price, also when you switch the code off. Who
pays later still gets it when a use is free; if not, nothing is charged, the unfinished purchase becomes `launch_over`, and the buyer reads what the product costs now. A refund gives no use back: raise `uses` for that.
Tests are counted apart from real orders, and when you delete an order of a test, its use is free again.

```sh
npm run keelzen -- cmd discounts.list --site my-site
npm run keelzen -- cmd discounts.get code=THANKS-5 --site my-site
npm run keelzen -- cmd orders.list code=THANKS-5 --site my-site
```

```powershell
npm run keelzen "--" cmd discounts.list --site my-site
npm run keelzen "--" cmd discounts.get code=THANKS-5 --site my-site
npm run keelzen "--" cmd orders.list code=THANKS-5 --site my-site
```

`state` is `usable`, `off`, `expired` or `used_up`. `used` says how many orders were paid with it, `held` how many buyers are at PayPal with it now, and `left` what remains. `discounts.get` also has the newest orders with the code.

```sh
npm run keelzen -- cmd discounts.update code=THANKS-5 uses:=100 --site my-site
npm run keelzen -- cmd discounts.update code=THANKS-5 on:=false --site my-site
npm run keelzen -- cmd discounts.delete code=THANKS-5 --site my-site
```

```powershell
npm run keelzen "--" cmd discounts.update code=THANKS-5 uses:=100 --site my-site
npm run keelzen "--" cmd discounts.update code=THANKS-5 on:=false --site my-site
npm run keelzen "--" cmd discounts.delete code=THANKS-5 --site my-site
```

A change counts for later buyers; orders keep what they have paid. The code itself cannot change. Once an order names a code it cannot be deleted, only switched off, and neither can it while [an unfinished purchase](#unfinished-purchases) does. When you delete a product, the codes that count
only for it go too.

The journal has no code, only how long it is, and in an email that goes to the log of the server `…` stands in its place.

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
- `products.versions.release {"product":"theme","version":"1.4","notify":false}` gives it to the buyers: new ones, and those whose updates have not ended.
  From now on the files stay as they are; a change is a new version. With `"notify":true` these buyers also get [an email about it](#a-new-version).
- `products.versions.withdraw` takes it back: nobody can download it any more, also not who has bought it. `products.versions.release` brings it back.
- `products.versions.delete` deletes the files and frees their storage.
- `products.versions.list product=theme` shows all versions with the size and the SHA-256 of each file.

A product goes on sale only with a released version, and the last one stays while it is on sale.

## What the buyer gets

After the payment PayPal leads the buyer to a page of the order: product, amount, date, order number, your name and address from the settings, and a
download for each file with its size and its SHA-256. The address of the page is a private link that needs no account. Whoever has it can download, so treat it like
the file itself. It has no end.

The page has every version that was released before the updates end: the moment of the payment plus `updateMonths`, by the calendar. Bought on 31 January with
one month, it is the last day of February. What was released until then can be downloaded later too. While the updates run, the page says that new versions appear there, and
[whether an email comes](#a-new-version). A small line says [where to get the link again](#when-a-buyer-has-lost-the-link).

The page shows a **receipt, and that is no tax invoice**: it has no number of an invoice, no tax and no address of the buyer. If your country asks for an
invoice, write it with your own accounting. The order has the email address, the amount and the ids at PayPal. The page of an order that was made while you gave
no refunds says ["All sales are final. No refunds."](#all-sales-are-final) once: above the button of the renewal while refunds are off, else below the receipt.

### The look of these pages

The checkout and every page of an order look like your website, with nothing to set up. They show what is published: a change of the draft reaches
them with the next publish.

- **Colours, fonts, sizes and corners** come from **Design**. Where a colour of your design is too close to its ground to be read, these pages take a
  stronger shade of it.
- **The logo and the icon** come from **Settings**, and the logo leads to your home page. It has to be in your media library: one that lies on another
  website is not loaded, because the address of an order page is a private link that no other server may see. The pages then show the text of the
  logo, or the name of the website. Of a logo that moves they show the picture.
- **The stylesheet of your website does not count here**, and none of its scripts runs: a rule for other pages could hide a price or a button where
  somebody pays. Menu, header button and footer stay away too, so that the page has one thing to do.

The pages of PayPal and the emails do not take part in this.

## What buyers can read about you

Somebody who is about to pay wants to know whom to ask and what they agree to. Three things answer that, and all of them wait for a publish like every other change of your website:

| What | Where you set it in the admin | With a command |
|---|---|---|
| the contact | **Hours & contact** | `business.email` or `business.phone` in `site.update` |
| the privacy page | **Settings**, **Pages**, **Privacy page** | `legal.privacy` in `site.update` |
| the page with your terms | **Settings**, **Pages**, **Page with your terms** | `legal.terms` in `site.update` |

```json
{"patch":{"business":{"email":"hello@example.com"},"legal":{"privacy":"privacy","terms":"terms"}}}
```

This is the input of `site.update`, with the ids of two pages of your website. `null` in place of an id takes a page out. Choosing needs the right **design**.

**What buyers see.** At the foot of the checkout and of every page of an order stands "Do you have a question?" with the email address, or with the phone number when there is no address. The links to
the two pages stand below the button that pays, and at the foot of the other pages. They have the titles of your pages, open in a new tab, and lead to the translation in the language of the
buyer, or to the page in your main language where there is none. The emails with the private link and those about a new version name the contact as well, and an answer to them goes to that same email address.
What is missing is left out, without an empty line.

**The pages are yours.** Keelzen writes no terms and guesses nothing from an address like `/privacy`: only the pages that you choose are linked. Both have to be pages of this website, not a file and not an
address elsewhere. The one that stands at wrong addresses cannot be chosen, because it has no address. When a chosen page is a draft or was deleted, buyers find no link, and the check before a publish says so;
you can publish all the same. Whoever deletes a chosen page is told at once: the admin asks first, and the answer of `pages.delete` names the setting under `uses`, `legal.privacy` or `legal.terms`.
To replace a page, choose the new one with `site.update` before you delete the old one.

**No box to tick.** The checkout does not ask buyers to accept anything, and does not say that they do by paying: Keelzen does not know what the law asks of you. Ask somebody who knows the law of your country
which pages you need and what has to stand there.

**Products** in the admin shows under **What buyers can read** what is published now, and `products.get` says it as `buyerInfo`. It is advice and no condition: a product is on sale without it too.

## After twelve months

`updateMonths` of the product says how long new versions are included: twelve months when you do not say it. The page of the order names the day. Afterwards
the buyer keeps everything that was released until then, with the same link and for as long as your website is there. The page then lists the versions that
came later, without a download.

On the same page the buyer can **renew** as soon as the order is paid, at the `renewalPrice`. It is paid like the first purchase, and is an order of
its own in your list, with `"kind": "renewal"` and the first one in `renews`. The link stays the same.

| Paid | New versions are included |
|---|---|
| before the end | until the end so far, and `updateMonths` more |
| after the end | for `updateMonths` from the payment on. What was released in between comes with it |

There is no subscription: nothing is charged by itself, and nobody is reminded. A renewal is possible while the product is on sale. A refunded order cannot be renewed.

## Email

The buyer gets the private link in the language of the purchase, and you get an email about each order at the addresses of your
notifications, without the link. The one to the buyer names [whom to ask](#what-buyers-can-read-about-you), and an answer goes there. Both go
through the mail service of the website, `notifications.set`. If it does not answer, Keelzen tries again: after one minute, then five, thirty, two hours and six hours, also after a restart.

**With live PayPal a product is on sale only while email reaches buyers.** The providers do this:

| Provider | Buyers get their email |
|---|---|
| `resend` | yes. The free plan sends [100 emails a day](https://resend.com/docs/knowledge-base/account-quotas-and-limits) |
| `cloudflare`, on Workers | with the Workers Paid plan, after you have said that you have it. On the free plan Cloudflare sends [only to addresses that you have verified](https://developers.cloudflare.com/email-service/platform/limits/) in your account, so buyers would get nothing |
| `none`, `log`, `webhook` | no. A product cannot go on sale, and when you choose one of them later, the button disappears from the pages |

**With Cloudflare** a Worker cannot see which plan your account has. Until you say that it is the paid one, nobody can buy with live PayPal, and **Products** tells you why. Take the plan in the
dashboard of Cloudflare. Then open **Forms**, **Change**, and tick **My Cloudflare account has the Workers Paid plan**, or run `notifications.set {"anyRecipient":true}` with the right
**admin**. Send a test to an address that is not verified there. When Cloudflare refuses such an address later, for example because the plan has ended, the sale closes by itself, and you tick it
again once that is repaired.

The link leads to the domain of the website. For a try on your own computer it leads there, and when you have started Keelzen on another port since the purchase, it has the port of now. `orders.get` shows under `emails` whether each one went out, and why not. A buyer who lost it [asks for it on a page of your website](#when-a-buyer-has-lost-the-link). You send it again yourself like this, also
when the service could not deliver it:

```sh
npm run keelzen -- cmd orders.resend id=ord_... --site my-site
```

With `newLink:=true` the buyer gets another link and the one before ends at once: for a link that somebody passed on.

### A new version

`products.versions.release` with `"notify":true` writes to every buyer who has a right to the version: the version, your notes in the language of the order and
the private link. Nobody gets it whose updates have ended, whose order was refunded, or who does not want it. Whoever bought twice with one address gets one email.
`products.versions.list` says before, as `next` under `emails`, how many it will be; afterwards it has `sent`, `waiting` and `failed`. To release a version twice, or to withdraw it and
release it again, writes to nobody twice. Who did not get it because the service refused is tried again then.

The running server sends these emails, also when you release the version in the shell: it begins within a minute, whether anybody visits the website or not. When it is not running, they
wait for its next start.

**Buyers read this promise.** As long as the updates of an order run, its page says under **New versions**: "They appear on this page, and you get an email when there is one." `"notify":true` keeps that promise. You still decide at
each release whether to write, and after one with `"notify":false` the new version stands on the page and nobody is told. The page speaks of the email only when one can come: not to a buyer who has stopped these emails, and not
while [email does not reach buyers](#email). Then it only says that new versions appear there. After the end of the updates, or a refund, it says neither.

At the end of the email a link leads to a page with a button, and one click there stops these emails for this product. The receipt and the link still come.

**How many a day** is up to your mail service, and these emails go out in small groups:

- The free plan of Resend sends 100 emails a day, counted from midnight UTC. Keelzen keeps the last 10 for receipts and for what you send with `orders.resend`, so about 90 buyers a day hear of a new
  version. The others wait for the next day, up to seven days: enough for about 600 buyers.
- The paid plans of Resend have no limit a day, but [one a month](https://resend.com/docs/knowledge-base/account-quotas-and-limits). Cloudflare sets
  [a limit for each account](https://developers.cloudflare.com/email-service/platform/limits/). When the service says that a day is used up, the emails about versions wait too.
- What has not gone out after seven days is `failed`. Release the version once more with `"notify":true` to go on with these.

## When a buyer has lost the link

Every website with a product has the page `/_kz/shop/downloads`, like `https://www.example.com/_kz/shop/downloads`. The buyer enters the email address of the purchase and gets one email with the private links to all paid orders of this address. It takes no password, no
account and no message to you. The page looks like the checkout, in the language of `?lang=`, which every link on your pages has, or else in that of the visitor's browser. It is there also when nothing is on sale now.

### The easy address, and where buyers find it

Nobody has to remember the long address. `/my-downloads` leads to the page too, like `https://www.example.com/my-downloads`, and `/de/my-downloads` opens it in German when that is a further language of your website. The word is the same in every
language. Tell it to a buyer on the phone or print it. For a link use the long address, which nothing of yours can take.

**What you have there goes first.** When a page, an entry or a redirect of your website stands at `/my-downloads`, visitors get that, and the long address still opens the page. `shop.get` says under `downloads` how it is now: `path` is the long address, and `short`
the easy one, or `null` when something of yours stands there. Each language counts for itself: `taken` names those in which something of yours has the easy address, like `["de"]` for `/de/my-downloads`.
`inDraft` names those in which something that you have saved stands there after the next publish, like a redirect that is not published yet. A link to the easy address leads to what you have there, so write the long one into a menu, a button or a text, with the language behind it in a further one: `/_kz/shop/downloads?lang=de`.

Buyers find the page without you as well, always by the long address:

- at the checkout, below the button: "Already bought it? Get your download link again". It opens in a new tab, so nothing that is typed gets lost;
- on the page of an order, and at the end of the email with the receipt: "If you lose this link, get it again here";
- on the page "This link does not work".

**In the footer.** In the admin open **Menus**, choose the footer, add an item and choose **Get my downloads again** as its link; typing "download" finds it. It brings its name and the long address in the language of the menu, so the link opens the page also when a page or a redirect of yours gets the easy address, before or after you choose it. Then save and publish. An item that has the easy address itself, because somebody wrote it there, leads to what you put at it: choose **Get my downloads again** once more in that item, and it gets the long one. With a command you send the whole menu, because it takes the place of the one before. `menus.list` shows what is there now. Write this into
`footer.json`, with your other items:

```json
{"name":"footer","items":[{"label":"About","href":"/about"},{"label":"My downloads","href":"/_kz/shop/downloads"}]}
```

```sh
npm run keelzen -- cmd menus.list --site my-site
npm run keelzen -- cmd menus.set "@footer.json" --site my-site
npm run keelzen -- cmd publish --site my-site
```

```powershell
npm run keelzen "--" cmd menus.list --site my-site
npm run keelzen "--" cmd menus.set "@footer.json" --site my-site
npm run keelzen "--" cmd publish --site my-site
```

The address is stored without a language, and your pages add theirs when they show the link, in a menu, a button or a text: on a website whose main language is German the footer links to `/_kz/shop/downloads?lang=de`, so buyers get the German form there, also with a browser in English.

**A link in a language that you choose.** Write `?lang=` behind the address, and the form opens in that language, whatever the page is in: `/_kz/shop/downloads?lang=en` in a German footer leads English buyers to the English form. It works behind `/my-downloads` too, and behind an address of yours that you redirect to the page: with a redirect from `/recover` to `/_kz/shop/downloads`, `/recover?lang=en` opens the English form and `/recover` the one in the language of the page. When the redirect and the link each name a language, that of the link counts.
In the admin you type such an address where you choose a link, in **Menus**, for a button or in a section: type `/my-downloads?lang=en`, press Enter, save and publish. The admin stores it as `/_kz/shop/downloads?lang=en`, with the language that you wrote, and shows the name of the page in that language. A language that your website does not have is left out.

A language without a footer of its own takes this one over, and the link leads to the page in that language: German as a further language links to `/_kz/shop/downloads?lang=de` too. A link to the easy address becomes `/de/my-downloads` there, or that long one when a redirect of yours stands at it, and your redirect goes on working. The check before a publish knows the easy address as soon as there is a product; without one it says that a link to it leads nowhere. Before you go back to an older release,
read [what it does with such a link](upgrade.md#what-an-older-release-does-with-new-things).

### The email, and what the page says

**The email** names for each order the product, the number, the newest version that this order may download, and until when new versions are included, or when it was refunded. The newest order comes first and gives the language. A renewal is part of the order that it
renews. Capitals do not matter. What counts is how things are when the email goes out: an address that you have corrected, a link that you have replaced, a refund. It also goes to somebody who wants no emails about new versions. An unfinished purchase is never in it.

**The page says the same to everybody**, whether the address has orders or not: otherwise anybody could find out who buys from you. So when a buyer tells you that nothing came, look at the order: **Links that the buyer asked for** in **Orders**, or `emails.links` in `orders.get`, says how the last email of this kind to its
address went. When the line is missing, or `emails.links` is `null`, nobody has asked with this address. The address may be another one than the buyer remembers; `orders.list q=...` finds the order, and `orders.resend` sends its link at any time.

**The limits:**

| For | At most |
|---|---|
| one visitor | 10 requests in 10 minutes |
| the whole website | 300 requests in 10 minutes |
| one email address | 3 requests in an hour, and 5 in 24 hours. The page does not say when they are used up |
| the emails with links | 50 a day, counted from midnight UTC |

Receipts and `orders.resend` go first and may use the whole day of your mail service. When it says that 10 or fewer are left, or that the day is used up, the emails with links wait for the next day, before those about a new version. After seven days
they are `failed`. One email at a time waits for an address.

**When no email can reach buyers**, the page has no form and promises nothing. It asks the buyer to write to [the contact that you have published](#what-buyers-can-read-about-you), or to the seller when there is none, with the email address of the purchase. That is so without a mail service, with `log` or `webhook`,
with Cloudflare until you have said that you have [the Workers Paid plan](#email), and while the website has no domain. Only on your own computer with the practice PayPal the form is there without a mail service, because the emails stand in the terminal of the server.

## Orders

`orders.list` has the newest first; a key with the right **content** can read them, like the requests of your forms. Only `paid` means that you
have the money: Keelzen has read at PayPal that the payment was completed, with the amount and the currency of this order.

Only what was paid or needs you is an order. It gets its number at that moment, one after the other without a gap, and keeps it.

| Status | What it means | What you do |
|---|---|---|
| `paid` | the money is there, and the buyer has the download | nothing |
| `pending` | PayPal holds the payment back | wait, and send nothing yet; `lastError` has PayPal's reason |
| `refused` | PayPal held the payment back first and then did not take it | nothing |
| `refunded` | the money went [back to the buyer](#refunds) | nothing |
| `review` | PayPal says something else than the order, like another amount | look at the payment in your PayPal account; `lastError` says what is different |

`orders.list look:=true` has only those that need you: in `review`, with an email that did not reach the buyer, or a renewal of a refunded order. `orders.export` gives them as CSV, with the
same filters. An order with [a discount code](#discount-codes) names it as `code`, with the `discount` and the price before it; `amount` is what was paid.
Reading the code and the id of the order at PayPal, and the filter `code`, [take the right **publish**](#who-reads-a-code).

`orders.check id=ord_...` asks PayPal about one order now. `orders.get` also has `downloads`: how often the buyer has downloaded a file, and when last. `"test": true` marks orders of the practice PayPal and of the sandbox,
and buyers that you added by hand while Keelzen ran with the practice PayPal.

### Unfinished purchases

Whoever goes to PayPal and does not pay leaves an unfinished purchase. It is no order: it has no number, stands neither in the list nor in the export, and `counts.unfinished` of `orders.list` only says how
many there are. In the admin they stand [behind a line under **Orders**](#in-the-admin). This lists them, the newest first:

```sh
npm run keelzen -- cmd orders.list unfinished:=true --site my-site
```

```powershell
npm run keelzen "--" cmd orders.list unfinished:=true --site my-site
```

| Status | What it means |
|---|---|
| `open` | the buyer is at PayPal, or has left |
| `refused` | PayPal did not take the payment |
| `launch_over` | the last place at the launch price was gone, or the discount code counted no more, as `codeGone` says; nothing was charged |
| `expired` | the order that it should renew was refunded before the buyer paid |

- **You need not do anything.** PayPal lets a buyer pay for up to three days. When somebody pays late, it becomes an order with the next number, and the buyer gets the download and the email. When nobody
  has, Keelzen asks PayPal one last time after 73 hours and then deletes the purchase, with the email address in it. `removedAt` says when. When PayPal closes it earlier, it goes earlier.
- **It never goes before PayPal has answered.** While PayPal cannot be asked, it stays, and Keelzen asks again. When PayPal was asked for the money and nobody can say what came of it, it becomes an order in `review`.
  Only a test whose PayPal is not connected any more goes without a question, because no money can be behind it.
- **A form that is sent twice is one purchase.** Whoever clicks twice, or goes back and sends the same page again, gets to the same page of PayPal. Who goes back and corrects the email address begins a new purchase,
  which takes the launch price or the use of a discount code over from the first one. Keelzen knows the form again and not the buyer: the same address in another browser is another purchase.
- **When Keelzen asks PayPal.** The buyer who comes back from PayPal, and PayPal's own message, make it ask at once. Without both it asks by itself 2, 5, 10, 20, 40, 70 and 130 minutes after the purchase was begun
  and once more after about four hours. PayPal normally takes no money after three hours, so from then on it asks every twelve hours, and one last time after 73 hours. Your orders, like one with a refund under way, always come first.
- **More than 500 are too many.** Then the oldest above that number go early, but only when they are older than three hours and PayPal has just answered that nobody has approved them. Nobody is kept from buying for it.
- **Delete one yourself** with `orders.delete id=ord_...`, also a real one. For a real one Keelzen asks PayPal first. When the buyer has paid meanwhile, nothing is deleted: it is a paid order then, and the answer
  names its number. When PayPal does not answer, nothing is deleted either: try again later. A purchase at the practice PayPal or the sandbox goes without that question, but when the buyer has the receipt by then, it is
  an order and stays, also when you had **Delete** open in the admin before. [An order of a test](#buyers-by-hand) goes only when you send its number too.
- **A buyer who comes back to a purchase that is gone** reads that it has ended and that no money was taken, with a link to your home page.
- **It holds a product or a discount code back** from being deleted, because it can still be paid.

## Refunds

```sh
npm run keelzen -- cmd orders.refund id=ord_... amount:=1900 currency=USD --site my-site
```

sends the whole amount back to the buyer, with the right **publish**. Amount and currency are there so that you do not hit the wrong order: when they are not those of the
order, nothing happens. To send a part back use your PayPal account; the order shows it under `refund` and stays paid.

- **New versions are locked** from the moment of the refund. What was released before stays with the buyer, and the page says that the order was refunded.
- PayPal sends money back [within 180 days](https://developer.paypal.com/checkout/refund-payment) of the payment. When it refuses, the answer says why, and the order stays paid.
- When PayPal does not answer, `refund` says `under_way`. Keelzen asks again by itself, and the money goes back once, however often you repeat the command.
- A refund that you make in your PayPal account does the same, and so does a payment that PayPal took back after a complaint. Keelzen hears of it from PayPal,
  or with `orders.check`.
- **An order that a discount code made free** cannot be refunded: nobody has paid. The buyer keeps the download.
- **A renewal** is refunded by its own number: its months go, and the rest of the order stays. A refund of the first order does not send its renewals back; the answer names them.

### All sales are final

Refunds are on until you switch them off, and then everything is as described above. In the admin the switch is under **Settings**, **Sell a download**, as soon as there is a product. It saves by itself. With a command it takes the right **publish**:

```sh
npm run keelzen -- cmd shop.set refunds:=false --site my-site
npm run keelzen -- cmd shop.get --site my-site
```

```powershell
npm run keelzen "--" cmd shop.set refunds:=false --site my-site
npm run keelzen "--" cmd shop.get --site my-site
```

It counts at once for the whole website, without a publish, and no undo takes it back. `refunds:=true` switches refunds on again. While they are off:

- **Buyers read "All sales are final. No refunds."** in their language, once on each page: above the button of the checkout, and on the page of an order above the button of the renewal. Whoever had the page open when you switched refunds off
  sees it at the top instead, and is asked again. Where nothing can be renewed, it stands below the receipt of an order that was made without refunds; when several receipts on the page have it, below the last of them.
  When PayPal holds the payment back, or it is not clear yet whether the money was taken, the page that says so has it too, if the purchase was made without refunds. A page that says that no money was taken does not have it: nothing was sold.
- **Each order keeps what was agreed at the purchase.** An order that is made now, also a renewal or a buyer whom you add by hand, has the sentence in the email with its receipt, and below the receipt on the page when you switch refunds on again. The receipt of an order from before does not get it.
- **`orders.refund` refuses every real order** with `refunds_off`, whenever it was bought. PayPal is not asked, and the order stays as it is. `refundable` in `orders.get` says whether an order can be refunded now, and the admin has no
  button where it cannot. Orders of a test can still be refunded, so that you can try it.
- **What happens at PayPal still counts.** A refund that you make in your PayPal account, whole or in part, and a payment that PayPal took back lock new versions and stand in the order as always. A refund that was `under_way` is finished.

In some countries buyers have a right to their money back whatever stands there, and it is up to you to find out what holds for you and your buyers.

**See the refusal without a PayPal account.** Do this only in the folder of [the try above](#try-it-without-an-account), because a real order can never be deleted. Stop Keelzen with Ctrl+C and start it in the same terminal without the practice PayPal:

```sh
unset KEELZEN_PAYPAL_URL
npm start
```

```powershell
Remove-Item Env:KEELZEN_PAYPAL_URL -ErrorAction SilentlyContinue
npm start
```

In the terminal for the commands take the variable away too. A buyer whom you add now is a real sale, and its refund is refused. Put the `id` from the answer of `orders.add` in place of `ord_...`:

```sh
unset KEELZEN_PAYPAL_URL
npm run keelzen -- cmd shop.set refunds:=false --site my-site
npm run keelzen -- cmd orders.add product=checklist email=real@example.com send:=false --site my-site
npm run keelzen -- cmd orders.refund id=ord_... amount:=1900 currency=USD --site my-site
```

```powershell
Remove-Item Env:KEELZEN_PAYPAL_URL -ErrorAction SilentlyContinue
npm run keelzen "--" cmd shop.set refunds:=false --site my-site
npm run keelzen "--" cmd orders.add product=checklist email=real@example.com send:=false --site my-site
npm run keelzen "--" cmd orders.refund id=ord_... amount:=1900 currency=USD --site my-site
```

The last command answers `refunds_off` and says where the switch is. After `shop.set refunds:=true` the same command notes the refund.

## Buyers by hand

Somebody paid by bank transfer, or gets the product as a gift:

```json
{"product":"checklist","email":"buyer@example.com","amount":1900,"currency":"USD","paidAt":"2027-01-31","note":"Bank transfer","send":true}
```

`orders.add` with it makes a paid order with `"mode": "manual"`. The buyer has the same page, receipt and new versions as any other, and can renew with live PayPal. `"send":true`
sends the private link now; with `false` you do it later with `orders.resend`. Without `amount` it is the price of the product, without `paidAt` it is
now, and `locale` is the language of the buyer. It takes no place at the launch price.

You can add buyers before the first publish of your website, but the private link opens only after it. Until then Keelzen sends them no email, also none about a new version: with `"send":true` the order is there, and
`emails.buyer` is `failed` and says why. In the admin **Send the download link by email** cannot be ticked yet. Publish, then use `orders.resend`, or **Send the link again** in the order.

It counts as a real sale, also in the sandbox. Only while Keelzen runs with [the practice PayPal](#try-it-without-an-account) on your own computer it is a test, with `"mode": "practice"`, and
stays one: add buyers who have really paid after you have started Keelzen without it.

- `orders.update` corrects the `email`, writes a `note` that only you see, or gives longer updates with `updatesUntil`; only [an order of a test](#try-it-without-an-account) can have shorter ones.
  A day counts up to its end in UTC, and as over as soon as it is over in the time zone of your website, or, in the admin, where you are.
  With another address the old private link ends; send the new one with `orders.resend`.
- `orders.refund` only notes the refund of such an order. Return the money yourself, in the way that it came. While [refunds are switched off](#all-sales-are-final) it is refused.
- `orders.delete id=ord_... number:=2` takes an order of a test away, of the practice PayPal, also added by hand, or of the sandbox. Without its number, or with another one, nothing is deleted (`number_mismatch`). Of real ones it takes only [an unfinished purchase](#unfinished-purchases), never an order. It waits for PayPal, so an agent calls it by
  itself and not in a `batch`.

## When something is wrong

- **The page shows the price without a button.** `products.get` has the reasons in `todo`. With Cloudflare as mail service it may be that nobody has said yet that email
  [reaches every buyer](#email).
- **The checkout says that the product cannot be bought.** It is off sale, PayPal is in sandbox mode, or the test address is older than 24 hours.
- **"PayPal does not accept the client ID and secret."** Both must be of the same app, and of the mode that you named: a live app does not work
  in the sandbox.
- **"It cannot be put on sale".** The message says what is missing: PayPal, a released version, or email that reaches buyers.
- **The buyer got no email.** `orders.get` says why under `emails`, for example that the website [is not published yet](#buyers-by-hand). Repair it, then `orders.resend`. The page after the payment had the download too.
- **The buyer asked for the links again and got nothing.** The order in **Orders**, or `emails.links` in `orders.get`, says [how that email went](#when-a-buyer-has-lost-the-link).
- **The buyer reads "This link does not work".** It was cut off in the email, or you have sent a new one since. `orders.resend` sends the one that works, and the button on that page leads to where [the buyer gets all links again](#when-a-buyer-has-lost-the-link).
- **"PayPal did not send the money back"**, or another reason after `orders.refund`: nothing was moved. Do what the message says, or make the refund in your PayPal account.
- **`orders.refund` answers `refunds_off`**, or a real order has no button **Refund**: refunds are [switched off](#all-sales-are-final). Switch them on first, or send the money back in your PayPal account.
- **A buyer has paid, and there is no order.** Find the purchase with `orders.list unfinished:=true` and call `orders.check` with its `id`: when PayPal has the payment, it becomes an order. `lastError` says when PayPal could not be asked.
- **`orders.check` answers `"gone": true`.** The purchase was not finished and nobody can pay it any more, so it was deleted. No money was taken.
- **The buyer reads that Keelzen waits for PayPal.** The payment was asked for and the answer has not come. Keelzen goes on asking; the buyer must not
  pay again.
