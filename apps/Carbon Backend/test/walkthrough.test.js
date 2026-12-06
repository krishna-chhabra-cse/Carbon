// Live Demo: recording a walkthrough of the creator's site, attaching it to the
// storyboard, and the link picker the recorder uses. node --test.
process.env.NODE_ENV = 'test';
process.env.GEMINI_API_KEY = '';
process.env.ANTHROPIC_API_KEY = ''; // keep keys from .env out of the tests

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { pathToFileURL } = require('url');

const catalog = require('../pipeline/catalog');
const { wants, attach, addWalkthrough, slimWalkthrough } = require('../pipeline/walkthrough');

const VIDEO = path.join(__dirname, '..', '..', 'Carbon Video');
const site = { type: 'site', url: 'https://example.com/' };
const quiet = { warn() {} };
const RESULT = {
  width: 1440,
  height: 900,
  segments: [
    { label: 'Homepage', url: 'https://example.com/', duration: 9.5, frames: [{ file: 's0-0000.jpg', t: 0 }, { file: 's0-0001.jpg', t: 0.4 }] },
    { label: 'Empty', url: 'https://example.com/x', duration: 3, frames: [] },
  ],
};

test('Live Demo is a site-only style that records, with a 15s and 30s plan', () => {
  const demo = catalog.styleInfo('demo');
  assert.ok(demo, 'demo style is in the catalog');
  assert.equal(catalog.records('demo'), true);
  assert.equal(catalog.records('tour'), false);
  assert.deepEqual(demo.inputs, ['site']);
  assert.ok(catalog.shows('demo', 'site'));
  for (const len of [15, 30]) {
    const total = catalog.scenesFor('demo', 'site', len).reduce((a, s) => a + s.frames, 0);
    assert.equal(total, catalog.FRAMES[len]);
  }
});

test('only site jobs with a recording style get recorded', () => {
  assert.equal(wants('demo', site), true);
  assert.equal(wants('tour', site), false);
  assert.equal(wants('demo', { type: 'repo', url: 'https://github.com/a/b' }), false);
  assert.equal(wants('demo', { type: 'site' }), false);
});

test('attach keeps segments with frames, plain file names, and the folder', () => {
  const sb = attach({ name: 'X' }, { ...RESULT, segments: [{ ...RESULT.segments[0], frames: [{ file: '../../etc/s0.jpg', t: 1 }] }] }, '/work/walk');
  assert.equal(sb.walkthrough.dir, '/work/walk');
  assert.equal(sb.walkthrough.segments.length, 1);
  assert.equal(sb.walkthrough.segments[0].frames[0].file, 's0.jpg');
  assert.equal(attach({ name: 'X' }, RESULT, '/w').walkthrough.segments.length, 1, 'empty segment dropped');
  assert.equal(attach({ name: 'X' }, { segments: [] }, '/w').walkthrough, undefined);
});

test('addWalkthrough runs the recorder and falls back to screenshots on failure', async () => {
  let called = null;
  const ok = await addWalkthrough({ name: 'X' }, 'demo', site, '/work', {
    run: async (script, args) => {
      called = { script, args };
      return RESULT;
    },
    log: quiet,
  });
  assert.equal(called.script, 'record-site.mjs');
  assert.equal(called.args[0], site.url);
  assert.equal(ok.walkthrough.segments[0].label, 'Homepage');

  const failed = await addWalkthrough({ name: 'X' }, 'demo', site, '/work', {
    run: async () => {
      throw new Error('browser crashed');
    },
    log: quiet,
  });
  assert.equal(failed.walkthrough, undefined);

  let ran = false;
  await addWalkthrough({ name: 'X' }, 'tour', site, '/work', { run: async () => (ran = true), log: quiet });
  assert.equal(ran, false, 'non-recording style never records');
});

test('the saved storyboard drops frame lists and local paths', () => {
  const slim = slimWalkthrough(attach({ name: 'X' }, RESULT, '/work/walk'));
  assert.equal(slim.walkthrough.dir, undefined);
  assert.equal(slim.walkthrough.segments[0].frames, undefined);
  assert.equal(slim.walkthrough.segments[0].label, 'Homepage');
  assert.deepEqual(slimWalkthrough({ name: 'X' }), { name: 'X' });
});

test('the recorder visits same-site product pages, never sign-in or legal pages', async () => {
  const { pickLinks } = await import(pathToFileURL(path.join(VIDEO, 'scripts', 'record-site.mjs')).href);
  const page = 'https://example.com/';
  const links = [
    { href: 'https://example.com/login', text: 'Log in' },
    { href: 'https://example.com/privacy', text: 'Privacy' },
    { href: 'https://other.com/features', text: 'Features' },
    { href: 'https://example.com/about', text: 'About' },
    { href: 'https://example.com/features', text: 'Features' },
    { href: 'https://example.com/pricing', text: 'Pricing' },
  ];
  const urls = pickLinks(links, page, 2).map((l) => l.href);
  assert.equal(urls.length, 2);
  assert.ok(urls[0].endsWith('/features'), `features first, got ${urls}`);
  assert.ok(urls.every((u) => u.startsWith('https://example.com/')));
  assert.ok(!urls.some((u) => /login|privacy/.test(u)));
});
