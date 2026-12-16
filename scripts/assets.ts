import { Resvg } from "@resvg/resvg-js";
import { mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { inboxFace, sessionFace, usageFace } from "../src/render.js";
import type { Session } from "../src/session.js";
const folder = "com.aldomacias.codex-deck.sdPlugin";
const notices = ["@elgato/streamdeck", "@elgato/utils", "@streamdeck/core", "ws", "zod"]
  .map((name) => name + "\n" + readFileSync("node_modules/" + name + "/LICENSE", "utf8").trim())
  .join("\n\n")
  .replace(/\r\n/g, "\n");
writeFileSync(folder + "/LICENSE.txt", readFileSync("LICENSE", "utf8") + "\n" + notices + "\n");
const ink = "#f6faff";
const mark = (
  d: string,
  bg = false,
) => `<svg xmlns="http://www.w3.org/2000/svg" width="144" height="144" viewBox="0 0 144 144">
${bg ? '<rect width="144" height="144" fill="#0b1525" rx="30"/>' : ""}
<path d="${d}" fill="none" stroke="${bg ? "#83c1ff" : ink}" stroke-width="12" stroke-linejoin="round" stroke-linecap="round"/></svg>`;
function png(svg: string, path: string, width: number) {
  mkdirSync(dirname(path), { recursive: true });
  const image = new Resvg(svg, { fitTo: { mode: "width", value: width } }).render();
  writeFileSync(path, image.asPng());
}
const icons = {
  session: "M31 40l34 32-34 32M78 103h37",
  inbox: "M25 96h94l-11-22V54a36 36 0 1 0-72 0v20zM61 117q11 10 22 0",
  usage: "M33 109a53 53 0 1 1 78 0M72 72l25-24",
};
const brand = "M38 47l25 25-25 25M76 96h27M21 24h77l24 24v50l-22 22H23";
const actions = [
  [
    "session",
    "Sesión de Codex",
    "Muestra el proyecto, estado, modelo y contexto. Pulsa para abrir el hilo. Mantén 1,2 s para liberar la tecla.",
  ],
  [
    "inbox",
    "Avisos de Codex",
    "Abre la primera sesión pendiente. Prioriza preguntas y permisos, luego errores y tareas terminadas.",
  ],
  [
    "usage",
    "Consumo de Codex",
    "Muestra el uso de tu cuenta y el próximo reinicio. Pulsa para actualizar.",
  ],
] as const;
const manifest = {
  $schema: "https://schemas.elgato.com/streamdeck/plugins/manifest.json",
  Name: "Codex Deck",
  Version: "1.0.0.0",
  Author: "Aldo Macias",
  URL: "https://github.com/aldomacias/streamdeck-codex-plugin",
  Description:
    "Sigue tus conversaciones locales de Codex, abre el hilo que requiere atención y consulta tu consumo.",
  Category: "Codex Deck",
  CategoryIcon: "imgs/plugin/category-icon",
  Icon: "imgs/plugin/marketplace",
  CodePath: "bin/plugin.js",
  SDKVersion: 3,
  Software: { MinimumVersion: "7.1" },
  OS: [{ Platform: "mac", MinimumVersion: "12" }],
  Nodejs: { Version: "24" },
  UUID: "com.aldomacias.codex-deck",
  Actions: actions.map(([kind, Name, Tooltip]) => ({
    Name,
    Tooltip,
    UUID: "com.aldomacias.codex-deck." + kind,
    Icon: "imgs/" + kind + "/icon",
    PropertyInspectorPath: "ui/inspector.html",
    Controllers: ["Keypad"],
    UserTitleEnabled: false,
    SupportedInMultiActions: false,
    States: [{ Image: "imgs/" + kind + "/key", TitleAlignment: "middle" }],
  })),
};
writeFileSync(folder + "/manifest.json", JSON.stringify(manifest, null, 2) + "\n");
for (const [kind] of actions) {
  for (const scale of [1, 2]) {
    const suffix = scale === 2 ? "@2x.png" : ".png";
    png(mark(icons[kind]), folder + "/imgs/" + kind + "/icon" + suffix, 20 * scale);
    png(mark(icons[kind], true), folder + "/imgs/" + kind + "/key" + suffix, 72 * scale);
  }
}
png(mark(brand, true), folder + "/imgs/plugin/marketplace.png", 288);
png(mark(brand, true), folder + "/imgs/plugin/marketplace@2x.png", 576);
png(mark(brand), folder + "/imgs/plugin/category-icon.png", 28);
png(mark(brand), folder + "/imgs/plugin/category-icon@2x.png", 56);

const now = 1_800_000_000_000;
const sample: Session = {
  id: "thr_example",
  cwd: "/Acme",
  state: "working",
  since: now,
  updated: now,
  turn: "demo",
  model: "gpt-6.3-astra",
  effort: "high",
  tokens: 84000,
  capacity: 200000,
  agents: new Set(["one", "two"]),
};
const ask: Session = {
  ...sample,
  cwd: "/Portal",
  state: "attention",
  reason: "question",
  agents: new Set(),
  tokens: 46000,
};
const done: Session = {
  ...sample,
  cwd: "/Mobile",
  state: "done",
  tokens: 146000,
  effort: "medium",
  agents: new Set(),
};
const error: Session = { ...done, cwd: "/Pagos", state: "error", tokens: 124000 };
const data = {
  at: now,
  source: "app" as const,
  five: { used: 37, reset: now + 7920000 },
  week: { used: 78, reset: now + 277200000 },
};
const keys = [
  sessionFace(sample, {}, 0),
  sessionFace(ask, {}, 0),
  sessionFace(done, {}, 0),
  sessionFace(error, {}, 0),
  inboxFace([ask, done, error], 0),
  usageFace(data, "five", now),
  usageFace(data, "week", now),
  usageFace(data, "both", now),
];
const tiles = keys
  .map((svg, i) => {
    const x = 20 + (i % 4) * 160,
      y = 20 + Math.floor(i / 4) * 160;
    return `<g transform="translate(${x} ${y})"><rect width="144" height="144" rx="18" fill="#101827" stroke="#28384b" stroke-width="3"/>
    <clipPath id="cut${i}"><rect width="144" height="144" rx="18"/></clipPath>
    <g clip-path="url(#cut${i})">${svg.replace(/^<svg[^>]*>|<\/svg>$/g, "").replaceAll("surface", "surface" + i)}</g></g>`;
  })
  .join("");
const preview = `<svg xmlns="http://www.w3.org/2000/svg" width="664" height="344"><rect width="664" height="344" fill="#05090e" rx="28"/>${tiles}</svg>`;
png(preview, "docs/preview.png", 1328);
png(preview, "test/out/actual-size.png", 332);
