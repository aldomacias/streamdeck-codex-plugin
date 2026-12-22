import type { JsonValue } from "@elgato/utils";
import streamDeck, {
  SingletonAction,
  type KeyAction,
  type WillAppearEvent,
  type WillDisappearEvent,
  type KeyDownEvent,
  type KeyUpEvent,
  type DidReceiveSettingsEvent,
  type SendToPluginEvent,
} from "@elgato/streamdeck";
import { home, Monitor } from "./monitor.js";
import { Placements, openSession, type Session, type Settings } from "./session.js";
import { sessionFace, usageFace, isPulsing } from "./render.js";
import { configure } from "./permissions.js";
import { object } from "./usage.js";

type Kind = "session" | "usage";
type Key = {
  action: KeyAction<Settings>;
  kind: Kind;
  cfg: Settings;
  image?: string;
  target?: Session;
  press?: { target: Session; at: number; turn: string };
};
const keys = new Map<string, Key>();
const placements = new Placements();
const monitor = new Monitor();
let pulseTimer: NodeJS.Timeout | undefined;
let timer: NodeJS.Timeout | undefined;
let frame = 0;

function display(k: Key, image: string) {
  if (k.image === image) return;
  k.image = image;
  void k.action.setImage("data:image/svg+xml;base64," + Buffer.from(image).toString("base64")).catch(() => {
    if (k.image === image) k.image = undefined;
  });
}

// Only refresh the pulsing borders between monitor ticks. Never replay old alerts.
function animate() {
  const now = Date.now();
  let active = false;
  for (const k of keys.values()) {
    if (k.kind !== "session" || k.cfg.steady || !k.target) continue;
    if (k.target.state !== "attention" && k.target.state !== "error") continue;
    active ||= isPulsing(k.target, now);
    display(k, sessionFace(k.target, k.cfg, frame, monitor.unavailable, now));
  }
  if (!active) {
    clearInterval(pulseTimer);
    pulseTimer = undefined;
  }
}

function paint() {
  const now = Date.now();
  const configs = new Map<string, Settings>();
  for (const [id, k] of keys) if (k.kind === "session") configs.set(id, k.cfg);
  const bound = placements.assign(configs, monitor.sessions(now));
  const usage = monitor.usage;
  for (const [id, k] of keys) {
    if (k.kind === "usage") {
      display(k, usageFace(usage.latest, k.cfg.metric || "auto", now, usage.pending, usage.failed));
      continue;
    }
    k.target = bound.get(id);
    display(k, sessionFace(k.target, k.cfg, frame, monitor.unavailable, now));
    if (!pulseTimer && k.target && !k.cfg.steady && isPulsing(k.target, now))
      pulseTimer = setInterval(animate, 100);
  }
}
async function tick(force = false) {
  await monitor.tick(Date.now(), force);
  if (!keys.size) {
    monitor.close();
    return;
  }
  if ([...keys.values()].some((k) => k.kind === "usage")) void monitor.usage.refresh(Date.now());
  frame++;
  paint();
}

class DeckAction extends SingletonAction<Settings> {
  override readonly manifestId: string;
  constructor(readonly kind: Kind) {
    super();
    this.manifestId = "com.aldomacias.codex-deck." + kind;
  }

  override onWillAppear(ev: WillAppearEvent<Settings>) {
    if (!ev.action.isKey()) return;
    const cfg = { ...ev.payload.settings };
    if (this.kind === "session" && !cfg.slot) {
      const used = new Set([...keys.values()].map((k) => k.cfg.slot));
      let slot = 1;
      while (used.has(slot)) slot++;
      cfg.slot = slot;
      void ev.action.setSettings(cfg);
    }
    keys.set(ev.action.id, { action: ev.action, cfg, kind: this.kind });
    paint();
    if (!timer) {
      timer = setInterval(() => void tick(), 500);
      void tick(true);
    }
  }

  override onWillDisappear(ev: WillDisappearEvent<Settings>) {
    keys.delete(ev.action.id);
    if (keys.size) paint();
    else {
      clearInterval(pulseTimer);
      pulseTimer = undefined;
      clearInterval(timer);
      timer = undefined;
      monitor.close();
    }
  }

  override onDidReceiveSettings(ev: DidReceiveSettingsEvent<Settings>) {
    const k = keys.get(ev.action.id);
    if (k) {
      k.cfg = ev.payload.settings;
      paint();
    }
  }

  override onKeyDown(ev: KeyDownEvent<Settings>) {
    const k = keys.get(ev.action.id);
    if (k?.target) k.press = { target: k.target, at: Date.now(), turn: k.target.turn };
  }

  override async onKeyUp(ev: KeyUpEvent<Settings>) {
    const k = keys.get(ev.action.id);
    if (!k) return;
    if (k.kind === "usage") {
      await monitor.usage.refresh(Date.now(), true);
      if (monitor.usage.failed) await ev.action.showAlert();
      paint();
      return;
    }
    const press = k.press;
    k.press = undefined;
    if (!press) {
      await ev.action.showAlert();
      return;
    }
    if (k.kind === "session" && Date.now() - press.at >= 1200) {
      if (press.target.turn === press.turn) press.target.hidden = true;
      await ev.action.showOk();
    } else {
      try {
        await openSession(press.target);
      } catch {
        await ev.action.showAlert();
      }
    }
    paint();
  }

  override async onSendToPlugin(ev: SendToPluginEvent<JsonValue, Settings>) {
    if (this.kind !== "session") return;
    const mode = object(ev.payload).permissions;
    if (mode !== "status" && mode !== "install" && mode !== "remove") return;
    try {
      const enabled = await configure(home, mode);
      await streamDeck.ui.sendToPropertyInspector({ enabled });
    } catch {
      await streamDeck.ui.sendToPropertyInspector({ error: true });
    }
  }
}

for (const kind of ["session", "usage"] as const) streamDeck.actions.registerAction(new DeckAction(kind));
await streamDeck.connect();
