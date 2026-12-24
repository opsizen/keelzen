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
- **What you sign in to the admin with**: your email and password, or a key of the site, also called access token, which starts with `kz_`. An
  admin gives somebody else an access of their own on the screen [**People**](people.md).
- **A plan of the assistant that allows it.** In the words of the vendors, whose pages have the current state:

| | Plan | Source |
|---|---|---|
| ChatGPT | "Custom MCP server connections and full MCP support are available for ChatGPT Business and Enterprise/Edu customers on ChatGPT web." | [OpenAI Help Center](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt) |
| Claude | "Custom connectors using remote MCP are available on Claude, Cowork, and Claude Desktop for users on Free, Pro, Max, Ultra, Team, and Enterprise plans. Free users are limited to one custom connector." | [Claude Help Center](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp) |

As of December 2026, a free ChatGPT account cannot add your website: [OpenAI's page](https://help.openai.com/en/articles/12584461-developer-mode-and-mcp-connectors) names
Business and Enterprise/Edu only, in the browser, and [its guide](https://developers.openai.com/api/docs/guides/custom-mcp-server) offers OAuth or no authentication, no key. A free Claude account
can add one connector; besides OAuth, [Claude's page](https://support.claude.com/en/articles/11175166-getting-started-with-custom-connectors) describes a key that is sent as
`Authorization: Bearer <key>`. That way with a key is what the page says; we have not tried it ourselves yet.

The address you give the assistant is that of your site with `/mcp` at the end: `https://example.com/mcp`. The admin leads through the same
steps, with the address ready to copy: **Assistants & keys**, **Connect an assistant**, then **ChatGPT** or **Claude**. If your visitors see
a [static copy](deploy-cloudflare.md), take the address of the server where you edit.

## Connect ChatGPT

In a browser; the phone app cannot do it. In a Business workspace only admins and owners can create the plugin.

1. Open [Plugins](https://chatgpt.com/plugins) in ChatGPT.
2. Select the plus button, then **Add custom MCP server**.
3. Enter a name, for example the name of your site. Under **Connection** enter the address of
   your website for assistants, `https://example.com/mcp`.
4. Choose **OAuth** as authentication. Leave the fields for a client ID and a secret empty.
5. Read the warning, tick **I understand and want to continue** and select **Create as a plugin**.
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
Other apps work too when they support MCP with OAuth and take the answer at an address that starts with `https://`, or with `http://` on your
own computer (`localhost`, `127.0.0.1` or `[::1]`). An app that takes it at an address of its own kind, like `cursor://…`, cannot sign in this
way. That app, and one without OAuth, takes a key in the header, as the [README](../README.md#connect-an-agent) shows. In the admin **Another
program**, beside **ChatGPT** and **Claude**, makes the key and the settings for Claude Code, Cursor and others.

## The page that asks you

The page is on your own address, in the language of your browser when Keelzen speaks it. It says which app asks, where the access goes
(`chatgpt.com` or `claude.ai`) and for which website. **Check where the access goes**: anybody can write an app and call it ChatGPT.

Choose what the app may do:

| Choice | The app can |
|---|---|
| **Prepare changes, I publish them myself** (chosen for you) | change pages, texts, pictures, opening hours and the design in the draft. Visitors see it after you select **Publish** in the admin. |
| **Change and publish** | do the same and put it live at once. |

In both cases it can also read, mark and delete the messages that visitors sent you, at once and without a publish. It can never change
your domains, the keys or who gets those messages.

Then enter your email and password, or your key, and select **Allow**. The app gets neither but an access of its own, which works only
for this website and this address, and can never do more than you may.

## What to try first

- *"What is on my website? List the pages and tell me what each one is for."* This changes nothing.
- *"We open at nine on Saturdays now. Show me the opening hours on the website and prepare the change."*
- *"Read the page about our services and make the first paragraph shorter. Show me the text before you save it."*

Then open the admin. At the top, on a phone at the foot, it says how many changes are not live yet; **Publish** beside it lists each one
with the old and the new text, and an arrow that takes it back. When it looks right, publish.

## End the access

In the admin **Assistants & keys** lists the **Connected assistants**, each with what it may do, what it did last and when. **End access**
stops it at once. With a role below Admin you see your own there, and each other assistant that changed something, without that button: an
admin ends its access. **All its changes** leads to everything it changed, where you can take back each one. **Technical log** at the end of the
screen has every command, as *ChatGPT (your name)*, or with the name of the key.

The access also ends

- when you choose a new password, or an admin removes you or signs you out everywhere,
- when you end the key that the app was connected with,
- when the app was not used for 90 days,
- when somebody uses an old key of the app again, a sign that it was copied. The log says so, and you connect the app again.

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
