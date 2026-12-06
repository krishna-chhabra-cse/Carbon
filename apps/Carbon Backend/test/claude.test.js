// Claude writes the questions and storyboards: Haiku for fast calls and free
// drafts, Sonnet for customers' drafts, Gemini as backup. No network: the
// Claude client and the providers are faked. node --test.
process.env.NODE_ENV = 'test';
process.env.GEMINI_API_KEY = '';
process.env.ANTHROPIC_API_KEY = ''; // keep keys from .env out of the tests
for (const k of ['CLAUDE_FAST_MODEL', 'CLAUDE_FREE_MODEL', 'CLAUDE_CUSTOMER_MODEL']) delete process.env[k];

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');

const claude = require('../lib/claude');
const llm = require('../lib/llm');
const { RESPONSE_SCHEMA, schemaFor, buildStoryboard } = require('../pipeline/storyboard');
const { QUESTION_SCHEMA, LOOK_SCHEMA } = require('../pipeline/brief');

const base = { system: 'sys', user: 'facts', schema: { type: 'OBJECT', properties: { tagline: { type: 'STRING' } }, required: ['tagline'] }, retries: [0], tag: 'test' };
const reply = (data, extra = {}) => ({
  stop_reason: 'end_turn',
  content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: JSON.stringify(data) }],
  usage: { input_tokens: 10, output_tokens: 5 },
  ...extra,
});
// A fake client: answers come from `script` in order (objects are returned, errors thrown).
function fakeClient(script) {
  const calls = [];
  return {
    calls,
    messages: {
      create: async (body, opts) => {
        calls.push({ body, opts });
        const next = script.shift();
        if (next instanceof Error) throw next;
        return next;
      },
    },
  };
}
const apiError = (status) => Object.assign(new Error(`status ${status}`), { status });

// Every object closed, every required key exists, types in lowercase.
function walk(s, path = 'root') {
  if (s.type) assert.equal(s.type, s.type.toLowerCase(), `${path}: lowercase type`);
  if (s.properties) {
    assert.equal(s.additionalProperties, false, `${path}: closed object`);
    for (const k of s.required || []) assert.ok(k in s.properties, `${path}: required ${k} exists`);
    for (const [k, v] of Object.entries(s.properties)) walk(v, `${path}.${k}`);
  }
  if (s.items) walk(s.items, `${path}[]`);
}

test('every real schema converts to valid structured-output JSON Schema', () => {
  for (const [name, s] of Object.entries({ RESPONSE_SCHEMA, chosen: schemaFor('tour'), QUESTION_SCHEMA, LOOK_SCHEMA })) {
    const out = claude.toJsonSchema(s);
    assert.equal(out.type, 'object', name);
    walk(out, name);
  }
  // Enums and descriptions survive.
  const look = claude.toJsonSchema(LOOK_SCHEMA);
  assert.ok(Array.isArray(look.properties.format.enum));
});

test('model choice: Haiku for questions and free drafts, Sonnet for customers', () => {
  assert.deepEqual(claude.modelsFor({ fast: true }), ['claude-haiku-5-5']);
  assert.deepEqual(claude.modelsFor({ quality: 'free' }), ['claude-haiku-5-5']);
  assert.deepEqual(claude.modelsFor({ quality: 'customer' }), ['claude-sonnet-5-5', 'claude-haiku-5-5'], 'falls back to Haiku');
  process.env.CLAUDE_CUSTOMER_MODEL = 'claude-opus-5-5';
  assert.equal(claude.modelsFor({ quality: 'customer' })[0], 'claude-opus-5-5');
  delete process.env.CLAUDE_CUSTOMER_MODEL;
  assert.deepEqual(claude.thinkingOff('claude-haiku-5-5'), { type: 'disabled' });
  assert.deepEqual(claude.thinkingOff('claude-sonnet-5-5'), { type: 'between_tools' });
  assert.equal(claude.thinkingOff('claude-opus-5-5'), undefined);
});

test('a customer storyboard goes to Sonnet with a JSON schema and no temperature', async () => {
  const client = fakeClient([reply({ tagline: 'Fast.' })]);
  const res = await claude.generateJson({ ...base, temperature: 0.6, quality: 'customer', client });
  assert.deepEqual(res, { data: { tagline: 'Fast.' }, model: 'claude-sonnet-5-5' });
  const { body, opts } = client.calls[0];
  assert.equal(body.model, 'claude-sonnet-5-5');
  assert.equal(body.system, 'sys');
  assert.deepEqual(body.messages, [{ role: 'user', content: 'facts' }]);
  assert.equal(body.output_config.format.type, 'json_schema');
  assert.equal(body.output_config.format.schema.properties.tagline.type, 'string');
  assert.equal(body.output_config.effort, 'medium');
  assert.equal('temperature' in body, false, 'Haiku 5.5 rejects sampling parameters');
  assert.equal('thinking' in body, false, 'storyboards keep adaptive thinking');
  assert.equal(opts.maxRetries, 0);
});

test('fast calls use Haiku with thinking off and low effort', async () => {
  const client = fakeClient([reply({ tagline: 'x' })]);
  await claude.generateJson({ ...base, fast: true, client });
  const { body } = client.calls[0];
  assert.equal(body.model, 'claude-haiku-5-5');
  assert.deepEqual(body.thinking, { type: 'disabled' });
  assert.equal(body.output_config.effort, 'low');
  assert.equal(body.max_tokens, 4000);
});

test('refusals, cut-off answers and bad requests move to the next model', async () => {
  for (const first of [reply({}, { stop_reason: 'refusal' }), reply({}, { stop_reason: 'max_tokens' }), apiError(400)]) {
    const client = fakeClient([first, reply({ tagline: 'backup' })]);
    const res = await claude.generateJson({ ...base, quality: 'customer', client });
    assert.equal(res.model, 'claude-haiku-5-5');
    assert.deepEqual(client.calls.map((c) => c.body.model), ['claude-sonnet-5-5', 'claude-haiku-5-5']);
  }
  // Nothing left to try → null (callers use the no-AI fallback).
  assert.equal(await claude.generateJson({ ...base, client: fakeClient([apiError(400)]) }), null);
  assert.equal(await claude.generateJson({ ...base, client: fakeClient([{ stop_reason: 'end_turn', content: [{ type: 'text', text: 'not json' }] }]) }), null);
});

test('overloads and rate limits are retried on the same model', async () => {
  for (const status of [429, 529, 500]) {
    const client = fakeClient([apiError(status), reply({ tagline: 'ok' })]);
    const res = await claude.generateJson({ ...base, retries: [0, 1], client });
    assert.equal(res.data.tagline, 'ok', String(status));
    assert.equal(client.calls.length, 2);
  }
});

test('the deadline caps the whole call', async () => {
  let t = 0;
  const now = () => t;
  const client = { messages: { create: async () => { t += 9000; throw apiError(529); } } };
  assert.equal(await claude.generateJson({ ...base, retries: [0, 4000], deadline: 12000, client, now }), null);
});

test('a timeout is not retried: the next model gets the time that is left', async () => {
  let t = 0;
  const now = () => t;
  const calls = [];
  const client = {
    messages: {
      create: async (body, opts) => {
        calls.push({ model: body.model, timeout: opts.timeout });
        if (body.model === 'claude-sonnet-5-5') { t += opts.timeout; throw Object.assign(new Error('Request timed out.'), { name: 'APIConnectionTimeoutError' }); }
        t += 2000;
        return reply({ tagline: 'haiku' });
      },
    },
  };
  const res = await claude.generateJson({ ...base, retries: [0, 4000], timeout: 90000, deadline: 100000, quality: 'customer', client, now });
  assert.equal(res.model, 'claude-haiku-5-5');
  // Sonnet tried once, capped at 70% of the deadline; Haiku got the other 30%.
  assert.deepEqual(calls, [{ model: 'claude-sonnet-5-5', timeout: 70000 }, { model: 'claude-haiku-5-5', timeout: 30000 }]);
});

test('without a key Claude is skipped', async () => {
  assert.equal(claude.configured(), false);
  assert.equal(await claude.generateJson(base), null);
});

test('llm: Claude first, Gemini as backup within the same deadline', async () => {
  let t = 0;
  const now = () => t;
  const seen = [];
  const slowFail = async (o) => { seen.push(['claude', o.deadline]); t += 4000; return null; };
  const gem = async (o) => { seen.push(['gemini', o.deadline]); return { data: { tagline: 'g' }, model: 'gemini' }; };
  const res = await llm.generateJson({ ...base, deadline: 10000, now, providers: [slowFail, gem] });
  assert.equal(res.model, 'gemini');
  // Claude gets 65% of the time while Gemini is still to come; Gemini gets the rest.
  assert.deepEqual(seen, [['claude', 6500], ['gemini', 6000]]);

  let gemCalled = false;
  const ok = await llm.generateJson({ ...base, providers: [async () => ({ data: {}, model: 'claude-haiku-5-5' }), async () => { gemCalled = true; }] });
  assert.equal(ok.model, 'claude-haiku-5-5');
  assert.equal(gemCalled, false);
  // A provider that throws counts as a miss, not a crash.
  assert.equal(await llm.generateJson({ ...base, providers: [async () => { throw new Error('x'); }] }), null);
});

test('the storyboard asks for the right quality, and the worker picks it per user', async () => {
  const asked = [];
  const facts = { type: 'repo', url: 'https://github.com/a/b', displayUrl: 'github.com/a/b', name: 'b', description: 'd', language: 'Go', languages: [], topics: [], numbers: [], commands: [], snippets: [], headings: [], packageKeywords: [], readme: '' };
  const spy = async (o) => { asked.push(o.quality); return null; };
  await buildStoryboard(facts, { watermark: true, llm: spy });
  await buildStoryboard(facts, { watermark: true, llm: spy, quality: 'customer' });
  assert.deepEqual(asked, ['free', 'customer']);

  const { db } = require('../lib/db');
  const { qualityFor } = require('../pipeline/worker');
  const id = (p) => `${p}-${crypto.randomUUID()}`;
  const free = id('free');
  const buyer = id('buyer');
  const pastBuyer = id('past');
  db.prepare('INSERT INTO users (id, credits) VALUES (?, 0), (?, 3), (?, 0)').run(free, buyer, pastBuyer);
  db.prepare("INSERT INTO payments (order_id, user_id, pack, amount, credits, status) VALUES (?, ?, 'single', 9900, 1, 'paid')").run(id('order'), pastBuyer);
  assert.equal(qualityFor(free), 'free');
  assert.equal(qualityFor(buyer), 'customer');
  assert.equal(qualityFor(pastBuyer), 'free', 'Sonnet only while holding unused credits');
  assert.equal(qualityFor('nobody'), 'free');

  // At most SONNET_DRAFTS_PER_DAY (5) Sonnet drafts a day; failed ones don't count.
  const job = db.prepare("INSERT INTO video_jobs (id, user_id, input_url, input_type, tier, status, quality) VALUES (?, ?, 'https://x.dev', 'website', 'free', ?, 'customer')");
  job.run(id('err'), buyer, 'error');
  for (let i = 0; i < 4; i++) job.run(id('job'), buyer, 'done');
  assert.equal(qualityFor(buyer), 'customer', '4 today');
  job.run(id('job'), buyer, 'done');
  assert.equal(qualityFor(buyer), 'free', '5 today: the rest are written by Haiku');
});
