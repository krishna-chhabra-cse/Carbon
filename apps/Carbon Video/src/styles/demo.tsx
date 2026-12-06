import type React from "react";
import { AbsoluteFill, Easing, Img, interpolate, spring } from "remotion";
import { clamp, fit, lum, ramp, readableOn, rgba, useScene } from "../engine/common";
import type { SceneProps, StyleModule } from "../engine/types";
import type { Storyboard, Walkthrough } from "../LaunchVideo";
import { mono, sans } from "../theme";

// Live Demo: the product's real site, filmed. The backend records a short
// walkthrough of the live website (scripts/record-site.mjs: the homepage
// scrolled, then two of its own pages, with a visible cursor) and this style
// plays it inside a clean browser window, with the page name for each stop,
// between a title card and a "try it" card. Without a recording (it failed,
// or an old job) it pans across the captured screenshots instead.

const BG = "#0c0e13";
const INK = "#f4f6fa";
const MUTED = "#9aa3b2";
const SMOOTH = Easing.bezier(0.45, 0, 0.2, 1);

const Background: React.FC<{ accent: string }> = ({ accent }) => {
  const { frame } = useScene();
  const x = 25 + Math.sin(frame / 120) * 8;
  return <AbsoluteFill style={{ background: `radial-gradient(circle at ${x}% 0%, ${rgba(accent, 0.28)} 0%, transparent 45%), radial-gradient(circle at ${100 - x}% 100%, ${rgba(accent, 0.16)} 0%, transparent 50%), ${BG}` }} />;
};

// The stops to show: the recording, or the screenshots as two still stops.
type Stop = { label: string; url: string; duration: number; frames: { src: string; t: number }[] };
export const stopsOf = (sb: Storyboard): Stop[] => {
  const w: Walkthrough | undefined = sb.walkthrough;
  if (w?.segments?.length) {
    const base = w.base ?? "";
    return w.segments.filter((s) => s.frames.length).map((s) => ({ label: s.label, url: s.url, duration: Math.max(0.5, s.duration), frames: s.frames.map((f) => ({ src: base + f.file, t: f.t })) }));
  }
  const shots = [sb.slot2, sb.slot3].filter((s) => s.kind === "shot" && s.image) as { image: string; heading: string }[];
  const domain = sb.meta?.domain || sb.outro.url;
  return shots.map((s, i) => ({ label: i === 0 ? "Homepage" : s.heading || "Take a look", url: domain, duration: 5, frames: [{ src: s.image, t: 0 }] }));
};

// The frame on screen at `t` seconds into a stop: the last one captured by then.
export const frameAt = (frames: { t: number }[], t: number) => {
  let lo = 0;
  let hi = frames.length - 1;
  if (hi < 0) return -1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (frames[mid].t <= t) lo = mid;
    else hi = mid - 1;
  }
  return lo;
};

// Share `total` video frames between the stops by how long each was filmed,
// so the whole walkthrough fits the scene (played a little faster or slower).
export const splitFrames = (durations: number[], total: number) => {
  const sum = durations.reduce((a, b) => a + b, 0) || 1;
  const out = durations.map((d) => Math.max(1, Math.floor((total * d) / sum)));
  out[out.length - 1] += total - out.reduce((a, b) => a + b, 0);
  return out;
};

const pathOf = (url: string) => {
  try {
    const u = new URL(url);
    return `${u.hostname.replace(/^www\./, "")}${u.pathname === "/" ? "" : u.pathname}`;
  } catch {
    return url;
  }
};

// A browser window; `children` fills the page area.
const Window: React.FC<{ w: number; url: string; accent: string; children: React.ReactNode; style?: React.CSSProperties }> = ({ w, url, accent, children, style }) => {
  const bar = Math.round(w * 0.036);
  const h = Math.round(w / 1.6) + bar;
  return (
    <div style={{ width: w, height: h, borderRadius: 18, overflow: "hidden", background: "#ffffff", boxShadow: `0 50px 140px rgba(0,0,0,0.55), 0 0 0 1px rgba(255,255,255,0.08), 0 0 80px ${rgba(accent, 0.18)}`, ...style }}>
      <div style={{ height: bar, display: "flex", alignItems: "center", gap: bar * 0.22, padding: `0 ${bar * 0.45}px`, background: "#1a1d24", borderBottom: "1px solid #2a2e37" }}>
        {["#ff5f57", "#febc2e", "#28c840"].map((c) => (
          <span key={c} style={{ width: bar * 0.26, height: bar * 0.26, borderRadius: "50%", background: c }} />
        ))}
        <div style={{ marginLeft: bar * 0.5, flex: 1, maxWidth: w * 0.5, height: bar * 0.62, borderRadius: bar, background: "#0f1116", display: "flex", alignItems: "center", padding: `0 ${bar * 0.4}px`, fontFamily: sans, fontSize: bar * 0.36, color: MUTED, whiteSpace: "nowrap", overflow: "hidden" }}>
          <span style={{ color: "#3ccf6e", marginRight: bar * 0.2 }}>●</span>
          {pathOf(url)}
        </div>
      </div>
      <div style={{ position: "relative", width: w, height: h - bar, overflow: "hidden", background: "#ffffff" }}>{children}</div>
    </div>
  );
};

// ── Scenes ──────────────────────────────────────────────────────────────
const Intro: React.FC<SceneProps> = ({ sb, accent }) => {
  const { frame, fps } = useScene();
  const stops = stopsOf(sb);
  const first = stops[0]?.frames[0]?.src;
  const inK = spring({ frame, fps, config: { damping: 20 } });
  const win = spring({ frame: frame - 18, fps, config: { damping: 18, stiffness: 90 } });
  const t = sb.title;
  return (
    <AbsoluteFill>
      <div style={{ position: "absolute", left: 120, top: 300, width: 820 }}>
        <div style={{ fontFamily: mono, fontSize: 24, letterSpacing: "0.14em", textTransform: "uppercase", color: accent, opacity: ramp(frame, 4, 14) }}>● Live demo · {sb.meta?.domain || sb.outro.url}</div>
        <div style={{ marginTop: 26, fontFamily: sans, fontWeight: 800, fontSize: fit(t.title, 150, 820, 0.58), lineHeight: 0.95, letterSpacing: "-0.04em", color: INK, opacity: inK, translate: `0px ${(1 - inK) * 40}px` }}>{t.title}</div>
        <div style={{ marginTop: 34, fontFamily: sans, fontWeight: 500, fontSize: fit(t.caption, 44, 820 * 2.2, 0.5), lineHeight: 1.25, color: MUTED, opacity: ramp(frame, 26, 18) }}>{t.caption}</div>
      </div>
      {first ? (
        <div style={{ position: "absolute", left: 1000, top: 250, opacity: win, translate: `${(1 - win) * 120}px 0px`, rotate: `${(1 - win) * -4}deg` }}>
          <Window w={820} url={stops[0].url} accent={accent}>
            <Img src={first} style={{ width: "100%", display: "block" }} />
          </Window>
        </div>
      ) : null}
    </AbsoluteFill>
  );
};

const Walk: React.FC<SceneProps> = ({ sb, accent }) => {
  const { frame, fps, duration } = useScene();
  const stops = stopsOf(sb);
  if (!stops.length) return <Outro sb={sb} accent={accent} index={0} total={1} start={0} params={{}} />;
  const shares = splitFrames(stops.map((s) => s.duration), duration);
  let i = 0;
  let from = 0;
  while (i < stops.length - 1 && frame >= from + shares[i]) from += shares[i++];
  const stop = stops[i];
  const local = frame - from;
  const k = Math.min(1, local / shares[i]);
  const shot = stop.frames[Math.max(0, frameAt(stop.frames, k * stop.duration))];
  const still = stop.frames.length === 1; // screenshots: pan down slowly instead
  const W = 1560;
  const pop = spring({ frame: local, fps, config: { damping: 20, stiffness: 160 } });
  const labelIn = interpolate(local, [4, 16], [0, 1], clamp);
  return (
    <AbsoluteFill>
      <div style={{ position: "absolute", left: (1920 - W) / 2, top: 34, scale: String(0.985 + 0.015 * pop) }}>
        <Window w={W} url={stop.url} accent={accent}>
          <Img
            src={shot.src}
            style={{
              width: "100%",
              display: "block",
              scale: String(1 + 0.035 * interpolate(k, [0, 1], [0, 1], { ...clamp, easing: SMOOTH })),
              transformOrigin: "50% 30%",
              translate: still ? `0px ${-interpolate(k, [0, 1], [0, 18], { ...clamp, easing: SMOOTH })}%` : undefined,
              opacity: interpolate(local, [0, 6], [0.4, 1], clamp),
            }}
          />
        </Window>
      </div>
      <div style={{ position: "absolute", left: (1920 - W) / 2 + 36, bottom: 70, display: "flex", alignItems: "center", gap: 18, padding: "16px 26px", borderRadius: 16, background: "rgba(12,14,19,0.82)", backdropFilter: "blur(10px)", border: "1px solid rgba(255,255,255,0.1)", opacity: labelIn, translate: `0px ${(1 - labelIn) * 20}px` }}>
        <span style={{ fontFamily: mono, fontSize: 22, color: accent }}>{String(i + 1).padStart(2, "0")}</span>
        <span style={{ fontFamily: sans, fontWeight: 700, fontSize: 32, color: INK }}>{stop.label}</span>
        <span style={{ display: "flex", gap: 8, marginLeft: 10 }}>
          {stops.map((_, j) => (
            <span key={j} style={{ width: j === i ? 30 : 10, height: 10, borderRadius: 5, background: j === i ? accent : "rgba(255,255,255,0.25)" }} />
          ))}
        </span>
      </div>
    </AbsoluteFill>
  );
};

const Outro: React.FC<SceneProps> = ({ sb, accent }) => {
  const { frame, fps } = useScene();
  const domain = sb.meta?.domain || sb.outro.url;
  const inK = spring({ frame, fps, config: { damping: 18 } });
  const btn = spring({ frame: frame - 16, fps, config: { damping: 14, stiffness: 180 } });
  const label = `Try it · ${domain}`;
  const btnW = Math.min(1400, 240 + label.length * 30);
  const onAccent = lum(accent) > 0.45 ? BG : "#ffffff";
  return (
    <AbsoluteFill style={{ alignItems: "center" }}>
      <div style={{ position: "absolute", top: 250, width: "100%", textAlign: "center", fontFamily: sans, fontWeight: 800, fontSize: fit(sb.title.title, 160, 1600, 0.58), letterSpacing: "-0.04em", color: INK, opacity: inK, translate: `0px ${(1 - inK) * 30}px` }}>{sb.title.title}</div>
      <div style={{ position: "absolute", top: 470, width: "100%", textAlign: "center", fontFamily: sans, fontSize: 40, color: MUTED, opacity: ramp(frame, 10, 16) }}>{sb.outro.headline}</div>
      <div style={{ position: "absolute", top: 590, left: 960 - btnW / 2, width: btnW, height: 130, borderRadius: 65, background: accent, color: onAccent, display: "flex", alignItems: "center", justifyContent: "center", fontFamily: sans, fontWeight: 700, fontSize: fit(label, 50, btnW - 100, 0.55), scale: String(0.85 + 0.15 * btn), opacity: btn, boxShadow: `0 24px 70px ${rgba(accent, 0.5)}` }}>{label}</div>
    </AbsoluteFill>
  );
};

export const demo: StyleModule = {
  bg: BG,
  // A bright, saturated version of the brand colour so it reads on the dark canvas.
  accent: (sb) => readableOn(sb.accent, true),
  Background: ({ accent }) => <Background accent={accent} />,
  watermark: { color: INK, background: BG, font: mono },
  scenes: {
    "demo.intro": Intro,
    "demo.walk": Walk,
    "demo.outro": Outro,
  },
};
