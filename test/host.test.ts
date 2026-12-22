import assert from "node:assert/strict";
import { once } from "node:events";
import { spawn } from "node:child_process";
import { readFile, readdir, mkdir, mkdtemp, writeFile, appendFile, rm, cp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import test from "node:test";
import { WebSocketServer, type WebSocket } from "ws";

test(
  "Built plugin registers with Stream Deck, pulses a session key, handles a hold and follows a new turn",
  { timeout: 18000 },
  async (t) => {
    const base = await mkdtemp(join(tmpdir(), "deck-host-"));
    const uuid = "com.aldomacias.codex-deck";
    const cwd = join(base, uuid + ".sdPlugin");
    await cp(resolve(uuid + ".sdPlugin"), cwd, {
      recursive: true,
      filter: (path) => !path.endsWith("/logs"),
    });
    const events = join(base, "sessions", new Date().toISOString().slice(0, 10).replaceAll("-", "/"));
    await mkdir(events, { recursive: true });
    const file = join(events, "rollout-monitor.jsonl");
    const row = (type: string, payload: object) =>
      JSON.stringify({ type, timestamp: new Date().toISOString(), payload }) + "\n";
    const event = (type: string, extra = {}) => row("event_msg", { type, ...extra });
    await writeFile(
      file,
      row("session_meta", {
        id: "thr_demo",
        originator: "Codex Desktop",
        cwd: "/tmp/Sample",
        source: "vscode",
      }) + event("task_started"),
    );
    const host = new WebSocketServer({ host: "127.0.0.1", port: 0 });
    await once(host, "listening");
    const address = host.address();
    assert.ok(address && typeof address !== "string");
    const manifest = JSON.parse(await readFile(join(cwd, "manifest.json"), "utf8"));
    assert.deepEqual(
      manifest.Actions.map((a: { UUID: string }) => a.UUID),
      [uuid + ".session", uuid + ".usage"],
    );
    const info = {
      application: { version: "8.0.0", language: "es", platform: "mac", platformVersion: "15.0.0" },
      plugin: { uuid, version: manifest.Version },
      devices: [{ id: "deck", name: "Test", type: 0, size: { columns: 5, rows: 3 } }],
    };
    let client: WebSocket | undefined,
      registered = false,
      ok = false;
    const questions: string[] = [];
    const faces = new Map<string, string>();
    host.on("connection", (socket) => {
      client = socket;
      socket.on("message", (raw) => {
        const msg = JSON.parse(raw.toString());
        if (msg.event === "registerPlugin") registered = msg.uuid === "test-id";
        if (msg.event === "showOk") ok = true;
        if (msg.event === "setImage") {
          const svg = Buffer.from(msg.payload.image.split(",")[1], "base64").toString("utf8");
          faces.set(msg.context, svg);
          if (svg.includes("Pregunta")) questions.push(svg);
        }
      });
    });
    const child = spawn(
      process.execPath,
      [
        "bin/plugin.js",
        "-port",
        String(address.port),
        "-pluginUUID",
        "test-id",
        "-registerEvent",
        "registerPlugin",
        "-info",
        JSON.stringify(info),
      ],
      { cwd, env: { ...process.env, CODEX_HOME: base, HOME: base } },
    );
    let stderr = "";
    child.stderr.on("data", (line) => (stderr += line));
    t.after(async () => {
      child.kill();
      client?.terminate();
      host.close();
      await rm(base, { recursive: true, force: true });
    });
    async function until(check: () => boolean, name: string) {
      for (let i = 0; i < 125; i++) {
        if (check()) return;
        if (child.exitCode !== null) break;
        await delay(50);
      }
      for (const log of await readdir(join(cwd, "logs")).catch(() => []))
        stderr += await readFile(join(cwd, "logs", log), "utf8");
      assert.fail(
        name + " " + stderr + " " + [...faces].map(([k, v]) => k + v.replace(/<[^>]+>/g, "")).join(","),
      );
    }
    await until(() => registered, "register");
    const send = (kind: string, event: string) =>
      client!.send(
        JSON.stringify({
          action: uuid + "." + kind,
          event,
          context: kind,
          device: "deck",
          payload: { settings: {}, controller: "Keypad", coordinates: { column: 0, row: 0 } },
        }),
      );
    const has = (kind: string, text: string) => faces.get(kind)?.includes(text) ?? false;
    send("session", "willAppear");
    await until(() => has("session", "Activo") && has("session", "#083c77"), "active");
    const started = Date.now();
    await appendFile(file, event("task_complete", { last_agent_message: "¿Continuar?" }));
    await until(() => questions.length >= 3, "animated question");
    assert.ok(questions.every((svg) => svg.includes("#59330a")));
    await until(
      () => has("session", 'stroke-width="5" opacity="0.65"') && Date.now() - started >= 4500,
      "settled",
    );
    const count = questions.length;
    assert.ok(count > 20);
    await delay(650);
    assert.equal(questions.length, count);
    send("session", "keyDown");
    await delay(1300);
    send("session", "keyUp");
    await until(() => ok && has("session", "#0b0e12") && has("session", "S1"), "hold");
    await appendFile(file, event("task_started") + event("task_complete", { last_agent_message: "Listo." }));
    await until(() => has("session", "Listo") && has("session", "#10382e"), "done");
    send("session", "willDisappear");
  },
);
