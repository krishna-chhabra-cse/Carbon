// Record a short walkthrough of a live website for the "Live Demo" style:
// the homepage (hold, then a slow scroll), then up to two of the site's own
// pages picked from its menu (a visible cursor moves to the link and clicks).
// Frames come from Chrome's own screen capture (no ffmpeg needed), only once
// each page is ready, so page loads never show.
//   node scripts/record-site.mjs <https://url> <outDir>
// Prints one JSON line:
//   { width, height, segments: [{ label, url, duration, frames: [{ file, t }] }] }
// `file` is relative to outDir; `t` is seconds since that page was ready.
//
// Safety: only public http(s) URLs load (same guard as capture-site.mjs), the
// recorder only opens links on the same site and never types, submits forms
// or presses buttons; the click is drawn, the page is opened by its address.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
// The browser libraries load only when recording, so pickLinks can be
// imported (and tested) without them installed.

const W = 1440;
const H = 900;
const TOTAL_MS = 75000; // hard cap for the whole recording

// Links never worth showing (or that could change something).
const SKIP = /\b(log ?in|log ?out|sign ?in|sign ?up|sign ?out|register|account|profile|cart|checkout|basket|subscribe|privacy|terms|cookies?|legal|careers|jobs|contact|status|delete|remove|unsubscribe|download)\b/i;
// Links most worth showing, best first.
const PREFER = [/\b(features?|product|how it works|demo|showcase|examples?|gallery|templates|use cases?)\b/i, /\b(pricing|plans)\b/i, /\b(docs|documentation|guide|get started|tutorial)\b/i, /\b(about|story|team)\b/i];

// Pick up to `max` same-site pages from the menu / top of the page.
// `links`: [{ href, text, top }] read from the page. Pure, for tests.
export function pickLinks(links, pageUrl, max = 2) {
  const here = new URL(pageUrl);
  const seen = new Set([here.pathname.replace(/\/$/, "") || "/"]);
  const ok = [];
  for (const l of links) {
    let u;
    try {
      u = new URL(l.href, here);
    } catch {
      continue;
    }
    const text = String(l.text || "").replace(/\s+/g, " ").trim();
    const key = u.pathname.replace(/\/$/, "") || "/";
    if (!/^https?:$/.test(u.protocol) || u.hostname !== here.hostname || seen.has(key)) continue;
    if (text.length < 2 || text.length > 28 || SKIP.test(text) || SKIP.test(u.pathname)) continue;
    if (/\.(pdf|zip|png|jpe?g|gif|svg|mp4|dmg|exe)$/i.test(u.pathname)) continue;
    seen.add(key);
    ok.push({ href: u.href, text, top: l.top ?? 0, rank: PREFER.findIndex((re) => re.test(text)) });
  }
  // Preferred kinds first (in PREFER order), then menu order (higher up first).
  const score = (l) => (l.rank < 0 ? PREFER.length : l.rank);
  return ok.sort((a, b) => score(a) - score(b) || a.top - b.top).slice(0, max).map(({ href, text }) => ({ href, text }));
}

// A drawn cursor that follows the (invisible) automation mouse, and a ripple
// on click. Injected into every page before the site's own scripts run.
const CURSOR = `(() => {
  const add = () => {
    if (document.getElementById('__carbon_cursor')) return;
    const c = document.createElement('div');
    c.id = '__carbon_cursor';
    c.innerHTML = '<svg width="34" height="40" viewBox="0 0 22 26"><path d="M2 1 L2 20 L7 15.5 L10.5 23.5 L14 22 L10.6 14.2 L17 14.2 Z" fill="#111" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>';
    c.style.cssText = 'position:fixed;left:0;top:0;z-index:2147483647;pointer-events:none;transform:translate(-100px,-100px);filter:drop-shadow(0 3px 5px rgba(0,0,0,.35))';
    document.documentElement.appendChild(c);
    addEventListener('mousemove', (e) => { c.style.transform = 'translate(' + (e.clientX - 3) + 'px,' + (e.clientY - 2) + 'px)'; }, true);
    window.__carbonRipple = (x, y) => {
      const r = document.createElement('div');
      r.style.cssText = 'position:fixed;z-index:2147483646;pointer-events:none;left:' + (x - 6) + 'px;top:' + (y - 6) + 'px;width:12px;height:12px;border-radius:50%;border:3px solid #2f6bff;transition:all .45s ease-out;opacity:1';
      document.documentElement.appendChild(r);
      requestAnimationFrame(() => { r.style.left = (x - 30) + 'px'; r.style.top = (y - 30) + 'px'; r.style.width = '60px'; r.style.height = '60px'; r.style.opacity = '0'; });
      setTimeout(() => r.remove(), 600);
    };
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', add); else add();
})();`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Scroll down by `px` over `ms`, in small wheel steps so it reads as a person scrolling.
async function slowScroll(page, px, ms) {
  const steps = Math.max(1, Math.round(ms / 50));
  for (let i = 0; i < steps; i++) {
    await page.mouse.wheel(0, px / steps);
    await sleep(ms / steps);
  }
}

async function readLinks(page) {
  return page.evaluate(() =>
    [...document.querySelectorAll("header a[href], nav a[href], a[href]")]
      .map((a) => {
        const r = a.getBoundingClientRect();
        const s = getComputedStyle(a);
        return { href: a.href, text: a.innerText || a.getAttribute("aria-label") || "", top: r.top, visible: r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none" };
      })
      .filter((l) => l.visible && l.top < window.innerHeight * 2),
  );
}

// Move the cursor to the link for `href` on this page and draw a click.
async function pointAt(page, href) {
  const box = await page.evaluate((h) => {
    const a = [...document.querySelectorAll("a[href]")].find((x) => x.href === h && x.getBoundingClientRect().width > 0);
    if (!a) return null;
    a.scrollIntoView({ block: "center" });
    const r = a.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  }, href);
  if (!box) return;
  await page.mouse.move(box.x, box.y, { steps: 28 });
  await sleep(250);
  await page.evaluate(([x, y]) => window.__carbonRipple?.(x, y), [box.x, box.y]);
  await sleep(550);
}

export async function recordSite(url, outDir, { deadline = Date.now() + TOTAL_MS } = {}) {
  fs.mkdirSync(outDir, { recursive: true });
  const { chromium } = await import("playwright-core");
  const { browserPath, isPrivateHost } = await import("./capture-site.mjs");
  const browser = await chromium.launch({ executablePath: await browserPath(), headless: true });
  const segments = [];
  try {
    const context = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
    await context.addInitScript(CURSOR);
    await context.route("**/*", (route) => {
      const u = route.request().url();
      if (/^(data:|blob:)/.test(u)) return route.continue();
      if (!/^https?:/.test(u) || isPrivateHost(new URL(u).hostname)) return route.abort();
      return route.continue();
    });

    // One page per stop: filming starts once the page is ready.
    const open = async (href) => {
      const page = await context.newPage();
      await page.goto(href, { waitUntil: "domcontentloaded", timeout: 20000 });
      await page.waitForLoadState("networkidle", { timeout: 6000 }).catch(() => {});
      await sleep(500);
      await page.mouse.move(W * 0.62, H * 0.42);
      const n = segments.length;
      const cdp = await context.newCDPSession(page);
      const frames = [];
      const ready = Date.now();
      let saving = Promise.resolve();
      cdp.on("Page.screencastFrame", ({ data, sessionId }) => {
        const file = `s${n}-${String(frames.length).padStart(4, "0")}.jpg`;
        frames.push({ file, t: (Date.now() - ready) / 1000 });
        saving = saving.then(() => fs.promises.writeFile(path.join(outDir, file), Buffer.from(data, "base64")));
        cdp.send("Page.screencastFrameAck", { sessionId }).catch(() => {});
      });
      await cdp.send("Page.startScreencast", { format: "jpeg", quality: 72, maxWidth: W, maxHeight: H, everyNthFrame: 1 });
      return { page, cdp, frames, ready, saved: () => saving };
    };
    const finish = async (stop, label) => {
      const duration = (Date.now() - stop.ready) / 1000;
      await stop.cdp.send("Page.stopScreencast").catch(() => {});
      await stop.saved();
      const url = stop.page.url();
      await stop.page.close();
      if (stop.frames.length) segments.push({ label, url, duration, frames: stop.frames });
    };

    // 1 · the homepage: hold on the hero, glide the cursor, scroll down.
    const home = await open(url);
    const links = pickLinks(await readLinks(home.page), home.page.url(), 4);
    await sleep(1400);
    await home.page.mouse.move(W * 0.35, H * 0.55, { steps: 30 });
    await sleep(300);
    const fold = await home.page.evaluate(() => Math.max(0, document.documentElement.scrollHeight - window.innerHeight));
    if (fold > 200) {
      await slowScroll(home.page, Math.min(fold, H * 1.6), 3800);
      await sleep(700);
      await home.page.evaluate(() => window.scrollTo({ top: 0 }));
    }
    if (links[0]) await pointAt(home.page, links[0].href);
    await finish(home, "Homepage");

    // 2 · up to two of its own pages (a link that lands on a sign-in page is skipped).
    let shown = 0;
    for (let i = 0; i < links.length && shown < 2; i++) {
      if (Date.now() > deadline - 9000) break;
      const stop = await open(links[i].href).catch(() => null);
      if (!stop) continue;
      if (SKIP.test(new URL(stop.page.url()).pathname)) {
        await stop.cdp.send("Page.stopScreencast").catch(() => {});
        await stop.saved();
        for (const f of stop.frames) fs.rmSync(path.join(outDir, f.file), { force: true });
        await stop.page.close();
        continue;
      }
      await sleep(1200);
      const more = await stop.page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight);
      if (more > 200) await slowScroll(stop.page, Math.min(more, H), 2600);
      await sleep(Math.max(500, 3200 - (Date.now() - stop.ready))); // every page holds at least ~3 s
      if (links[i + 1] && shown < 1) await pointAt(stop.page, links[i + 1].href);
      await finish(stop, links[i].text);
      shown++;
    }
    await context.close();
  } finally {
    await browser.close();
  }
  if (!segments.length) throw new Error("Could not record that website.");
  return { width: W, height: H, segments };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const [url, outDir] = process.argv.slice(2);
  if (!url || !/^https?:\/\//.test(url) || !outDir) {
    console.error("usage: node scripts/record-site.mjs <https://url> <outDir>");
    process.exit(2);
  }
  recordSite(url, path.resolve(outDir))
    .then((r) => console.log(JSON.stringify(r)))
    .catch((e) => {
      console.error(e?.stack || String(e));
      process.exit(1);
    });
}
