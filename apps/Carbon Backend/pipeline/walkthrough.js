// A recorded walkthrough of the creator's website, for styles that play one
// (catalog `records: true`, e.g. Live Demo). scripts/record-site.mjs opens the
// site in a browser, scrolls and visits a couple of its own pages, and saves
// the frames to a folder. Recording is best effort: if it fails, the style
// falls back to the website screenshots.
const path = require('path');
const { records } = require('./catalog');
const { runVideoScript } = require('./ingest');

const RECORD_TIMEOUT_MS = Number(process.env.RECORD_TIMEOUT_MS) || 120000;

const wants = (style, facts) => facts?.type === 'site' && Boolean(facts.url) && records(style);

// Keep only what the video needs, and tell the renderer where the frames are.
function attach(storyboard, result, dir) {
  const segments = (result?.segments || [])
    .filter((s) => Array.isArray(s.frames) && s.frames.length > 0)
    .map((s) => ({
      label: String(s.label || '').slice(0, 40),
      url: String(s.url || ''),
      duration: Number(s.duration) || 0,
      frames: s.frames.map((f) => ({ file: path.basename(String(f.file)), t: Number(f.t) || 0 })),
    }));
  if (!segments.length) return storyboard;
  return { ...storyboard, walkthrough: { width: result.width, height: result.height, dir, segments } };
}

// Record the site and attach it; on any failure return the storyboard as is.
async function addWalkthrough(storyboard, style, facts, work, { run = runVideoScript, log = console } = {}) {
  if (!wants(style, facts)) return storyboard;
  const dir = path.join(work, 'walk');
  try {
    const result = await run('record-site.mjs', [facts.url, dir], { timeoutMs: RECORD_TIMEOUT_MS });
    return attach(storyboard, result, dir);
  } catch (err) {
    log.warn?.(`[walkthrough] recording failed, using screenshots: ${err.message}`);
    return storyboard;
  }
}

// The DB copy of a storyboard: no frame lists or local paths.
function slimWalkthrough(storyboard) {
  const w = storyboard.walkthrough;
  if (!w) return storyboard;
  return {
    ...storyboard,
    walkthrough: { segments: w.segments.map((s) => ({ label: s.label, url: s.url, duration: s.duration })) },
  };
}

module.exports = { wants, attach, addWalkthrough, slimWalkthrough };
