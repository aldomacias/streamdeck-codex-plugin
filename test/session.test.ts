import test from "node:test";
import assert from "node:assert/strict";
import {
  metadata,
  apply,
  context,
  openSession,
  endsInQuestion,
  threadURL,
  Placements,
  type Settings,
} from "../src/session.js";
import { limits, UsageStore } from "../src/usage.js";
import { isPulsing, sessionFace, usageFace, countdown } from "../src/render.js";

const now = Date.now();
const meta = { id: "thr_acme", cwd: "/workspace/Acme", originator: "Codex Desktop", source: "vscode" };
function sample(id = meta.id, cwd = meta.cwd) {
  return metadata({ type: "session_meta", payload: { ...meta, id, cwd } })!;
}
function event(type: string, extra: object = {}, time = now) {
  return { timestamp: new Date(time).toISOString(), type: "event_msg", payload: { type, ...extra } };
}

test("Only desktop originators, no child sessions or malformed identifiers", () => {
  for (const patch of [{ originator: "codex-tui" }, { source: { subagent: "child" } }, { id: "../tmp" }]) {
    assert.equal(metadata({ type: "session_meta", payload: { ...meta, ...patch } }), undefined);
  }
  assert.ok(metadata({ type: "session_meta", payload: { ...meta, originator: "codex_work_desktop" } }));
  assert.throws(() => threadURL("thr_A?prompt=etc"));
  assert.throws(() => threadURL("/etc"));
});

test("Active, children, finished, acknowledged and interrupted", async () => {
  const s = sample();
  apply(s, event("task_started", { turn_id: "a" }));
  assert.equal(s.state, "working");
  const item = (kind: string, agent_thread_id: string) =>
    event("item_completed", { item: { type: "SubAgentActivity", kind, agent_thread_id } });
  for (const id of ["a", "a", "b"]) apply(s, item("started", id));
  assert.equal(s.agents.size, 2);
  apply(s, item("completed", "b"));
  assert.equal(s.agents.size, 1);
  apply(s, event("task_complete", { turn_id: "previous" }));
  assert.equal(s.state, "working");
  apply(s, event("task_complete", { turn_id: "a", last_agent_message: "Quedó listo." }, now + 1));
  assert.equal(s.state, "done");
  assert.equal(s.agents.size, 0);
  await assert.rejects(
    openSession(s, async () => {
      throw Error("unavailable");
    }),
  );
  assert.equal(s.state, "done");
  await openSession(s, async (url) => assert.equal(url, "codex://threads/thr_acme"));
  assert.equal(s.state, "idle");
  apply(s, event("task_started", { turn_id: "b" }));
  apply(s, event("turn_aborted"));
  assert.equal(s.state, "stopped");
});

test("Distinguishes permission and input from a question at the end", async () => {
  const s = sample();
  apply(s, event("task_started"));
  apply(s, event("request_permissions"));
  await openSession(s, async () => {});
  assert.equal(s.reason, "permission");
  apply(s, event("item_completed", { item: { type: "CommandExecution" } }));
  assert.equal(s.state, "working");
  const tool = (type: string, call_id: string) => ({
    type: "response_item",
    timestamp: new Date().toISOString(),
    payload: { type, name: "request_user_input", call_id },
  });
  apply(s, tool("function_call", "a"));
  apply(s, tool("function_call_output", "b"));
  assert.equal(s.reason, "input");
  apply(s, tool("function_call_output", "a"));
  assert.equal(s.state, "working");
  apply(s, event("task_complete", { last_agent_message: "**¿Cómo seguimos?**" }));
  assert.equal(s.reason, "question");
  await openSession(s, async () => {});
  assert.equal(s.state, "idle");
  assert.equal(endsInQuestion("Listo.\n```\nfoo?\n```"), false);
  assert.equal(endsInQuestion("¿Dudas? Está resuelto."), false);
});

test("A new turn arriving during activation is never acknowledged", async () => {
  const s = sample();
  apply(s, event("task_complete"));
  await openSession(s, async () => {
    apply(s, event("task_started", {}, now + 100));
    apply(s, event("task_complete", { last_agent_message: "¿Sí?" }, now + 101));
  });
  assert.equal(s.reason, "question");
});

test("The last request determines context, not cumulative tokens", () => {
  const s = sample();
  apply(s, {
    type: "turn_context",
    timestamp: new Date().toISOString(),
    payload: { model: "gpt-6.3-astra", effort: "xhigh" },
  });
  apply(
    s,
    event("token_count", {
      info: {
        model_context_window: 50000,
        total_token_usage: { total_tokens: 800000 },
        last_token_usage: { total_tokens: 12000 },
      },
    }),
  );
  assert.equal(context(s), 24);
  assert.match(sessionFace(s, {}, 1), /6.3A · XAlto/);
  assert.match(sessionFace(s, {}, 1), /24%/);
  assert.doesNotMatch(sessionFace(s, { label: "<a>&</a>" }, 1), /<a>/);
});

test("Stable assignments, exact project path and no duplicate automatic key", () => {
  const a = { ...sample(), updated: now },
    b = { ...sample("thr_b", "/other/Acme"), updated: now + 1 };
  const placements = new Placements();
  const keys = new Map<string, Settings>([
    ["one", { slot: 1 }],
    ["two", { slot: 2 }],
  ]);
  const get = () => placements.assign(keys, [a, b]);
  assert.equal(get().get("one"), b);
  a.updated = now + 2;
  assert.equal(get().get("one"), b);
  keys.set("fixed", { project: "/other/Acme" });
  const next = get();
  assert.equal(next.get("fixed"), b);
  assert.equal(next.size, 2);
  assert.equal(new Set(next.values()).size, 2);
  b.hidden = true;
  assert.equal(get().size, 1);
  apply(b, event("task_started"));
  assert.equal(get().get("fixed"), b);
});

test("A dedicated key prioritizes the oldest pending question over a recent error", () => {
  const [a, b, c] = [sample(), sample("thr_b"), sample("thr_c")];
  apply(a, event("task_complete", { last_agent_message: "¿Procedo?" }, now));
  apply(b, event("request_permissions", {}, now + 1));
  apply(c, event("turn_failed", {}, now + 2));
  const keys = new Map([["fixed", { project: "Acme" }]]);
  assert.equal(new Placements().assign(keys, [c, b, a]).get("fixed"), a);
});

test("Empty, idle and paused keys dim the entire face while work and completion stay distinct", () => {
  const s = sample();
  s.tokens = s.capacity = 100;
  apply(s, event("task_started"));
  const active = sessionFace(s, {}, 0);
  assert.match(active, /#083c77/);
  assert.notEqual(active, sessionFace(s, {}, 1));
  assert.equal(active, sessionFace(s, { steady: true }, 1));
  apply(s, event("task_complete"));
  assert.match(sessionFace(s, {}, 0), /#10382e/);
  assert.equal(sessionFace(s, {}, 0), sessionFace(s, {}, 1, false, now + 750));
  assert.equal(isPulsing(s, now), false);
  apply(s, event("turn_aborted"));
  for (const face of [sessionFace(undefined, {}, 0), sessionFace(sample(), {}, 0), sessionFace(s, {}, 0)]) {
    assert.match(face, /#0b0e12/);
    assert.doesNotMatch(face, /#f6f8ff|#ffbf59|stroke-width="5"/);
  }
});

test("Questions, inputs, permissions and errors pulse only their border three times, then stay fixed", () => {
  for (const type of ["task_complete", "request_user_input", "request_permissions", "turn_failed"]) {
    const s = sample();
    apply(s, event(type, { last_agent_message: "¿Procedo?" }));
    const face = (ms: number, steady = false) => sessionFace(s, { steady }, 0, false, now + ms);
    assert.match(face(0), type === "turn_failed" ? /#591a2c/ : /#59330a/);
    assert.equal(isPulsing(s, now - 1), false);
    for (const start of [0, 1500, 3000]) {
      assert.match(face(start), /stroke-width="5" opacity="0.28"/);
      assert.equal(face(start).replace('opacity="0.28"', 'opacity="1.00"'), face(start + 750));
      assert.equal(face(start, true), face(start + 750, true));
    }
    assert.equal(isPulsing(s, now + 4499), true);
    assert.equal(isPulsing(s, now + 4500), false);
    assert.equal(face(4500), face(0, true));
    assert.equal(face(4500), face(60000));
    apply(s, event("task_started", {}, now + 100));
    assert.equal(isPulsing(s, now + 100), false);
  }
});

test("Duration, not primary/secondary position, defines each usage bucket", () => {
  const raw = { primary: { window_minutes: 10080, used_percent: 45, resets_at: now / 1000 + 12000 } };
  const usage = limits(raw, now, "file");
  assert.equal(usage?.week?.used, 45);
  assert.equal(usage?.five, undefined);
  assert.match(usageFace(usage, "auto", now), /Semana/);
  assert.match(usageFace(usage, "five", now), /Sin datos/);
  assert.doesNotMatch(usageFace(usage, "auto", now + 13000000), /45%/);
  assert.equal(limits({ ...raw, limit_id: "other" }, now, "file"), undefined);
  const api = limits(
    {
      rateLimitsByLimitId: {
        codex: { ...raw, secondary: { windowDurationMins: 300, usedPercent: 17, resetsAt: 123 } },
      },
    },
    now,
    "app",
  );
  assert.deepEqual(api?.five, { used: 17, reset: 123000 });
  assert.equal(countdown(now + 86400000, now), "1d 0h");
});

test("Shared usage query, retry cooldown and cached data on failure", async () => {
  let calls = 0;
  const store = new UsageStore(async () => {
    if (++calls > 1) throw Error("offline");
    return { at: now, source: "app", week: { used: 33, reset: 0 } };
  });
  await Promise.all([store.refresh(now), store.refresh(now)]);
  await store.refresh(now + 10, true);
  assert.equal(calls, 1);
  await store.refresh(now + 20000, true);
  assert.equal(store.failed, true);
  assert.equal(store.latest?.week?.used, 33);
});

test("A terminal failure remains visible when Codex then closes the turn", () => {
  const s = sample();
  apply(s, event("task_started"));
  apply(s, event("error", { will_retry: true }));
  assert.equal(s.state, "working");
  apply(s, event("error"));
  apply(s, event("task_complete"));
  assert.equal(s.state, "error");
});
