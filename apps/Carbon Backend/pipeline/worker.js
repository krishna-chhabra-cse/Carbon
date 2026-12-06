// ============================================================
//  pipeline/worker.js — Turns queued jobs into a video + deck.
//
//  Jobs live in SQLite, so a restart never loses them: anything left
//  "running" is put back in the queue on boot. One job renders at a time
//  (RENDER_CONCURRENCY to change); paid jobs jump ahead of free ones.
//  Steps: ingest → storyboard → render video → build deck → done.
//  A draft (free tier) keeps its full storyboard in work/<id> for
//  UNLOCK_DAYS, so it can be unlocked: re-rendered as 1080p with no
//  watermark, the same video, without reading the product again.
// ============================================================

const fs = require('fs');
const path = require('path');
const { db, DATA_DIR } = require('../lib/db');
const { readFacts, runVideoScript } = require('./ingest');
const { buildStoryboard } = require('./storyboard');
const { addWalkthrough, slimWalkthrough, wants: wantsWalkthrough } = require('./walkthrough');

const OUT_DIR = path.join(DATA_DIR, 'outputs');
const BRIEF_DIR = path.join(DATA_DIR, 'briefs');
const BRIEF_TTL_HOURS = 24;
const WORK_DIR = path.join(DATA_DIR, 'work');
// Finished videos and decks are deleted after this many days so the disk can't fill up.
// The job row stays (status 'expired'); 0 turns the clean-up off.
const RETENTION_DAYS = parseInt(process.env.VIDEO_RETENTION_DAYS || '60', 10);
const CONCURRENCY = parseInt(process.env.RENDER_CONCURRENCY || '1', 10);
const RENDER_TIMEOUT_MS = parseInt(process.env.RENDER_TIMEOUT_MS || String(15 * 60 * 1000), 10);
const UNLOCK_DAYS = parseInt(process.env.UNLOCK_DAYS || '7', 10);

const update = db.prepare("UPDATE video_jobs SET status = @status, step = @step, progress = @progress, error = @error, updated_at = datetime('now') WHERE id = @id");
const saveResult = db.prepare(`
  UPDATE video_jobs SET status = 'done', step = 'done', progress = 1, title = @title, style = @style, music = @music, format = @format,
    style_source = @style_source, style_reason = @style_reason, storyboard = @storyboard, deck = @deck,
    video_file = @video_file, deck_file = @deck_file, used_llm = @used_llm, updated_at = datetime('now') WHERE id = @id
`);
const nextJob = db.prepare("SELECT * FROM video_jobs WHERE status = 'queued' ORDER BY (tier = 'paid') DESC, created_at ASC LIMIT 1");
const claim = db.prepare("UPDATE video_jobs SET status = 'running', step = 'reading', updated_at = datetime('now') WHERE id = ? AND status = 'queued'");
const refundCredit = db.prepare('UPDATE users SET credits = credits + 1 WHERE id = ?');
const getBrief = db.prepare(`SELECT * FROM video_briefs WHERE id = ? AND created_at > datetime('now', '-${BRIEF_TTL_HOURS} hours')`);
const oldBriefs = db.prepare(`SELECT id FROM video_briefs WHERE created_at <= datetime('now', '-${BRIEF_TTL_HOURS} hours')`);
const dropBrief = db.prepare('DELETE FROM video_briefs WHERE id = ?');
const oldVideos = db.prepare("SELECT id, video_file, deck_file FROM video_jobs WHERE status = 'done' AND created_at <= datetime('now', ?)");
const markExpired = db.prepare("UPDATE video_jobs SET status = 'expired', video_file = NULL, deck_file = NULL, updated_at = datetime('now') WHERE id = ?");
const getJob = db.prepare('SELECT * FROM video_jobs WHERE id = ?');
const getUser = db.prepare('SELECT * FROM users WHERE id = ?');
const SONNET_DRAFTS_PER_DAY = parseInt(process.env.SONNET_DRAFTS_PER_DAY || '5', 10);
const customerDraftsToday = db.prepare("SELECT COUNT(*) AS n FROM video_jobs WHERE user_id = ? AND quality = 'customer' AND status != 'error' AND created_at > datetime('now', '-1 day')");
const setQuality = db.prepare('UPDATE video_jobs SET quality = ? WHERE id = ?');
// The stronger model (lib/claude.js) writes the drafts of people holding
// unused credits, up to SONNET_DRAFTS_PER_DAY a day; everyone else gets the
// cheaper one. The draft's storyboard is what an HD unlock re-renders.
const qualityFor = (userId) => {
  const user = getUser.get(userId);
  if (!user || !(user.credits > 0)) return 'free';
  return customerDraftsToday.get(userId).n < SONNET_DRAFTS_PER_DAY ? 'customer' : 'free';
};
const saveUpgrade = db.prepare("UPDATE video_jobs SET status = 'done', step = 'done', progress = 1, upgrading = 0, error = NULL, video_file = @video_file, updated_at = datetime('now') WHERE id = @id");
// A failed HD render leaves the draft as it was (the credit is refunded).
const undoUpgrade = db.prepare("UPDATE video_jobs SET status = 'done', step = 'done', progress = 1, upgrading = 0, tier = 'free', error = @error, updated_at = datetime('now') WHERE id = @id");

const parse = (s) => {
  try {
    return s ? JSON.parse(s) : null;
  } catch {
    return null;
  }
};

// The brief already read the product (and captured the site): reuse it when
// its screenshots are still on disk, so a video costs one ingest, not two.
function briefFacts(brief) {
  const f = parse(brief?.facts);
  if (!f) return null;
  if (f.type === 'site' && !(f.hero && fs.existsSync(f.hero))) return null;
  return f;
}

// Briefs (and their screenshots) expire after a day.
function sweepBriefs() {
  for (const { id } of oldBriefs.all()) {
    fs.rmSync(path.join(BRIEF_DIR, path.basename(id)), { recursive: true, force: true });
    dropBrief.run(id);
  }
}

const setStep = (id, step, progress) => update.run({ id, status: 'running', step, progress, error: null });

const toDataUrl = (file) => (file && fs.existsSync(file) ? `data:image/jpeg;base64,${fs.readFileSync(file).toString('base64')}` : null);

const workDir = (id) => path.join(WORK_DIR, path.basename(String(id)));
const draftFile = (id) => path.join(workDir(id), 'storyboard.json');
// Can this finished draft still be unlocked as HD?
const canUnlock = (job) => Boolean(job && job.tier === 'free' && job.status === 'done' && !job.upgrading && fs.existsSync(draftFile(job.id)));

// Re-render a draft's saved storyboard as 1080p with no watermark.
async function processUpgrade(job) {
  const sb = JSON.parse(fs.readFileSync(draftFile(job.id), 'utf8'));
  sb.watermark = false;
  const hdFile = path.join(workDir(job.id), 'storyboard-hd.json');
  fs.writeFileSync(hdFile, JSON.stringify(sb));
  setStep(job.id, 'rendering', 0.05);
  const videoName = `${job.id}-hd.mp4`;
  let lastWrite = 0;
  await runVideoScript('render-video.mjs', [hdFile, path.join(OUT_DIR, videoName), '--height', '1080'], {
    timeoutMs: RENDER_TIMEOUT_MS,
    onLine: (msg) => {
      if (typeof msg.progress === 'number' && Date.now() - lastWrite > 1000) {
        lastWrite = Date.now();
        setStep(job.id, 'rendering', 0.05 + 0.9 * msg.progress);
      }
    },
  });
  saveUpgrade.run({ id: job.id, video_file: videoName });
  if (job.video_file && job.video_file !== videoName) fs.rmSync(path.join(OUT_DIR, path.basename(job.video_file)), { force: true });
  fs.rmSync(workDir(job.id), { recursive: true, force: true });
}

async function processJob(job) {
  if (job.upgrading) return processUpgrade(job);
  const work = workDir(job.id);
  fs.mkdirSync(work, { recursive: true });
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const paid = job.tier === 'paid';

  // 1 · read the repo or site
  setStep(job.id, 'reading', 0.05);
  const brief = job.brief_id ? getBrief.get(job.brief_id) : null;
  let facts = briefFacts(brief);
  if (!facts) facts = await readFacts(job.input_type, job.input_url, work);
  if (facts.type === 'site') {
    facts.heroDataUrl = toDataUrl(facts.hero);
    facts.sectionDataUrl = toDataUrl(facts.section);
    if (!facts.heroDataUrl) throw new Error('Could not capture that website.');
  }

  // 2 · write the storyboard
  setStep(job.id, 'storyboard', 0.15);
  const quality = qualityFor(job.user_id);
  setQuality.run(quality, job.id);
  // On "auto" the look recommended after the questions is used as is.
  const { storyboard: written, deck, look, usedLlm } = await buildStoryboard(facts, {
    watermark: !paid,
    style: job.style || 'auto',
    music: job.music || undefined,
    brief: parse(brief?.brief),
    preset: (job.style || 'auto') === 'auto' ? parse(brief?.look) : null,
    seed: job.id,
    // "auto" (or nothing) → the type recommended after the questions, else the launch film.
    format: !job.format || job.format === 'auto' ? parse(brief?.look)?.format || 'launch' : job.format,
    // A video type the creator picked is only drawn by the classic film, so Auto stays classic.
    explicitFormat: Boolean(job.format && job.format !== 'auto'),
    length: job.length || 30,
    quality,
  });
  // 2b · record the site, for styles that play a live walkthrough
  let storyboard = written;
  if (wantsWalkthrough(look.style, facts)) {
    setStep(job.id, 'recording', 0.17);
    storyboard = await addWalkthrough(written, look.style, facts, work);
  }
  const sbFile = path.join(work, 'storyboard.json');
  const deckJson = path.join(work, 'deck.json');
  fs.writeFileSync(sbFile, JSON.stringify(storyboard));
  fs.writeFileSync(deckJson, JSON.stringify(deck));

  // 3 · render (progress 0.2 → 0.9)
  setStep(job.id, 'rendering', 0.2);
  const videoName = `${job.id}.mp4`;
  let lastWrite = 0;
  await runVideoScript('render-video.mjs', [sbFile, path.join(OUT_DIR, videoName), '--height', paid ? '1080' : '720'], {
    timeoutMs: RENDER_TIMEOUT_MS,
    onLine: (msg) => {
      if (typeof msg.progress === 'number' && Date.now() - lastWrite > 1000) {
        lastWrite = Date.now();
        setStep(job.id, 'rendering', 0.2 + 0.7 * msg.progress);
      }
    },
  });

  // 4 · deck
  setStep(job.id, 'deck', 0.93);
  const deckName = `${job.id}.pptx`;
  await runVideoScript('build-deck.mjs', [deckJson, path.join(OUT_DIR, deckName)], { timeoutMs: 60000 });

  // Keep the storyboard small in the DB (screenshots are data URLs).
  const slim = JSON.parse(JSON.stringify(slimWalkthrough(storyboard)));
  for (const k of ['slot2', 'slot3']) if (slim[k]?.image) slim[k].image = '[screenshot]';
  saveResult.run({
    id: job.id,
    title: facts.name,
    style: look.style,
    music: look.music,
    // Directed styles tell their own story and have no video type.
    format: storyboard.format ?? null,
    style_source: look.source,
    style_reason: look.reason || null,
    storyboard: JSON.stringify(slim),
    deck: JSON.stringify(deck),
    video_file: videoName,
    deck_file: deckName,
    used_llm: usedLlm ? 1 : 0,
  });
  // Drafts keep their storyboard (and recording) so they can be unlocked.
  if (paid) fs.rmSync(work, { recursive: true, force: true });
}

let running = 0;
let timer = null;

async function tick() {
  while (running < CONCURRENCY) {
    const job = nextJob.get();
    if (!job || claim.run(job.id).changes === 0) return;
    running++;
    processJob(job)
      .catch((err) => {
        console.error(`[worker] job ${job.id} failed:`, err.message);
        if (job.upgrading) {
          undoUpgrade.run({ id: job.id, error: 'The HD version failed to render and your credit was refunded. Try unlocking again.' });
          refundCredit.run(job.user_id);
          return;
        }
        fs.rmSync(workDir(job.id), { recursive: true, force: true });
        update.run({ id: job.id, status: 'error', step: 'error', progress: 0, error: String(err.message || err).slice(0, 300) });
        // Failed videos don't count: give the credit back (free ones are
        // excluded from the daily count because status = 'error').
        if (job.tier === 'paid') refundCredit.run(job.user_id);
      })
      .finally(() => {
        running--;
        setImmediate(tick);
      });
  }
}

// Drops saved draft storyboards that can no longer be unlocked. Returns how many.
function sweepDrafts(days = UNLOCK_DAYS) {
  if (!fs.existsSync(WORK_DIR)) return 0;
  let n = 0;
  for (const id of fs.readdirSync(WORK_DIR)) {
    const job = getJob.get(id);
    if (job && (job.status === 'queued' || job.status === 'running')) continue;
    const age = (Date.now() - fs.statSync(workDir(id)).mtimeMs) / 86400000;
    if (job && job.status === 'done' && job.tier === 'free' && age < days) continue;
    fs.rmSync(workDir(id), { recursive: true, force: true });
    n++;
  }
  return n;
}

// Deletes the files of videos older than the retention window. Returns how many.
function sweepVideos(days = RETENTION_DAYS) {
  if (!(days > 0)) return 0;
  const old = oldVideos.all(`-${days} days`);
  for (const job of old) {
    for (const file of [job.video_file, job.deck_file]) {
      if (file) fs.rmSync(path.join(OUT_DIR, path.basename(file)), { force: true });
    }
    markExpired.run(job.id);
  }
  return old.length;
}

function startWorker() {
  if (timer) return;
  db.prepare("UPDATE video_jobs SET status = 'queued', step = 'queued' WHERE status = 'running'").run();
  sweepBriefs();
  setInterval(sweepBriefs, 60 * 60 * 1000).unref();
  sweepVideos();
  setInterval(sweepVideos, 6 * 60 * 60 * 1000).unref();
  sweepDrafts();
  setInterval(sweepDrafts, 6 * 60 * 60 * 1000).unref();
  timer = setInterval(tick, 2000);
  tick();
}

module.exports = { startWorker, processJob, qualityFor, sweepBriefs, sweepVideos, sweepDrafts, canUnlock, draftFile, kick: () => setImmediate(tick), OUT_DIR, WORK_DIR, BRIEF_DIR, BRIEF_TTL_HOURS, UNLOCK_DAYS };
