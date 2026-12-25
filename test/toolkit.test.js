import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ToolMessage } from '@langchain/core/messages';
import { convertToOpenAITool } from '@langchain/core/utils/function_calling';
import { ArabyBot } from '@arabybot/sdk';
import { ArabyBotToolkit, phoneTool } from '../index.js';

const TEMPLATES = [
  { name: 'order_shipped', language: 'ar', category: 'UTILITY', status: 'APPROVED', body: 'أهلًا {{1}}، طلبك {{2}} في الطريق.', example: {} },
  { name: 'eid_offer', language: 'ar', category: 'MARKETING', status: 'APPROVED', body: 'عرض العيد', example: {} },
  { name: 'draft', language: 'ar', category: 'UTILITY', status: 'PENDING', body: '…', example: {} },
];

/** ArabyBot's API as its documentation describes it. */
function api() {
  const calls = [];
  const seen = new Map();
  const answer = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  const fetch = async (url, { method, body }) => {
    const path = new URL(url).pathname.replace('/api/v1', '');
    const sent = body ? JSON.parse(body) : null;
    calls.push({ method, path, sent });
    if (path === '/templates') return answer(200, { success: true, templates: TEMPLATES });
    if (path === '/messages/77') return answer(200, { success: true, id: 77, message_id: 'wamid', to: '966501234567', status: 'read', reference: null, created_at: 'x', updated_at: '2026-12-25 03:00:00' });
    if (path === '/messages/text' && sent.text === 'late') return answer(422, { success: false, error_code: 'WINDOW_CLOSED', message: 'مرّت 24 ساعة', message_en: 'More than 24 hours have passed since the customer\'s last message.' });
    const duplicate = seen.has(sent.reference);
    if (!duplicate) seen.set(sent.reference, 9000 + seen.size);
    return answer(200, { success: true, id: seen.get(sent.reference), message_id: 'wamid', status: 'accepted', to: sent.to, ...(duplicate ? { duplicate: true } : {}) });
  };
  return { calls, client: new ArabyBot({ sendKey: 'abk_example', fetch, maxRetries: 0 }) };
}

const kit = (options = {}) => {
  const { calls, client } = api();
  const tools = Object.fromEntries(new ArabyBotToolkit({ client, recipients: ['+966 50 123 4567'], ...options }).getTools().map(t => [t.name, t]));
  return { calls, tools, run: async (name, args) => JSON.parse(await tools[name].invoke(args)) };
};

test('says who the agent may write to, or does not start', () => {
  assert.throws(() => new ArabyBotToolkit({ key: 'abk_example' }), /recipients/);
  assert.throws(() => new ArabyBotToolkit({ key: 'abk_example', recipients: 'everyone' }), /recipients/);
});

test('every tool has a name, a description and a schema a model can read', () => {
  const { tools } = kit();
  assert.deepEqual(Object.keys(tools), ['whatsapp_templates', 'send_whatsapp_template', 'send_whatsapp_text', 'whatsapp_message_status', 'read_phone_number']);
  for (const t of Object.values(tools)) {
    const { function: f } = convertToOpenAITool(t);
    assert.match(f.name, /^[a-z_]{3,64}$/);
    assert.ok(f.description.length > 30 && f.description.length < 400);
    assert.equal(f.parameters.type, 'object');
  }
});

test('lists approved templates only, and only the ones allowed', async () => {
  assert.deepEqual((await kit().run('whatsapp_templates', {})).map(t => t.name), ['order_shipped', 'eid_offer']);
  assert.deepEqual((await kit({ templates: ['order_shipped'] }).run('whatsapp_templates', {})).map(t => t.name), ['order_shipped']);
});

test('sends a template with its variables', async () => {
  const { calls, run } = kit();
  const answer = await run('send_whatsapp_template', { to: '00966 50 123 4567', template: 'order_shipped', language: 'ar', variables: ['سارة', '1042'] });
  assert.equal(answer.status, 'accepted');
  const { reference, ...rest } = calls.at(-1).sent;
  assert.deepEqual(rest, { to: '966501234567', template: 'order_shipped', language: 'ar', variables: ['سارة', '1042'] });
  assert.match(reference, /^lc-[0-9a-f]{40}$/);
});

test('the same tool call never sends twice', async () => {
  const { tools } = kit();
  const call = { type: 'tool_call', id: 'call_1', name: 'send_whatsapp_text', args: { to: '966501234567', text: 'Hello' } };
  const first = await tools.send_whatsapp_text.invoke(call);
  assert.ok(ToolMessage.isInstance(first));
  assert.equal(first.tool_call_id, 'call_1');
  const again = JSON.parse((await tools.send_whatsapp_text.invoke(call)).content);
  assert.equal(again.duplicate, true);
  assert.equal(again.id, JSON.parse(first.content).id);
  const other = JSON.parse((await tools.send_whatsapp_text.invoke({ ...call, id: 'call_2' })).content);
  assert.equal(other.duplicate, undefined);
});

test('refuses numbers and templates outside the lists before calling ArabyBot', async () => {
  const { calls, run } = kit({ templates: ['order_shipped'] });
  assert.equal((await run('send_whatsapp_text', { to: '201001234567', text: 'Hi' })).code, 'recipient_not_allowed');
  assert.equal((await run('send_whatsapp_text', { to: 'Sara', text: 'Hi' })).code, 'invalid_number');
  assert.equal(calls.length, 0);
  assert.equal((await run('send_whatsapp_template', { to: '966501234567', template: 'eid_offer' })).code, 'no_such_template');
  assert.deepEqual(calls.map(c => c.path), ['/templates']);
});

test('an invented template or a missing variable is answered with the real ones, and nothing is sent', async () => {
  const { calls, run } = kit();
  const invented = await run('send_whatsapp_template', { to: '966501234567', template: 'order_status', variables: ['1042'] });
  assert.equal(invented.code, 'no_such_template');
  assert.match(invented.error, /order_shipped.*طلبك/s);
  assert.doesNotMatch(invented.error, /draft/);
  const short = await run('send_whatsapp_template', { to: '966501234567', template: 'order_shipped', variables: ['1042'] });
  assert.equal(short.code, 'variables_do_not_fit');
  assert.match(short.error, /needs 2 variables and got 1/);
  assert.equal((await run('send_whatsapp_template', { to: '966501234567', template: 'order_shipped', language: 'fr' })).code, 'no_such_template');
  assert.equal(calls.filter(c => c.sent).length, 0);
  assert.equal(calls.length, 1); // the list was read once for three tries
});

test('a function can decide, and texts can be turned off', async () => {
  const asked = [];
  const { run, tools } = kit({ texts: false, recipients: async number => { asked.push(number); return number.startsWith('20'); } });
  assert.equal(tools.send_whatsapp_text, undefined);
  assert.equal((await run('send_whatsapp_template', { to: '+20 100 123 4567', template: 'order_shipped', variables: ['سارة', '1042'] })).status, 'accepted');
  assert.equal((await run('send_whatsapp_template', { to: '966501234567', template: 'order_shipped' })).code, 'recipient_not_allowed');
  assert.deepEqual(asked, ['201001234567', '966501234567']);
});

test('a refusal from ArabyBot reaches the model as an answer', async () => {
  const answer = await kit().run('send_whatsapp_text', { to: '966501234567', text: 'late' });
  assert.equal(answer.code, 'WINDOW_CLOSED');
  assert.ok(answer.error.length > 10);
});

test('reads a message\'s status', async () => {
  assert.deepEqual(await kit().run('whatsapp_message_status', { id: 77 }), { id: 77, to: '966501234567', status: 'read', updated_at: '2026-12-25 03:00:00' });
});

test('a missing argument is refused by the schema', async () => {
  await assert.rejects(() => kit().tools.send_whatsapp_text.invoke({ to: '966501234567' }));
});

test('reads a phone number as people type it (live)', { skip: !process.env.LIVE }, async () => {
  const read = async args => JSON.parse(await phoneTool().invoke(args));
  assert.deepEqual(await read({ number: '٠١٠٠ ١٢٣ ٤٥٦٧', country: 'EG' }), { valid: true, type: 'mobile', country: 'Egypt', e164: '+201001234567', international: '+20 10 01234567' });
  assert.equal((await read({ number: '0100', country: 'EG' })).valid, false);
  assert.equal((await read({ number: '0501234567' })).reason, 'country_needed');
});
