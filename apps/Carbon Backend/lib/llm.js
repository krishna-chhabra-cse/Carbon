// ============================================================
//  lib/llm.js — The one JSON call every pipeline step uses.
//
//  Claude first when ANTHROPIC_API_KEY is set (lib/claude.js picks Haiku or
//  Sonnet), then Gemini when GEMINI_API_KEY is set, inside the same overall
//  deadline. Returns { data, model } or null, and callers fall back to copy
//  built straight from the facts.
// ============================================================

const claude = require('./claude');
const gemini = require('./gemini');

// While another provider follows, the current one gets this share of the time left.
const PROVIDER_SHARE = 0.65;

async function generateJson(opts) {
  const { deadline = Infinity, now = Date.now } = opts;
  const started = now();
  const providers = opts.providers || [claude.generateJson, gemini.generateJson];
  for (const [idx, call] of providers.entries()) {
    const left = deadline - (now() - started);
    if (left <= 0) return null;
    const share = idx < providers.length - 1 && Number.isFinite(left) ? Math.floor(left * PROVIDER_SHARE) : left;
    const res = await call({ ...opts, deadline: share }).catch(() => null);
    if (res) return res;
  }
  return null;
}

module.exports = { generateJson };
