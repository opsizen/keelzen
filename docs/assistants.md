# Edit your site with ChatGPT or Claude

You can change your website by talking to the assistant you use already: *"We open at nine on Saturdays now"*, *"Write a page about our
new service"*. You connect it once by signing in on your own website. There is no token to copy into the assistant, and you decide whether
it may publish or only prepare changes for you.

1. [What you need](#what-you-need)
2. [Connect ChatGPT](#connect-chatgpt)
3. [Connect Claude](#connect-claude)
4. [The page that asks you](#the-page-that-asks-you)
5. [What to try first](#what-to-try-first)
6. [End the access](#end-the-access)
7. [When it does not connect](#when-it-does-not-connect)

## What you need

- **Your site on a public https address**, like `https://example.com`, on the usual port. ChatGPT and Claude open it from their own
  servers, so an address like `http://localhost:8080` does not work for them.
- **An access token of the site**, which starts with `kz_`. It is the one you sign in to the admin with. Somebody else can get their own:
  **Agents & tokens** → **New token**, with the scope `publish` and **Only for site …** ticked.
- **A plan of the assistant that allows it.** In the words of the vendors, whose pages have the current state:

| | Plan | Source |
|---|---|---|
| ChatGPT | "Custom MCP server connections and full MCP support are available for ChatGPT Business and Enterprise/Edu customers on ChatGPT web." | [OpenAI Help Center](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt) |
| Claude | "Custom connectors using remote MCP are available on Claude, Cowork, and Claude Desktop for users on Free, Pro, Max, Ultra, Team, and Enterprise plans. Free users are limited to one custom connector." | [Claude Help Center](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp) |

The address you give the assistant is that of your site with `/mcp` at the end: `https://example.com/mcp`. The admin shows it, ready to
copy, under **Agents & tokens** in the tabs **ChatGPT** and **Claude**. If your visitors see a [static copy](deploy-cloudflare.md), take the
address of the server where you edit.

## Connect ChatGPT

In a browser; the phone app cannot do it. In a Business workspace only admins and owners can create the plugin.

1. Open [Plugins](https://chatgpt.com/plugins) in ChatGPT.
2. Select the plus button, then **Add custom MCP server**.
3. Enter a name, for example the name of your site. Under **Connection** enter `https://example.com/mcp` as **Server URL**.
4. Choose **OAuth** as authentication. Leave the fields for a client ID and a secret empty.
5. Read the warning and select **I understand and want to continue**, then **Create as a plugin**.
6. Find the plugin in your plugins and install it. When ChatGPT opens a page of your website, sign in there:
   [the page that asks you](#the-page-that-asks-you).
7. Start a new chat, type `@` and select the plugin.

By default ChatGPT asks you before it changes something. OpenAI's own steps are in
[Add custom MCP server](https://developers.openai.com/api/docs/guides/custom-mcp-server).

## Connect Claude

On the web or in the desktop app. In a Team or Enterprise plan an owner first adds the connector for everybody, under
[Organization settings → Connectors](https://claude.ai/admin-settings/connectors); each member then does step 5.

1. Open [Connectors](https://claude.ai/customize/connectors) in Claude.
2. Select **Add**, then **Add custom connector**.
3. Enter `https://example.com/mcp` and select **Continue**.
4. Check the name. Leave the sign-in as Claude found it (OAuth) and select **Add**.
5. Select **Connect**. Claude opens a page of your website; sign in there: [the page that asks you](#the-page-that-asks-you).
6. In a chat select the **+** button, then **Connectors**, and switch it on.

Anthropic's own steps are in
[Get started with custom connectors](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp).

Claude Code signs in the same way: `claude mcp add --transport http my-site https://example.com/mcp`, then `/mcp` in Claude Code.
Other apps work too when they support MCP with OAuth. An app that does not takes a token in the header, as the
[README](../README.md#connect-an-agent) shows.

## The page that asks you

The page is on your own address, in English or Vietnamese. It says which app asks, where the access goes (`chatgpt.com` or `claude.ai`)
and for which website. **Check where the access goes**: anybody can write an app and call it ChatGPT.

Choose what the app may do:

| Choice | The app can |
|---|---|
| **Prepare changes, I publish them myself** (chosen for you) | change pages, texts, pictures, opening hours and the design in the draft. Visitors see it after you publish it in the admin, on the **Publish** screen. |
| **Change and publish** | do the same and put it live at once. |

In both cases it can also read, mark and delete the messages that visitors sent you, at once and without a publish. It can never change
your domains, the access tokens or who gets those messages.

Then enter your access token and select **Allow**. The app does not get your token but an access of its own, which works only for this
website and this address, and can do no more than your token can.

## What to try first

- *"What is on my website? List the pages and tell me what each one is for."* This changes nothing.
- *"We open at nine on Saturdays now. Show me the opening hours on the website and prepare the change."*
- *"Read the page about our services and make the first paragraph shorter. Show me the text before you save it."*

Then open the **Publish** screen of the admin: it lists every change, each with an **Undo**. When it looks right, publish.

## End the access

In the admin under **Agents & tokens** → **Connected apps**, each app stands with what it may do and when it was used last. **End access**
stops it at once. The journal on the same screen shows what it did, as *ChatGPT (name of your token)*.

The access also ends

- when you revoke the token that the app was connected with,
- when the app was not used for 90 days,
- when somebody uses an old key of the app again, a sign that it was copied. The journal says so, and you connect the app again.

Remove the plugin in ChatGPT or the connector in Claude too, or it keeps asking you to sign in: in Claude under
[your connectors](https://claude.ai/customize/connectors/yours), in the menu with the three dots, **Remove**.

To give an app more or less than before, end its access and connect it again.

## When it does not connect

- **The app does not find a sign-in.** Open `https://example.com/.well-known/oauth-protected-resource` in a browser: it must show a
  short text that contains your address with `/mcp`. If it does not, the domain does not lead to Keelzen yet, or the proxy in front of it does
  not pass on `/.well-known/` or the `Host` header ([Go live](../README.md#go-live)).
- **The address differs.** Use the address that visitors see. When `example.com` sends people on to `www.example.com`, take the second one.
- **"Too many tries".** Ten tries in ten minutes are allowed for each internet address. Behind a proxy that Keelzen does not know,
  everybody has the same one: set `KEELZEN_TRUST_PROXY` ([Settings](../README.md#settings)).
- **It says it cannot publish.** You chose *Prepare changes*: publish in the admin, or connect the app again with *Change and publish*.
