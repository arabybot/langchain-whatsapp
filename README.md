# WhatsApp tools for LangChain

Give a [LangChain](https://docs.langchain.com/oss/javascript/langchain/overview) agent a WhatsApp number. It sends your approved templates and answers customers over the official WhatsApp Business API, through [ArabyBot](https://arabybot.com/?lang=en), a Meta Business Partner. You decide in code who it may write to.

```bash
npm install github:arabybot/langchain-whatsapp @langchain/core
```

```js
import { createAgent } from 'langchain';
import { ArabyBotToolkit } from '@arabybot/langchain';

const whatsapp = new ArabyBotToolkit({
  key: process.env.ARABYBOT_SEND_KEY,
  recipients: ['966501234567'],
});

const agent = createAgent({ model, tools: whatsapp.getTools() });

await agent.invoke({
  messages: [{ role: 'user', content: 'Tell Sara (+966 50 123 4567) that order 1042 is on its way.' }],
});
```

The agent reads your templates, picks `order_shipped`, fills in Sara and 1042, and sends it.

## The tools

| Tool | What it does |
| --- | --- |
| `whatsapp_templates` | Lists your approved templates with their text |
| `send_whatsapp_template` | Sends a template, to write first or after 24 hours of silence |
| `send_whatsapp_text` | Sends a free text within 24 hours of the customer's last message |
| `whatsapp_message_status` | Tells whether a message was delivered, read or failed |
| `read_phone_number` | Turns `0100 123 4567` into `+201001234567`, for 22 Arab countries. Needs no key |

They take and return plain JSON, so they work with any model that can call tools, in LangChain.js and LangGraph.js.

## Who the agent may write to

A message somebody pastes into a chat can talk a model into writing to a stranger. So `recipients` has no default, and the check is in code, where the model cannot reach it:

```js
// These people only
recipients: ['966501234567', '201001234567']

// Your own rule, for example only customers with an open order
recipients: async number => Boolean(await db.openOrder(number))

// Anyone. Only for an agent that nobody outside your team talks to
recipients: 'any'
```

Two more limits:

- `templates: ['order_shipped']` shows the agent these templates and no others.
- `texts: false` leaves out free texts, so everything it sends is wording you had approved.

A refused number comes back to the model as `{"error": …, "code": "recipient_not_allowed"}`, and nothing is sent.

Models also invent template names and leave variables out. The package checks both against your approved templates before it sends, and answers with the real list, so the model's next try is right.

## Sending once

Each tool call carries its own reference. When a run is repeated after a lost answer, ArabyBot returns the first message with `"duplicate": true` and sends nothing. A new tool call is a new message.

## The phone number reader on its own

```js
import { phoneTool } from '@arabybot/langchain';

await phoneTool().invoke({ number: '٠١٠٠ ١٢٣ ٤٥٦٧', country: 'EG' });
// {"valid":true,"type":"mobile","country":"Egypt","e164":"+201001234567","international":"+20 10 01234567"}
```

## Options

| Option | |
| --- | --- |
| `key` | Your send key, `abk_…`. Default: the `ARABYBOT_SEND_KEY` environment variable |
| `recipients` | Required. Numbers, a function, or `'any'` |
| `templates` | The only templates the agent may use. Default: all approved ones |
| `texts` | Free texts inside the 24-hour window. Default: `true` |
| `from` | The number to send from, when the account has more than one |
| `client` | An `ArabyBot` client from [`@arabybot/sdk`](https://www.npmjs.com/package/@arabybot/sdk), instead of `key` |

## What you need

An ArabyBot account with a WhatsApp number connected, and a send key from **Developer tools** in the dashboard. The [plans and prices](https://arabybot.com/pricing?lang=en) are on our site. Meta charges for template messages by the recipient's country.

Node.js 20 or newer, `@langchain/core` 1.x. Use it on a server: the key must not reach a browser.

This package is for agents you build yourself. LangChain is a trademark of LangChain, Inc., which has no part in this package.

## Help

Guide in Arabic, English and French: [arabybot.com/integrations/langchain](https://arabybot.com/integrations/langchain?lang=en). Questions: [support@arabybot.com](mailto:support@arabybot.com) or an [issue](https://github.com/arabybot/langchain-whatsapp/issues).

MIT licence.
