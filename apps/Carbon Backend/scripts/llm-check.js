// Live check of the Claude setup: one real call for each job the video
// pipeline gives Claude, with the real prompts and schemas. Costs well under
// ₹10 in total. Run after setting ANTHROPIC_API_KEY:
//   npm run llm-check
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env'), quiet: true });
const claude = require('../lib/claude');
const { buildQuestions, recommendLook } = require('../pipeline/brief');
const { directorRequest } = require('../pipeline/storyboard');

const facts = {
  type: 'repo',
  url: 'https://github.com/honojs/hono',
  displayUrl: 'github.com/honojs/hono',
  name: 'hono',
  description: 'Web framework built on Web Standards',
  language: 'TypeScript',
  languages: [{ name: 'TypeScript', pct: 100 }],
  topics: ['web-framework', 'cloudflare-workers', 'deno', 'bun'],
  numbers: [{ key: 'stars', label: 'GitHub stars', value: 32417 }, { key: 'forks', label: 'forks', value: 987 }],
  commands: ['npm create hono@latest'],
  snippets: [{ lang: 'ts', code: "import { Hono } from 'hono'\nconst app = new Hono()\napp.get('/', (c) => c.text('Hono!'))\nexport default app" }],
  headings: ['Quick Start', 'Features', 'Documentation'],
  packageKeywords: [],
  readme: '',
};
const brief = { audience: 'Developers', feelings: ['Bold'], moods: ['bold'], focus: 'The code', platform: 'linkedin', platformLabel: 'LinkedIn', note: '' };

// Passes only if the expected model answered: a Haiku fallback after a Sonnet
// failure would otherwise look like a pass.
async function storyboard(quality, want) {
  const res = await claude.generateJson({ ...directorRequest(facts, brief, null), quality });
  console.log(`     ${quality} draft answered by ${res?.model || 'nobody'} (expected ${want})`);
  return Boolean(res?.data?.tagline) && res.model === want;
}

async function check(label, run) {
  const started = Date.now();
  try {
    const ok = await run();
    console.log(`${ok ? 'OK  ' : 'FAIL'} ${label} (${((Date.now() - started) / 1000).toFixed(1)}s)`);
    return ok;
  } catch (err) {
    console.log(`FAIL ${label}: ${err.message}`);
    return false;
  }
}

(async () => {
  if (!claude.configured()) {
    console.log('ANTHROPIC_API_KEY is not set (in the environment or apps/Carbon Backend/.env).');
    process.exit(1);
  }
  console.log(`Models: questions ${claude.MODELS.fast()}, free drafts ${claude.MODELS.free()}, customer drafts ${claude.MODELS.customer()}`);
  // Claude only (no Gemini backup), so a Claude problem can't hide.
  const results = [
    await check('4 questions', async () => (await buildQuestions(facts, { llm: claude.generateJson })).usedLlm),
    await check('recommended look', async () => (await recommendLook(facts, brief, { llm: claude.generateJson }))?.source === 'llm'),
    await check('storyboard, free draft', () => storyboard('free', claude.MODELS.free())),
    await check('storyboard, customer draft', () => storyboard('customer', claude.MODELS.customer())),
  ];
  process.exit(results.every(Boolean) ? 0 : 1);
})();
