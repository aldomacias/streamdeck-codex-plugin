import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { appendFile, mkdir, mkdtemp, readFile, readdir, rm, writeFile, stat } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { Monitor } from "../src/monitor.js";
import { configure } from "../src/permissions.js";

async function temp(t: TestContext) {
  const base = await mkdtemp(join(tmpdir(), "codex-deck-"));
  t.after(() => rm(base, { recursive: true, force: true }));
  return base;
}
function line(type: string, payload: object) {
  return JSON.stringify({ timestamp: new Date(Date.now() - 200).toISOString(), type, payload }) + "\n";
}
const meta = line("session_meta", {
  id: "thr_demo",
  originator: "Codex Desktop",
  cwd: "/tmp/Árbol",
  source: "vscode",
});
const start = line("event_msg", { type: "task_started", turn_id: "turn" });
async function setup(t: TestContext) {
  const base = await temp(t);
  const dir = join(base, "sessions", new Date().toISOString().slice(0, 10).replaceAll("-", "/"));
  await mkdir(dir, { recursive: true });
  const markers = join(base, "Library/Caches/com.aldomacias.codex-deck");
  const monitor = new Monitor(undefined, base, markers);
  t.after(() => monitor.close());
  return { monitor, base, markers, file: join(dir, "rollout-demo.jsonl") };
}

test("Tail handles partial UTF-8, duplicate ticks, truncation and deletion", async (t) => {
  const { monitor, file } = await setup(t);
  await writeFile(file, meta + start);
  await monitor.tick();
  const s = monitor.sessions()[0];
  assert.equal(s.state, "working");
  const bytes = Buffer.from(
    line("event_msg", { type: "task_complete", last_agent_message: "¿Continuar?" }),
  );
  const offset = bytes.indexOf("¿") + 1;
  await appendFile(file, bytes.subarray(0, offset));
  await monitor.tick(Date.now(), true);
  assert.equal(s.state, "working");
  await appendFile(file, bytes.subarray(offset));
  await monitor.tick(Date.now(), true);
  await monitor.tick(Date.now(), true);
  assert.equal(s.state, "attention");
  assert.equal(monitor.sessions().length, 1);
  assert.doesNotMatch(JSON.stringify(s), /Continuar/);
  await writeFile(file, meta + line("event_msg", { type: "turn_aborted" }));
  await monitor.tick(Date.now(), true);
  assert.equal(monitor.sessions()[0].state, "stopped");
  await rm(file);
  await monitor.tick(Date.now(), true);
  assert.equal(monitor.sessions().length, 0);
});

test("Long histories and large tool outputs cannot hide the last complete event", async (t) => {
  const { monitor, file } = await setup(t);
  await writeFile(
    file,
    meta +
      line("response_item", { output: "x".repeat(7 * 1024 * 1024) }) +
      start +
      line("event_msg", { type: "task_complete" }),
  );
  await monitor.tick();
  assert.equal(monitor.sessions()[0].state, "done");
});

test(
  "Optional permission hook, macOS shell, backup, idempotent install and clean removal",
  { skip: process.platform !== "darwin" },
  async (t) => {
    const { monitor, file, base, markers } = await setup(t);
    await writeFile(file, meta + start);
    await monitor.tick();
    const hooks = join(base, "hooks.json");
    const original = {
      hooks: { PermissionRequest: [{ hooks: [{ type: "command", command: "true" }] }], Stop: [] },
    };
    await writeFile(hooks, JSON.stringify(original));
    assert.equal(await configure(base, "install"), true);
    assert.equal(await configure(base, "install"), true);
    const config = JSON.parse(await readFile(hooks, "utf8"));
    assert.equal(config.hooks.PermissionRequest.length, 2);
    assert.equal((await readdir(base)).filter((e) => e.startsWith("hooks.json.bak")).length, 1);
    const command = config.hooks.PermissionRequest[1].hooks[0].command;
    const run = (session_id: string) =>
      execFileSync("/bin/sh", ["-c", command], {
        env: { HOME: base },
        input: JSON.stringify({ session_id, tool_input: { command: "private text" } }),
      });
    run("../invalid");
    run("thr_demo");
    assert.deepEqual(await readdir(markers), ["thr_demo"]);
    assert.equal((await stat(join(markers, "thr_demo"))).size, 0);
    await monitor.tick(Date.now(), true);
    assert.equal(monitor.sessions()[0].reason, "permission");
    await appendFile(file, line("event_msg", { type: "task_complete" }));
    await monitor.tick(Date.now(), true);
    assert.equal(monitor.sessions()[0].state, "done");
    assert.equal(await configure(base, "remove"), false);
    assert.deepEqual(JSON.parse(await readFile(hooks, "utf8")), original);
  },
);

test("Invalid hook configurations are never overwritten", async (t) => {
  const base = await temp(t),
    path = join(base, "hooks.json");
  await writeFile(path, "bad json");
  await assert.rejects(configure(base, "install"));
  assert.equal(await readFile(path, "utf8"), "bad json");
});

test("Startup finds recently resumed threads from old directories and ignores other clients", async (t) => {
  const { base, monitor, file } = await setup(t);
  const dir = join(base, "sessions", "2023", "02", "10");
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, "rollout-old.jsonl"), meta + start);
  await writeFile(file, meta.replace("Codex Desktop", "codex-tui") + start);
  await monitor.tick();
  assert.equal(monitor.sessions().length, 1);
  assert.equal(monitor.sessions()[0].id, "thr_demo");
});
