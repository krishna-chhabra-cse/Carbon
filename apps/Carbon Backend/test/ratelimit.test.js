// A visitor waiting for their video must never be rate limited out of it.
process.env.NODE_ENV = 'test';
process.env.AUTH_DEV_BYPASS = 'false';
process.env.RATE_LIMIT_MAX = '5';
process.env.WATCH_RATE_LIMIT_MAX = '40';

const test = require('node:test');
const assert = require('node:assert/strict');
const app = require('../server');

test('progress checks and playback do not use up the general limit', async (t) => {
  const server = app.listen(0);
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}/api`;
  const status = async (path, method = 'GET') => (await fetch(base + path, { method })).status;

  const watching = ['/videos/abc', '/videos/abc/video.mp4', '/videos/abc/deck.pptx'];
  for (let i = 0; i < 30; i++) assert.notEqual(await status(watching[i % 3]), 429);
  assert.notEqual(await status('/videos/abc/video.mp4', 'HEAD'), 429);

  // The rest of the site still has its full allowance, and still has a limit.
  for (let i = 0; i < 5; i++) assert.equal(await status('/styles'), 200);
  assert.equal(await status('/styles'), 429);

  // Watching still works for a visitor who has used that allowance up...
  assert.notEqual(await status('/videos/abc'), 429);
  // ...but is not unlimited either.
  for (let i = 0; i < 20; i++) await status('/videos/abc');
  assert.equal(await status('/videos/abc'), 429);
});
