import { createHash, randomUUID } from 'node:crypto';
import { BaseToolkit, tool } from '@langchain/core/tools';
import { ArabyBot } from '@arabybot/sdk';

const PHONE_API = 'https://arabybot.com/api/v1/phone';
const FRESH = 5 * 60_000;

/** +966 50 123 4567, 00966501234567 → 966501234567 */
const digits = value => String(value ?? '').replace(/\D/g, '').replace(/^00/, '');

/** The model reads what a tool returns, so a refusal goes back to it as an answer instead of ending the run. */
const answering = run => async (input, config) => {
  try {
    return JSON.stringify(await run(input ?? {}, config));
  } catch (error) {
    return JSON.stringify({ error: error?.message || 'The tool did not get an answer.', ...(error?.code ? { code: error.code } : {}) });
  }
};

const make = (name, description, properties, required, run) =>
  tool(answering(run), { name, description, schema: { type: 'object', properties, required, additionalProperties: false } });

const refuse = (code, message) => Object.assign(new Error(message), { code });

/**
 * One reference per tool call and content. A run that starts again after a lost answer sends the same reference,
 * and ArabyBot returns the first message instead of sending a second one.
 */
const reference = (config, ...parts) =>
  `lc-${createHash('sha256').update(JSON.stringify([config?.toolCall?.id ?? randomUUID(), ...parts])).digest('hex').slice(0, 40)}`;

const sent = message => ({ id: message.id, to: message.to, status: message.status, ...(message.duplicate ? { duplicate: true } : {}) });

/** WhatsApp tools for a LangChain agent, over the official WhatsApp Business API. */
export class ArabyBotToolkit extends BaseToolkit {
  constructor({ key, recipients, templates, texts = true, from, client } = {}) {
    super();
    if (recipients !== 'any' && typeof recipients !== 'function' && !Array.isArray(recipients)) {
      throw new TypeError('recipients says who the agent may write to: a list of phone numbers, a function that answers true or false for a number, or "any".');
    }
    if (templates !== undefined && !Array.isArray(templates)) throw new TypeError('templates is a list of template names.');
    this.api = (client ?? new ArabyBot(key ? { sendKey: key } : {})).whatsapp;
    this.from = from;
    this.names = templates && new Set(templates);
    const numbers = Array.isArray(recipients) ? new Set(recipients.map(digits)) : null;
    this.may = recipients === 'any' ? () => true : numbers ? number => numbers.has(number) : recipients;

    const to = { type: 'string', description: 'The phone number with its country code, such as 966501234567' };
    this.tools = [
      make('whatsapp_templates', 'List the approved WhatsApp templates this business can send, with their text. {{1}}, {{2}} are the variables to fill.', {}, [],
        () => this.#templates(true)),
      make('send_whatsapp_template', 'Send an approved WhatsApp template to a customer. Use it to write first, or when the customer has not written for more than 24 hours.',
        {
          to,
          template: { type: 'string', description: 'The template\'s name, from whatsapp_templates' },
          language: { type: 'string', description: 'The template\'s language, such as ar or en' },
          variables: { type: 'array', items: { type: 'string' }, description: 'The values of {{1}}, {{2}} and so on, in order' },
        }, ['to', 'template'],
        async ({ to: phone, template, language, variables }, config) => {
          const number = await this.#number(phone);
          await this.#fits(template, language, variables);
          return sent(await this.api.sendTemplate({
            to: number, template, ...(language ? { language } : {}), ...(variables?.length ? { variables } : {}), ...(this.from ? { from: this.from } : {}),
            reference: reference(config, number, template, language, variables),
          }));
        }),
      ...(texts ? [make('send_whatsapp_text', 'Send a free text on WhatsApp. It only works within 24 hours of the customer\'s last message; after that, send a template.',
        { to, text: { type: 'string', minLength: 1, maxLength: 4096, description: 'The message, in the customer\'s language' } }, ['to', 'text'],
        async ({ to: phone, text }, config) => {
          const number = await this.#number(phone);
          return sent(await this.api.sendText({ to: number, text, ...(this.from ? { from: this.from } : {}), reference: reference(config, number, text) }));
        })] : []),
      make('whatsapp_message_status', 'Read whether a sent WhatsApp message was delivered, read or failed.',
        { id: { type: 'integer', description: 'The id the sending tool gave' } }, ['id'],
        async ({ id }) => {
          const { to: phone, status, updated_at, error } = await this.api.message(id);
          return { id, to: phone, status, updated_at, ...(error ? { error } : {}) };
        }),
      phoneTool(),
    ];
  }

  /** The approved templates this agent may use. Kept for five minutes, so a run of messages asks once. */
  async #templates(fresh) {
    if (fresh || !this.read || Date.now() - this.read.at > FRESH) {
      const { templates } = await this.api.templates({ from: this.from });
      this.read = {
        at: Date.now(),
        list: templates
          .filter(t => String(t.status).toUpperCase() === 'APPROVED' && (!this.names || this.names.has(t.name)))
          .map(({ name, language, category, body }) => ({ name, language, category, body })),
      };
    }
    return this.read.list;
  }

  /** Models invent template names and skip variables. The refusal hands them the real list, so the next try is right. */
  async #fits(name, language, variables = []) {
    const list = await this.#templates();
    const found = list.filter(t => t.name === name && (!language || t.language === language));
    if (!found.length) {
      throw refuse('no_such_template', `There is no template "${name}"${language ? ` in "${language}"` : ''} for this agent. The templates are: ${JSON.stringify(list)}`);
    }
    const wanted = body => new Set(String(body ?? '').match(/\{\{[^{}]+\}\}/g)).size;
    if (!found.some(t => wanted(t.body) === variables.length)) {
      throw refuse('variables_do_not_fit', `"${name}" needs ${wanted(found[0].body)} variables and got ${variables.length}. Its text: ${found[0].body}`);
    }
  }

  async #number(value) {
    const number = digits(value);
    if (number.length < 8 || number.length > 15) throw refuse('invalid_number', `"${String(value).slice(0, 40)}" is not a phone number with its country code.`);
    if (!(await this.may(number))) throw refuse('recipient_not_allowed', 'This agent may not write to that number.');
    return number;
  }
}

/** Reads a phone number the way people type it. Needs no key. */
export const phoneTool = () =>
  make('read_phone_number', 'Turn a phone number as a person typed it into its international form, and tell its country and whether it is a mobile. Arab countries\' local forms are understood when the country is given.',
    { number: { type: 'string', description: 'The number as it was typed' }, country: { type: 'string', description: 'Two letters, such as EG or SA, when the number has no country code' } }, ['number'],
    async ({ number, country }) => {
      const query = new URLSearchParams({ number: String(number).slice(0, 40), ...(country ? { country } : {}) });
      const response = await fetch(`${PHONE_API}?${query}`, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(15_000) });
      const answer = await response.json().catch(() => null);
      if (!answer || typeof answer.valid !== 'boolean') throw refuse('no_answer', answer?.message ?? 'The number could not be read now. Try again.');
      if (!answer.valid) return { valid: false, ...(answer.reason ? { reason: answer.reason } : {}) };
      return { valid: true, type: answer.type, country: answer.country?.name, e164: answer.e164, international: answer.international };
    });
