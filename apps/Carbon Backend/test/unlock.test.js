// Pay to unlock: every video starts as a watermarked 720p draft; one credit
// re-renders that same draft as 1080p with no watermark. node --test.
const os = require('os');
const fs = require('fs');
const path = require('path');

process.env.NODE_ENV = 'test';
process.env.AUTH_DEV_BYPASS = 'true';
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'carbon-unlock-'));
process.env.GEMINI_API_KEY = '';
process.env.ANTHROPIC_API_KEY = ''; // keep keys from .env out of the tests

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');

// The worker renders through runVideoScript: swap in a fake before it loads.
const ingest = require('../pipeline/ingest');
const renders = [];
let failRender = false;
ingest.runVideoScript = async (script, args) => {
  renders.push({ script, args, storyboard: JSON.parse(fs.readFileSync(args[0], 'utf8')) });
  if (failRender) throw new Error('render crashed');
  fs.writeFileSync(args[1], 'mp4');
  return { done: args[1] };
};

const { db } = require('../lib/db');
const { pickTier, usage, PACKS, FREE_PER_DAY, PAID_DRAFTS_PER_DAY } = require('../lib/plans');
const worker = require('../pipeline/worker');

const DEV = { 'X-Carbon-Dev-Login': '1', 'Content-Type': 'application/json' };

function makeUser(id, credits = 0) {
  db.prepare('INSERT OR REPLACE INTO users (id, email, name, credits) VALUES (?, ?, ?, ?)').run(id, `${id}@x.dev`, id, credits);
  return db.prepare('SELECT * FROM users WHERE id = ?').get(id);
}
const credits = (id) => db.prepare('SELECT credits FROM users WHERE id = ?').get(id).credits;
const job = (id) => db.prepare('SELECT * FROM video_jobs WHERE id = ?').get(id);

// A finished draft with its storyboard kept on disk, like the worker leaves it.
function makeDraft(userId, { keep = true } = {}) {
  const id = crypto.randomUUID();
  fs.mkdirSync(worker.OUT_DIR, { recursive: true });
  fs.writeFileSync(path.join(worker.OUT_DIR, `${id}.mp4`), 'draft');
  db.prepare(`INSERT INTO video_jobs (id, user_id, ip, input_url, input_type, tier, status, step, progress, video_file, deck_file, title)
    VALUES (?, ?, '1.1.1.1', 'https://acme.dev/', 'site', 'free', 'done', 'done', 1, ?, ?, 'Acme')`).run(id, userId, `${id}.mp4`, `${id}.pptx`);
  if (keep) {
    fs.mkdirSync(path.dirname(worker.draftFile(id)), { recursive: true });
    fs.writeFileSync(worker.draftFile(id), JSON.stringify({ title: { title: 'Acme' }, watermark: true }));
  }
  return id;
}

test('packs are priced for India: ₹99 one, ₹249 for 3, ₹599 for 10', () => {
  assert.deepEqual(
    Object.values(PACKS).map((p) => [p.amount, p.credits, p.currency]),
    [[9900, 1, 'INR'], [24900, 3, 'INR'], [59900, 10, 'INR']]
  );
});

test('the prices the website shows match what is charged', async () => {
  const { pathToFileURL } = require('url');
  const site = await import(pathToFileURL(path.join(__dirname, '..', '..', 'Carbon Frontend', 'src', 'lib', 'pricing.js')).href);
  assert.deepEqual(
    site.PACKS.map((p) => [p.id, p.amount, p.credits]),
    Object.values(PACKS).map((p) => [p.id, p.amount, p.credits])
  );
});

test('new videos are always drafts; customers get more drafts a day', () => {
  const free = makeUser('draft-free');
  assert.equal(pickTier(free, '5.5.5.5').tier, 'free');
  assert.equal(usage(free).freePerDay, FREE_PER_DAY);
  const buyer = makeUser('draft-buyer', 3);
  assert.equal(pickTier(buyer, '5.5.5.5').tier, 'free', 'credits are kept for unlocking, not spent on drafts');
  assert.equal(usage(buyer).freePerDay, PAID_DRAFTS_PER_DAY);
});

test('canUnlock: only finished drafts whose storyboard is still kept', () => {
  const u = makeUser('can-unlock');
  assert.equal(worker.canUnlock(job(makeDraft(u.id))), true);
  assert.equal(worker.canUnlock(job(makeDraft(u.id, { keep: false }))), false);
  const hd = makeDraft(u.id);
  db.prepare("UPDATE video_jobs SET tier = 'paid' WHERE id = ?").run(hd);
  assert.equal(worker.canUnlock(job(hd)), false);
});

test('unlock API: owner only, needs a credit, then re-renders the same draft in HD', async () => {
  const app = require('../server');
  const server = app.listen(0);
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    makeUser('dev-user', 0);
    const id = makeDraft('dev-user');
    renders.length = 0;
    const other = makeDraft(makeUser('someone-else').id);

    assert.equal((await fetch(`${base}/api/videos/${id}/unlock`, { method: 'POST' })).status, 401);
    assert.equal((await fetch(`${base}/api/videos/${other}/unlock`, { headers: DEV })).status, 404);

    const info = await (await fetch(`${base}/api/videos/${id}/unlock`, { headers: DEV })).json();
    assert.equal(info.canUnlock, true);
    assert.equal(info.credits, 0);
    assert.equal(info.packs.length, 3);

    const broke = await fetch(`${base}/api/videos/${id}/unlock`, { method: 'POST', headers: DEV });
    assert.equal(broke.status, 402);
    assert.equal((await broke.json()).code, 'NO_CREDITS');

    db.prepare("UPDATE users SET credits = 2 WHERE id = 'dev-user'").run();
    const ok = await fetch(`${base}/api/videos/${id}/unlock`, { method: 'POST', headers: DEV });
    assert.equal(ok.status, 200);
    assert.equal(credits('dev-user'), 1);

    // Unlocking twice doesn't spend a second credit.
    assert.equal((await fetch(`${base}/api/videos/${id}/unlock`, { method: 'POST', headers: DEV })).status, 409);
    assert.equal(credits('dev-user'), 1);

    // The worker (kicked by the unlock) re-renders the kept storyboard: 1080p, no watermark.
    for (let i = 0; i < 50 && job(id).status !== 'done'; i++) await new Promise((r) => setTimeout(r, 50));
    assert.equal(renders.length, 1);
    assert.deepEqual(renders[0].args.slice(-2), ['--height', '1080']);
    assert.equal(renders[0].storyboard.watermark, false);
    const done = await (await fetch(`${base}/api/videos/${id}`)).json();
    assert.equal(done.status, 'done');
    assert.equal(done.watermark, false);
    assert.equal(done.resolution, '1080p');
    assert.match(done.videoUrl, /\?v=hd$/);
    assert.equal(fs.existsSync(path.join(worker.OUT_DIR, `${id}-hd.mp4`)), true);
    assert.equal(fs.existsSync(path.join(worker.OUT_DIR, `${id}.mp4`)), false, 'draft file replaced');
    assert.equal(fs.existsSync(worker.draftFile(id)), false, 'kept storyboard cleaned up');
  } finally {
    server.close();
  }
});

test('a failed HD render keeps the draft and refunds the credit', async () => {
  const u = makeUser('unlucky', 1);
  const id = makeDraft(u.id);
  db.prepare("UPDATE users SET credits = 0 WHERE id = ?").run(u.id);
  db.prepare("UPDATE video_jobs SET tier = 'paid', upgrading = 1, status = 'queued' WHERE id = ?").run(id);
  failRender = true;
  try {
    // Run it the way the worker loop does (claim, process, handle failure).
    worker.kick();
    for (let i = 0; i < 50 && job(id).status !== 'done'; i++) await new Promise((r) => setTimeout(r, 50));
  } finally {
    failRender = false;
  }
  const after = job(id);
  assert.equal(after.status, 'done');
  assert.equal(after.tier, 'free');
  assert.equal(after.upgrading, 0);
  assert.match(after.error, /refunded/);
  assert.equal(credits(u.id), 1);
  assert.equal(fs.existsSync(path.join(worker.OUT_DIR, `${id}.mp4`)), true, 'draft video still there');
});

test('sweepDrafts drops kept storyboards that can no longer be unlocked', () => {
  const u = makeUser('sweeper');
  const fresh = makeDraft(u.id);
  const old = makeDraft(u.id);
  const past = new Date(Date.now() - 10 * 86400000);
  fs.utimesSync(path.dirname(worker.draftFile(old)), past, past);
  worker.sweepDrafts(7);
  assert.equal(fs.existsSync(worker.draftFile(fresh)), true);
  assert.equal(fs.existsSync(worker.draftFile(old)), false);
});
