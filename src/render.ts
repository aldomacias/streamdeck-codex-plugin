import { context, project, type Session, type Settings, type State } from "./session.js";
import type { Usage, WindowUsage } from "./usage.js";

const blue = "#80bcff",
  amber = "#ffbf59",
  red = "#ff777b";
const white = "#f6f8ff",
  muted = "#a6b4ca",
  track = "#303c50";
const quiet = {
  background: "#0b0e12",
  accent: "#818a97",
  title: "#929ca9",
  detail: "#818a97",
  track: "#30343b",
};
const bright = { title: white, detail: "#ccddf3", track: "#0b1624" };
const palette = {
  working: { ...bright, background: "#083c77", accent: "#68caff" },
  attention: { ...bright, background: "#59330a", accent: "#ffcd62" },
  done: { ...bright, background: "#10382e", accent: "#66eab6" },
  error: { ...bright, background: "#591a2c", accent: "#ff939a" },
  idle: quiet,
  stopped: quiet,
} satisfies Record<State, typeof quiet>;
const names = {
  working: "Activo",
  attention: "Atención",
  done: "Listo",
  error: "Error",
  stopped: "Pausa",
  idle: "En espera",
};
const esc = (s: string) =>
  s
    .replace(/[\u0000-\u001f]/g, " ")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
const short = (s: string, max: number) => {
  const letters = Array.from(s.trim());
  return letters.length > max ? letters.slice(0, max - 1).join("") + "…" : letters.join("");
};
function text(s: string, x: number, y: number, size: number, color = white, weight = 600, align = "middle") {
  return `<text font-family="Arial" font-weight="${weight}" font-size="${size}" text-anchor="${align}" x="${x}" y="${y}" fill="${color}">${esc(s)}</text>`;
}
function rect(x: number, y: number, w: number, h: number, fill: string, r = 3, opacity = 1) {
  return `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${fill}" opacity="${opacity}"/>`;
}
function path(d: string, stroke: string, w: number) {
  return `<path d="${d}" fill="none" stroke="${stroke}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"/>`;
}
function usageSvg(body: string, color = blue) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="144" height="144" viewBox="0 0 144 144">
    <defs><linearGradient id="surface" x1="0%" y1="0%" x2="0%" y2="100%"><stop offset="0%" stop-color="#172133"/><stop offset="100%" stop-color="#090e17"/></linearGradient></defs>
    ${rect(0, 0, 144, 144, "url(#surface)", 0)}${rect(0, 0, 144, 41, color, 0, 0.08)}
    ${body}</svg>`;
}
const percentColor = (value: number) => (value >= 90 ? red : value >= 70 ? amber : blue);
const bar = (p: number | undefined, x: number, y: number, width: number, c: string, rail = track) =>
  rect(x, y, width, 8, rail, 4) + (p ? rect(x, y, Math.max(4, (width * p) / 100), 8, c, 4) : "");
function glyph(state: State, color: string, frame: number) {
  const icon = {
    done: "M10 21l7 7 13-15",
    attention: "M20 10v13 M20 30v.3",
    error: "M12 12l16 16M28 12L12 28",
    stopped: "M14 12v16 M25 12v16",
    idle: "M12 20h15",
    working: "M20 10a10 10 0 1 1-10 10",
  }[state];
  const spin = state === "working" ? ` transform="rotate(${(frame % 8) * 45} 20 20)"` : "";
  return `<g${spin}>${path(icon, color, 4.5)}</g>`;
}
function modelLine(s: Session) {
  const level: Record<string, string> = {
    minimal: "Mín",
    low: "Bajo",
    medium: "Med",
    high: "Alto",
    xhigh: "XAlto",
    none: "Sin",
  };
  const model = s.model
    .replace(/^gpt-/i, "")
    .replace(/-codex/i, "")
    .replace(/-astra/i, "A")
    .replace(/-sol/i, "S");
  return [short(model, 8), level[s.effort] || short(s.effort, 5)].filter(Boolean).join(" · ");
}
function projectLine(name: string, y: number, color: string) {
  const value = short(name, 10);
  const width = [...value].reduce(
    (n, l) =>
      n + (/[MW@%]/.test(l) ? 0.95 : /[li.]/.test(l) ? 0.3 : /[A-Z]|[^\x00-\x7F]/.test(l) ? 0.78 : 0.59),
    0,
  );
  return text(value, 72, y, Math.min(30, Math.floor(126 / width)), color, 700);
}

const pulseMs = 1500;
export function isPulsing(s: Session, now: number) {
  const elapsed = now - s.since;
  return (s.state === "attention" || s.state === "error") && elapsed >= 0 && elapsed < 3 * pulseMs;
}

function sessionSvg(body: string, theme: typeof quiet, elapsed?: number) {
  const opacity =
    elapsed === undefined ? 0.65 : (0.64 - 0.36 * Math.cos((2 * Math.PI * elapsed) / pulseMs)).toFixed(2);
  const edge =
    theme === quiet
      ? ""
      : `<rect x="2.5" y="2.5" width="139" height="139" rx="17" fill="none" stroke="${theme.accent}" stroke-width="5" opacity="${opacity}"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="144" height="144" viewBox="0 0 144 144">
    ${rect(0, 0, 144, 144, theme.background, 0)}${body}${edge}</svg>`;
}

export function sessionFace(
  s: Session | undefined,
  cfg: Settings,
  frame: number,
  missing = false,
  now = Date.now(),
) {
  const tag = cfg.label?.trim() || cfg.project?.trim().split("/").at(-1);
  if (!s)
    return sessionSvg(
      text("CODEX", 72, 27, 17, quiet.accent, 700) +
        path("M47 58l16 13-16 13M74 85h23", quiet.accent, 6) +
        projectLine(tag || (missing ? "Sin datos" : "S" + (cfg.slot || 1)), 119, quiet.accent),
      quiet,
    );
  const theme = palette[s.state],
    c = theme.accent,
    p = context(s);
  const label =
    s.reason === "permission"
      ? "Permiso"
      : s.reason === "question" || s.reason === "input"
        ? "Pregunta"
        : names[s.state];
  const count = s.agents.size;
  const info = cfg.detail === "time" ? since(s.since, now) : modelLine(s);
  return sessionSvg(
    glyph(s.state, c, cfg.steady ? 0 : frame) +
      text(label, 37, 27, count && label.length > 6 ? (count >= 10 ? 13 : 15) : 19, c, 700, "start") +
      (count ? text("+" + Math.min(count, 99), 137, 27, count >= 10 ? 14 : 17, c, 700, "end") : "") +
      projectLine(cfg.label?.trim() || project(s), 75, theme.title) +
      text(info || "Codex", 72, 101, info.length > 12 ? 16 : 19, theme.detail) +
      bar(p, 11, 120, 70, theme !== quiet && p !== undefined && p >= 90 ? amber : c, theme.track) +
      text(p === undefined ? "—" : p + "%", 135, 131, 20, theme.title, 700, "end"),
    theme,
    !cfg.steady && isPulsing(s, now) ? now - s.since : undefined,
  );
}

function since(at: number, now: number) {
  const seconds = Math.max(0, Math.floor((now - at) / 1000));
  return seconds < 60
    ? seconds + " s"
    : seconds < 3600
      ? Math.floor(seconds / 60) + " min"
      : Math.floor(seconds / 3600) + " h " + (Math.floor(seconds / 60) % 60) + " m";
}
export function countdown(at: number, now: number) {
  if (!at) return "—";
  const mins = Math.ceil((at - now) / 60000);
  if (mins <= 0) return "Venció";
  if (mins < 60) return mins + " min";
  if (mins < 1440) return Math.floor(mins / 60) + "h " + (mins % 60) + "m";
  return Math.floor(mins / 1440) + "d " + (Math.floor(mins / 60) % 24) + "h";
}
function arc(used: number, color: string) {
  const a = ((135 + (270 * used) / 100) * Math.PI) / 180;
  const xy = (n: number) => Math.round(n * 100) / 100;
  return path(
    `M44.42 107.58 A39 39 0 ${used > 66.667 ? 1 : 0} 1 ${xy(72 + 39 * Math.cos(a))} ${xy(80 + 39 * Math.sin(a))}`,
    color,
    9,
  );
}
export function usageFace(
  data: Usage | undefined,
  metric: string,
  now: number,
  pending = false,
  failed = false,
) {
  const { five, week } = data ?? {};
  const stale = data && (failed || now - data.at > 15 * 60000);
  const flag = stale ? text("!", 132, 26, 19, amber, 700) : "";
  if (metric === "both" || (metric === "auto" && five && week)) {
    const row = (w: WindowUsage | undefined, label: string, offset: number) => {
      const valid = w && (!w.reset || w.reset > now);
      const color = valid ? percentColor(w.used) : muted;
      return (
        text(label, 10, 23 + offset, 17, muted, 700, "start") +
        text(valid ? Math.round(w.used) + "%" : "—", 132, 29 + offset, 27, color, 700, "end") +
        bar(valid ? w.used : undefined, 11, 36 + offset, 121, color) +
        text(w ? countdown(w.reset, now) : "Sin datos", 11, 63 + offset, 17, muted, 500, "start")
      );
    };
    return usageSvg(
      row(five, "5 h", 0) + row(week, "7 d", 72) + (stale ? text("!", 126, 135, 18, amber) : ""),
    );
  }
  const weekly = metric === "week" || (metric === "auto" && !five && !!week);
  const w = weekly ? week : five;
  const title = weekly ? "Semana" : metric === "auto" && !w ? "Uso" : "5 horas";
  const valid = w && (!w.reset || w.reset > now);
  const c = valid ? percentColor(w.used) : muted;
  return usageSvg(
    text(title, 72, 27, 21, c, 700) +
      flag +
      arc(100, track) +
      (valid && w.used ? arc(w.used, c) : "") +
      text(valid ? Math.round(w.used) + "%" : "—", 72, 90, valid && w.used >= 99.5 ? 24 : 29, white, 700) +
      text(w ? countdown(w.reset, now) : pending ? "Leyendo…" : "Sin datos", 72, 134, 20, muted),
    c,
  );
}
