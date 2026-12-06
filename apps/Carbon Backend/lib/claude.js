// ============================================================
//  lib/claude.js — One structured-output call to Claude.
//
//  Same contract as lib/gemini.js: generateJson({ system, user, schema, … })
//  returns { data, model } or null (no key, refusal, out of time, every
//  model failed), so callers always have a fallback path.
//
//  Which model writes what:
//    - fast calls (the 4 questions, the recommended look; someone is
//      waiting): Haiku, thinking off.
//    - the storyboard for a free user's draft: Haiku.
//    - the storyboard for a customer holding unused credits: Sonnet (up to
//      SONNET_DRAFTS_PER_DAY a day, see pipeline/worker.js qualityFor).
//  An unlocked HD video re-renders its draft's storyboard, so the model is
//  chosen when the draft is written. Override with CLAUDE_FAST_MODEL,
//  CLAUDE_FREE_MODEL, CLAUDE_CUSTOMER_MODEL.
//
//  Schemas are written in Gemini's format (type: 'STRING' …) and converted
//  here to JSON Schema for structured outputs. Haiku 5.5 rejects sampling
//  parameters, so `temperature` is ignored.
// ============================================================

const MODELS = {
  fast: () => process.env.CLAUDE_FAST_MODEL || 'claude-haiku-5-5',
  free: () => process.env.CLAUDE_FREE_MODEL || 'claude-haiku-5-5',
  customer: () => process.env.CLAUDE_CUSTOMER_MODEL || 'claude-sonnet-5-5',
};
const MIN_ATTEMPT_MS = 1500;
// When another model follows, this one gets this share of the time left, so
// the fallback (and Gemini after it, see lib/llm.js) still has a real chance.
const MODEL_SHARE = 0.7;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const configured = () => Boolean(process.env.ANTHROPIC_API_KEY);

// The model for a call, then a cheaper one to fall back to.
function modelsFor({ fast = false, quality = 'free' } = {}) {
  const first = fast ? MODELS.fast() : quality === 'customer' ? MODELS.customer() : MODELS.free();
  return [...new Set([first, MODELS.free()])];
}

// Gemini schema → JSON Schema (lowercase types, every object closed).
function toJsonSchema(s) {
  if (!s || typeof s !== 'object') return s;
  const out = {};
  if (s.type) out.type = String(s.type).toLowerCase();
  if (s.description) out.description = s.description;
  if (Array.isArray(s.enum)) out.enum = s.enum;
  if (s.items) out.items = toJsonSchema(s.items);
  if (s.properties) {
    out.properties = Object.fromEntries(Object.entries(s.properties).map(([k, v]) => [k, toJsonSchema(v)]));
    out.required = (s.required || []).filter((k) => k in s.properties);
    out.additionalProperties = false;
  }
  return out;
}

// Turning thinking off is spelled differently per model; Opus can't.
function thinkingOff(model) {
  if (/opus-5-5/.test(model)) return undefined;
  if (/sonnet-5-5/.test(model)) return { type: 'between_tools' };
  return { type: 'disabled' };
}

let shared = null;
function defaultClient() {
  if (!shared) {
    const Anthropic = require('@anthropic-ai/sdk');
    const Client = Anthropic.default || Anthropic;
    // Retries are handled below so they stay inside the caller's deadline.
    shared = new Client({ apiKey: process.env.ANTHROPIC_API_KEY, maxRetries: 0 });
  }
  return shared;
}

// Brief overloads and rate limits are worth another try on the same model.
// Timeouts and bad requests aren't: move on to the next model instead, so a
// slow model can't use up the whole deadline.
const retryable = (err) => {
  const status = err?.status;
  return status === 429 || status === 529 || (status >= 500 && status < 600);
};

async function generateJson({
  system,
  user,
  schema,
  tag = 'claude',
  retries = [0, 4000, 12000],
  timeout = 60000,
  deadline = Infinity,
  fast = false,
  quality = 'free',
  client,
  now = Date.now,
}) {
  if (!configured() && !client) return null;
  const api = client || defaultClient();
  const started = now();
  const totalLeft = () => deadline - (now() - started);
  const format = { type: 'json_schema', schema: toJsonSchema(schema) };
  const models = modelsFor({ fast, quality });

  for (const [idx, model] of models.entries()) {
    const sliceStart = now();
    const slice = idx < models.length - 1 ? totalLeft() * MODEL_SHARE : totalLeft();
    const left = () => slice - (now() - sliceStart);
    const body = {
      model,
      max_tokens: fast ? 4000 : 16000,
      system,
      messages: [{ role: 'user', content: user }],
      output_config: { effort: fast ? 'low' : 'medium', format },
    };
    if (fast) {
      const off = thinkingOff(model);
      if (off) body.thinking = off;
    }
    for (let i = 0; i < retries.length; i++) {
      const wait = retries[i];
      if (left() - wait < MIN_ATTEMPT_MS) {
        console.warn(`[${tag}] ${model} out of time after ${now() - started}ms`);
        break; // the next model (if any) gets what is left
      }
      if (wait) await sleep(wait);
      const attemptStarted = now();
      try {
        const res = await api.messages.create(body, { timeout: Math.min(timeout, left()), maxRetries: 0 });
        if (res.stop_reason === 'refusal' || res.stop_reason === 'max_tokens') {
          console.warn(`[${tag}] ${model} stopped: ${res.stop_reason}`);
          break; // try the next model
        }
        const text = (res.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('');
        const data = JSON.parse(text);
        const u = res.usage || {};
        console.log(`[${tag}] ${model} answered in ${now() - attemptStarted}ms (${u.input_tokens ?? '?'} in / ${u.output_tokens ?? '?'} out tokens)`);
        return { data, model };
      } catch (err) {
        console.warn(`[${tag}] ${model} failed after ${now() - attemptStarted}ms: ${err?.status || ''} ${err?.message || err}`);
        if (!retryable(err)) break; // try the next model
      }
    }
  }
  return null;
}

module.exports = { generateJson, toJsonSchema, modelsFor, thinkingOff, configured, MODELS };
