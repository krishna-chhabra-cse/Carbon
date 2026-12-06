// ============================================================
//  lib/plans.js — Free quota and paid packs.
//
//  Every new video is a draft: 720p with a "made with carbons.codes"
//        watermark. FREE_VIDEOS_PER_DAY (default 2) drafts per account in any
//        rolling 24h; people who have bought credits get PAID_DRAFTS_PER_DAY
//        (default 10). Drafts that fail (status 'error') don't count.
//        Enforced in POST /api/videos.
//  Credits: one credit unlocks one draft as 1080p with no watermark
//        (POST /api/videos/:id/unlock re-renders the same storyboard).
//        Sold in packs through Razorpay (routes/billing.js), priced for India.
//  An IP cap stops one person farming free drafts with many accounts.
// ============================================================

const { db } = require('./db');

const FREE_PER_DAY = parseInt(process.env.FREE_VIDEOS_PER_DAY || '2', 10);
const FREE_PER_IP_PER_DAY = parseInt(process.env.FREE_VIDEOS_PER_IP_PER_DAY || '4', 10);
const PAID_DRAFTS_PER_DAY = parseInt(process.env.PAID_DRAFTS_PER_DAY || '10', 10);

// Amounts in paise. One credit = one HD video.
const PACKS = {
  single: { id: 'single', name: 'One HD video', amount: 9900, currency: 'INR', credits: 1 },
  three: { id: 'three', name: 'Pack of 3', amount: 24900, currency: 'INR', credits: 3 },
  ten: { id: 'ten', name: 'Pack of 10', amount: 59900, currency: 'INR', credits: 10 },
};
const DEFAULT_PACK = 'single';

const countFreeByUser = db.prepare(
  "SELECT COUNT(*) AS n FROM video_jobs WHERE user_id = ? AND tier = 'free' AND status != 'error' AND created_at > datetime('now', '-1 day')"
);
const countFreeByIp = db.prepare(
  "SELECT COUNT(*) AS n FROM video_jobs WHERE ip = ? AND tier = 'free' AND status != 'error' AND created_at > datetime('now', '-1 day')"
);
const oldestFree = db.prepare(
  "SELECT created_at FROM video_jobs WHERE user_id = ? AND tier = 'free' AND status != 'error' AND created_at > datetime('now', '-1 day') ORDER BY created_at ASC LIMIT 1"
);

const hasPaid = db.prepare("SELECT 1 FROM payments WHERE user_id = ? AND status = 'paid' LIMIT 1");
// Customers (credits now, or ever paid) get more drafts a day.
const isCustomer = (user) => user.credits > 0 || Boolean(hasPaid.get(user.id));
const draftsPerDay = (user) => (isCustomer(user) ? PAID_DRAFTS_PER_DAY : FREE_PER_DAY);

function usage(user) {
  const limit = draftsPerDay(user);
  const used = countFreeByUser.get(user.id).n;
  const oldest = oldestFree.get(user.id);
  return {
    credits: user.credits,
    freePerDay: limit,
    freeUsed: used,
    freeLeft: Math.max(0, limit - used),
    // When the oldest draft in the window ages out, one slot frees up.
    freeResetsAt: used >= limit && oldest ? new Date(`${oldest.created_at.replace(' ', 'T')}Z`).getTime() + 86400000 : null,
  };
}

// Every new video starts as a draft; say why one can't be made right now.
function pickTier(user, ip) {
  const u = usage(user);
  if (u.freeLeft <= 0) {
    return { error: `You've made your ${u.freePerDay} free drafts for today. A new one unlocks 24 hours after your first.`, code: 'FREE_LIMIT', usage: u };
  }
  if (ip && !isCustomer(user) && countFreeByIp.get(ip).n >= FREE_PER_IP_PER_DAY) {
    return { error: 'Too many free videos from this network today. Try again tomorrow.', code: 'FREE_IP_LIMIT', usage: u };
  }
  return { tier: 'free' };
}

module.exports = { PACKS, DEFAULT_PACK, FREE_PER_DAY, PAID_DRAFTS_PER_DAY, usage, pickTier, isCustomer };
