// Video quality: the style must be able to show what the creator asked to
// show off, Data Story only for repos with real traction, and no filler
// numbers on screen. node --test.
process.env.NODE_ENV = 'test';
process.env.GEMINI_API_KEY = '';
process.env.ANTHROPIC_API_KEY = ''; // keep keys from .env out of the tests

const test = require('node:test');
const assert = require('node:assert/strict');

const catalog = require('../pipeline/catalog');
const looks = require('../pipeline/looks');
const { recommendLook } = require('../pipeline/brief');
const { assemble, resolveLook, factsForPrompt, realNumbers } = require('../pipeline/storyboard');

const repo = (stars = 32417) => ({
  type: 'repo',
  url: 'https://github.com/honojs/hono',
  displayUrl: 'github.com/honojs/hono',
  name: 'hono',
  description: 'Web framework built on Web Standards',
  language: 'TypeScript',
  languages: [{ name: 'TypeScript', pct: 100 }],
  topics: ['web-framework'],
  license: 'MIT',
  numbers: [
    { key: 'stars', label: 'GitHub stars', value: stars },
    { key: 'forks', label: 'forks', value: 987 },
    { key: 'watchers', label: 'watchers', value: 87 },
    { key: 'languages', label: 'languages', value: 4 },
  ],
  commands: ['npm create hono@latest'],
  snippets: [{ lang: 'ts', code: "import { Hono } from 'hono'\nconst app = new Hono()" }],
  headings: ['Quick Start'],
  packageKeywords: [],
  readme: '',
});
const site = () => ({ type: 'site', url: 'https://acme.dev/', displayUrl: 'acme.dev', name: 'Acme', description: 'Ship faster', h1: 'Ship faster', headings: ['Deploy'], paragraphs: [], brand: {}, numbers: [], commands: [], snippets: [], heroDataUrl: 'data:image/jpeg;base64,AAA' });
const brief = (focus, moods = ['technical']) => ({ audience: 'Developers who would use it', feelings: ['Technical & precise'], moods, focus, platform: 'x', platformLabel: 'X / Twitter', note: '' });
const llm = (data) => async () => ({ data: { music: 'glass', reason: 'r', format: 'launch', formatReason: 'f', ...data }, model: 'fake' });

test('catalog: every style says what it can show; Data Story shows numbers only', () => {
  for (const id of catalog.ALL_STYLES) assert.ok(Array.isArray(catalog.styleInfo(id).shows), id);
  assert.deepEqual(catalog.styleInfo('datastory').shows, ['numbers']);
  assert.ok(catalog.shows('shell', 'code') && !catalog.shows('datastory', 'code'));
  assert.ok(catalog.shows('datastory', null)); // no need → anything goes
  assert.match(catalog.styleGuide('repo'), /`datastory`[^\n]*Can show: real numbers\./);
});

test('focus: the answer maps to what must be on screen, only if the product has it', () => {
  assert.equal(looks.focusNeed(repo(), brief('TypeScript router snippet')), 'code');
  assert.equal(looks.focusNeed(repo(), brief('Its 32K+ GitHub stars')), 'numbers');
  assert.equal(looks.focusNeed(repo(), brief('How fast it is to install')), null);
  assert.equal(looks.focusNeed({ ...repo(), snippets: [] }, brief('The quickstart code')), null);
  assert.equal(looks.focusNeed(site(), brief('The homepage design')), 'site');
  assert.equal(looks.focusNeed(repo(), brief('')), null);
});

test('stylist: a chart-only pick for a "show the code" brief is swapped for one that shows code', async () => {
  const b = brief('TypeScript router snippet');
  const alt = await recommendLook(repo(), b, { llm: llm({ style: 'datastory', alternative: 'shell' }) });
  assert.equal(alt.style, 'shell');
  assert.equal(alt.reason, looks.FOCUS_REASON.code);
  assert.equal(alt.alternative, null); // never offer the chart-only style back
  const noAlt = await recommendLook(repo(), b, { llm: llm({ style: 'datastory', alternative: 'datastory' }) });
  assert.ok(catalog.shows(noAlt.style, 'code'), noAlt.style);
  const fine = await recommendLook(repo(), b, { llm: llm({ style: 'blueprint', alternative: 'datastory' }) });
  assert.equal(fine.style, 'blueprint');
  assert.equal(fine.alternative, null);
});

test('Data Story: never picked by Carbon for a repo without 1,000 stars; still allowed when the creator picks it', async () => {
  const small = repo(240);
  const res = await recommendLook(small, brief('', ['technical']), { llm: llm({ style: 'datastory', alternative: 'shell' }) });
  assert.notEqual(res.style, 'datastory');
  assert.notEqual(res.source, 'llm');
  for (let i = 0; i < 40; i++) assert.notEqual(looks.pickStyle('auto', { ...small, url: `https://github.com/a/r${i}` }), 'datastory');
  assert.ok(!catalog.autoStyles(small).includes('datastory') && catalog.autoStyles(repo()).includes('datastory'));
  assert.equal(resolveLook(small, null, { style: 'datastory' }).style, 'datastory');
});

test('director: its own chart-only pick is ignored when the creator asked to see code', () => {
  const look = resolveLook(repo(), { style: 'datastory', music: 'glass' }, { brief: brief('The quickstart code') });
  assert.notEqual(look.style, 'datastory');
  assert.ok(catalog.shows(look.style, 'code'), look.style);
  assert.equal(resolveLook(repo(), { style: 'datastory' }, { brief: brief('Its 32K+ GitHub stars') }).style, 'datastory');
});

test('no-LLM brief scoring only offers styles that can show the focus', () => {
  for (let i = 0; i < 30; i++) {
    const f = { ...repo(), url: `https://github.com/a/r${i}` };
    const pick = looks.lookFromBrief(f, brief('The quickstart code', ['energetic']));
    assert.ok(catalog.shows(pick.style, 'code'), pick.style);
  }
  // A focus with no mood still yields a pick that can show it.
  const only = looks.lookFromBrief(repo(), { ...brief('The quickstart code', []), audience: 'Anyone curious', platform: 'website' });
  assert.ok(only && catalog.shows(only.style, 'code'));
  assert.equal(only.reason, looks.FOCUS_REASON.code);
});

test('numbers: the language count is never a stat, a bar or a deck number', () => {
  const f = repo();
  assert.deepEqual(realNumbers(f).map((n) => n.key), ['stars', 'forks', 'watchers']);
  assert.ok(!factsForPrompt(f).numbers.some((n) => n.key === 'languages'));
  const { storyboard, deck } = assemble(f, { statKey: 'languages' }, { watermark: false, style: 'hud' });
  assert.equal(storyboard.slot2.label, 'GITHUB STARS'); // a "languages" pick falls back to a real number
  assert.ok(!storyboard.numbers.some((n) => n.label === 'languages'));
  assert.ok(!deck.numbers.some((n) => n.label === 'languages'));
  // A brand-new repo with nothing above zero still builds.
  const empty = { ...f, numbers: f.numbers.map((n) => ({ ...n, value: 0 })) };
  assert.equal(assemble(empty, null, { watermark: true, style: 'hud' }).storyboard.slot2.kind, 'stat');
});
