import { basename } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { object, limits, type Usage } from "./usage.js";

export type State = "idle" | "working" | "attention" | "done" | "error" | "stopped";
export type Settings = {
  project?: string;
  label?: string;
  slot?: number;
  steady?: boolean;
  detail?: string;
  metric?: string;
};
export interface Session {
  id: string;
  cwd: string;
  state: State;
  since: number;
  updated: number;
  turn: string;
  model: string;
  effort: string;
  capacity: number;
  tokens?: number;
  agents: Set<string>;
  reason?: "question" | "permission" | "input";
  call?: string;
  hidden?: boolean;
}

export const validId = (id: unknown): id is string =>
  typeof id === "string" &&
  /^(?:[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}|thr_[a-z0-9_-]{1,100})$/i.test(id);
const str = (v: unknown) => (typeof v === "string" ? v : "");

export function metadata(record: unknown): Session | undefined {
  const row = object(record);
  const p = object(row.payload);
  if (
    row.type !== "session_meta" ||
    !validId(p.id) ||
    !["Codex Desktop", "codex_work_desktop", "codex_desktop"].includes(str(p.originator)) ||
    typeof p.source === "object" ||
    !str(p.cwd)
  )
    return;
  return {
    id: p.id,
    cwd: str(p.cwd),
    state: "idle",
    updated: 0,
    since: 0,
    turn: "",
    model: "",
    effort: "",
    capacity: 0,
    agents: new Set(),
  };
}

/** Only a boolean leaves this function. A question inside a code block isn't a prompt. */
export function endsInQuestion(message: unknown) {
  const text = str(message)
    .replace(/```[\s\S]*?```/g, "")
    .trimEnd();
  return /[?？][\s*_~"'”’»\])]*$/.test(text);
}

function change(s: Session, state: State, at: number, reason?: Session["reason"]) {
  if (s.state !== state || reason !== s.reason) s.since = at;
  s.state = state;
  s.reason = reason;
  s.call = undefined;
  if (state !== "working" && state !== "attention") s.agents.clear();
}

export function attention(s: Session, at: number) {
  if (s.state === "working" && at >= s.since) change(s, "attention", at, "permission");
}

export function apply(s: Session, input: unknown): Usage | undefined {
  const row = object(input);
  const at = Date.parse(str(row.timestamp));
  if (!Number.isFinite(at)) return;
  const p = object(row.payload);
  const type = p.type;
  if (row.type === "turn_context") {
    if (!s.turn) s.turn = str(p.turn_id);
    s.model = str(p.model) || s.model;
    s.effort = str(p.effort) || s.effort;
    s.cwd = str(p.cwd) || s.cwd;
    if (typeof p.model_context_window === "number") s.capacity = p.model_context_window;
    return;
  }
  if (row.type === "response_item") {
    if (
      ["function_call", "custom_tool_call"].includes(str(type)) &&
      /^(?:request_user_input(?:_async)?|ask_user|ask_user_question)$/i.test(str(p.name))
    ) {
      change(s, "attention", at, "input");
      s.call = str(p.call_id);
      s.updated = at;
    } else if (
      ["function_call_output", "custom_tool_call_output"].includes(str(type)) &&
      (s.reason === "permission" || (s.reason === "input" && s.call === p.call_id))
    ) {
      change(s, "working", at);
      s.updated = at;
    }
    return;
  }
  if (row.type !== "event_msg") return;
  if (type === "task_started" || type === "turn_started" || type === "user_message") {
    if (type !== "user_message" || s.state !== "working") {
      s.turn = str(p.turn_id);
      s.agents.clear();
      s.hidden = false;
      change(s, "working", at);
      s.since = at;
    }
    if (typeof p.model_context_window === "number") s.capacity = p.model_context_window;
    s.updated = at;
    return;
  }
  if (!s.updated && type === "token_count") change(s, "working", at);
  if (p.turn_id && s.turn && p.turn_id !== s.turn) return;
  s.updated = at;
  switch (type) {
    case "token_count": {
      const info = object(p.info);
      const last = object(info.last_token_usage);
      if (typeof info.model_context_window === "number") s.capacity = info.model_context_window;
      if (typeof last.total_tokens === "number") s.tokens = last.total_tokens;
      else if (typeof last.input_tokens === "number")
        s.tokens = last.input_tokens + Number(last.output_tokens ?? 0);
      return limits(p.rate_limits, at, "file");
    }
    case "item_completed": {
      const item = object(p.item);
      const id = str(item.agent_thread_id);
      if (item.type === "SubAgentActivity" && id) {
        if (item.kind === "started") s.agents.add(id);
        else if (["completed", "failed", "stopped", "cancelled"].includes(str(item.kind)))
          s.agents.delete(id);
      }
      if (
        s.reason === "permission" &&
        ["CommandExecution", "FileChange", "McpToolCall"].includes(str(item.type))
      ) {
        change(s, "working", at);
      }
      break;
    }
    case "request_user_input":
      change(s, "attention", at, "input");
      s.call = str(p.call_id);
      break;
    case "exec_approval_request":
    case "apply_patch_approval_request":
    case "request_permissions":
      change(s, "attention", at, "permission");
      break;
    case "task_complete":
    case "turn_complete":
    case "turn_completed":
      s.agents.clear();
      if (p.status === "failed" || p.error || s.state === "error") change(s, "error", at);
      else if (endsInQuestion(p.last_agent_message)) change(s, "attention", at, "question");
      else change(s, "done", at);
      break;
    case "turn_aborted":
    case "turn_interrupted":
      change(s, "stopped", at);
      break;
    case "turn_failed":
    case "error":
      if (p.will_retry !== true) change(s, "error", at);
      break;
  }
}

export function context(s: Session) {
  if (s.tokens == null || !Number.isFinite(s.tokens) || s.capacity <= 0) return;
  return Math.min(100, Math.max(0, Math.round((100 * s.tokens) / s.capacity)));
}

export const project = (s: Session) => basename(s.cwd).trim() || "Codex";
const priority = { attention: 0, error: 1, done: 2, stopped: 3, working: 4, idle: 5 };
export function alerts(all: Session[]) {
  return all
    .filter((s) => !s.hidden && priority[s.state] <= 2)
    .sort((a, b) => priority[a.state] - priority[b.state] || a.since - b.since);
}

export function threadURL(id: string) {
  if (!validId(id)) throw new Error("Invalid thread");
  return "codex://threads/" + id;
}
export async function openSession(
  s: Session,
  open = async (url: string) => {
    await promisify(execFile)("/usr/bin/open", [url], { timeout: 5000 });
  },
) {
  const since = s.since,
    turn = s.turn;
  await open(threadURL(s.id));
  if (s.since !== since || s.turn !== turn) return;
  // A live approval is still waiting after bringing the app forward.
  if (["done", "error", "stopped"].includes(s.state) || s.reason === "question") {
    change(s, "idle", Date.now());
  }
}

function matches(s: Session, filter: string) {
  const needle = filter.trim().replace(/\/+$/, "").toLowerCase();
  const value = needle.includes("/") ? s.cwd.trim().replace(/\/+$/, "") : project(s);
  return value.toLowerCase() === needle;
}

/** Bind project keys first. Preserve other placements across incremental updates. */
export class Placements {
  private previous = new Map<string, string>();
  assign(keys: Map<string, Settings>, all: Session[]) {
    const sessions = all.filter((s) => !s.hidden && s.updated > 0).sort((a, b) => b.updated - a.updated);
    const result = new Map<string, Session>();
    const taken = new Set<string>();
    const claim = (key: string, s?: Session) => {
      if (!s || taken.has(s.id)) return;
      taken.add(s.id);
      result.set(key, s);
    };
    const automatic: string[] = [];
    for (const [key, cfg] of [...keys].sort((a, b) => (a[1].slot ?? 0) - (b[1].slot ?? 0))) {
      const filter = cfg.project?.trim();
      if (!filter) {
        automatic.push(key);
        continue;
      }
      const group = sessions.filter((s) => !taken.has(s.id) && matches(s, filter));
      claim(key, alerts(group).find((s) => s.state === "attention") ?? group[0]);
    }
    for (const key of automatic) {
      claim(
        key,
        sessions.find((s) => s.id === this.previous.get(key)),
      );
    }
    const ordered = [...sessions].sort((a, b) => {
      const weight = (s: Session) => (s.state === "working" ? 1 : priority[s.state]);
      return weight(a) - weight(b);
    });
    for (const key of automatic) {
      if (!result.has(key))
        claim(
          key,
          ordered.find((s) => !taken.has(s.id)),
        );
    }
    // Reuse acknowledged or interrupted slots before hiding a new task.
    for (const s of ordered) {
      if (taken.has(s.id) || ["idle", "stopped"].includes(s.state)) continue;
      const free = automatic
        .filter((k) => ["idle", "stopped"].includes(result.get(k)?.state ?? ""))
        .sort((a, b) => result.get(a)!.updated - result.get(b)!.updated)[0];
      if (free) claim(free, s);
    }
    this.previous = new Map([...result].map(([key, s]) => [key, s.id]));
    return result;
  }
}
