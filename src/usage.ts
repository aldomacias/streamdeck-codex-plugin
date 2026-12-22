import { spawn } from "node:child_process";
import { accessSync, constants } from "node:fs";
import { homedir } from "node:os";
import { createInterface } from "node:readline";

export interface WindowUsage {
  used: number;
  reset: number;
}
export interface Usage {
  five?: WindowUsage;
  week?: WindowUsage;
  at: number;
  source: "app" | "file";
}

export type Fields = Record<string, unknown>;
export function object(value: unknown): Fields {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Fields) : {};
}

/** App Server uses camelCase and rollouts use snake_case. Order varies by plan. */
export function limits(input: unknown, at: number, source: Usage["source"]): Usage | undefined {
  const data = object(input);
  const limit = object(object(data.rateLimitsByLimitId).codex ?? data.rateLimits ?? input);
  if ((limit.limit_id ?? limit.limitId ?? "codex") !== "codex") return;
  const usage: Usage = { at, source };
  for (const key of ["primary", "secondary"]) {
    const w = object(limit[key]);
    const used = w.used_percent ?? w.usedPercent;
    const mins = w.window_minutes ?? w.windowDurationMins;
    const reset = w.resets_at ?? w.resetsAt;
    if (typeof used !== "number" || !Number.isFinite(used) || used < 0) continue;
    const value = { used: Math.min(100, used), reset: typeof reset === "number" ? reset * 1000 : 0 };
    if (mins === 300) usage.five = value;
    if (mins === 10080) usage.week = value;
  }
  if (usage.five || usage.week) return usage;
}

export function codexBinary() {
  for (const base of ["/Applications", homedir() + "/Applications"]) {
    for (const app of ["ChatGPT", "Codex"]) {
      for (const bin of ["codex-cli/CodexCLI.app/Contents/MacOS/codex", "codex"]) {
        const file = base + "/" + app + ".app/Contents/Resources/" + bin;
        try {
          accessSync(file, constants.X_OK);
          return file;
        } catch {
          /* other app versions */
        }
      }
    }
  }
}

/** One short-lived, private stdio connection. No thread/start, credentials or remote listener. */
export function readAccount(binary = codexBinary(), timeout = 15000): Promise<Usage> {
  if (!binary) return Promise.reject(new Error("app unavailable"));
  return new Promise((resolve, reject) => {
    const child = spawn(binary, ["app-server", "--stdio"], {
      stdio: ["pipe", "pipe", "ignore"],
      cwd: homedir(),
    });
    const reader = createInterface({ input: child.stdout });
    const timer = setTimeout(() => finish(), timeout);
    let closed = false;
    function finish(value?: Usage) {
      if (closed) return;
      closed = true;
      clearTimeout(timer);
      reader.close();
      child.stdin.end();
      if (child.exitCode === null) {
        child.kill("SIGTERM");
        setTimeout(() => {
          if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
        }, 1500).unref();
      }
      if (value) resolve(value);
      else reject(new Error("limits unavailable"));
    }
    child.on("error", () => finish());
    child.on("close", () => finish());
    child.stdin.on("error", () => finish());
    const send = (message: Fields) => child.stdin.write(JSON.stringify(message) + "\n");
    reader.on("line", (line) => {
      try {
        const msg = JSON.parse(line);
        if (msg.id === 0 && msg.result) {
          send({ method: "initialized", params: {} });
          send({ id: 1, method: "account/rateLimits/read", params: {} });
        } else if (msg.id === 1) finish(limits(msg.result, Date.now(), "app"));
        else if (msg.id === 0 && msg.error) finish();
      } catch {
        /* Ignore unrelated output. */
      }
    });
    send({
      id: 0,
      method: "initialize",
      params: {
        clientInfo: { name: "codex_deck", title: "Codex Deck", version: "1.1.0" },
      },
    });
  });
}

export class UsageStore {
  latest?: Usage;
  pending = false;
  failed = false;
  private lastTry = 0;
  constructor(private readonly read = readAccount) {}

  record(value?: Usage) {
    if (!value || (this.latest && this.latest.at > value.at)) return;
    this.latest = value;
    this.failed = false;
  }

  async refresh(now: number, force = false) {
    const elapsed = now - this.lastTry;
    if (this.pending || elapsed < 10_000) return;
    const expired = [this.latest?.five, this.latest?.week].some((w) => w?.reset && w.reset <= now);
    if (!force && elapsed < (expired ? 60_000 : 300_000)) return;
    this.lastTry = now;
    this.pending = true;
    try {
      this.record(await this.read());
    } catch {
      this.failed = true;
    } finally {
      this.pending = false;
    }
  }
}
