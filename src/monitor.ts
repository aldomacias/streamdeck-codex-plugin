import { watch, type FSWatcher } from "node:fs";
import { open, readdir, stat, lstat, type FileHandle } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { apply, metadata, attention, type Session } from "./session.js";
import { markerDir } from "./permissions.js";
import { UsageStore } from "./usage.js";

export const home = resolve(process.env.CODEX_HOME || join(homedir(), ".codex"));
const MAX_LINE = 2 * 1024 * 1024;
const TAIL = 6 * 1024 * 1024;
const HOUR = 3600_000;
const rollout = /^\d{4}\/\d{2}\/\d{2}\/rollout-[\w-]+\.jsonl$/;
interface Cursor {
  inode: number;
  offset: number;
  partial: Buffer;
  skip: boolean;
  session?: Session;
  excluded?: boolean;
  marker?: number;
}

function parse(line: Buffer) {
  try {
    return JSON.parse(line.toString("utf8"));
  } catch {
    return;
  }
}

/** Tail by byte, including incomplete UTF-8 lines. Skip oversized tool output. */
async function read(file: FileHandle, cursor: Cursor, end: number, usage: UsageStore) {
  chunks: while (cursor.offset < end && !cursor.excluded) {
    const chunk = Buffer.allocUnsafe(Math.min(128 * 1024, end - cursor.offset));
    const { bytesRead } = await file.read(chunk, 0, chunk.length, cursor.offset);
    if (!bytesRead) break;
    const bytes = chunk.subarray(0, bytesRead);
    let start = 0;
    while (start < bytes.length) {
      const nl = bytes.indexOf(10, start);
      const part = bytes.subarray(start, nl === -1 ? bytes.length : nl);
      if (cursor.partial.length + part.length > MAX_LINE) cursor.skip = true;
      if (nl === -1) {
        if (!cursor.skip) cursor.partial = Buffer.concat([cursor.partial, part]);
        break;
      }
      if (!cursor.skip) {
        const record = parse(cursor.partial.length ? Buffer.concat([cursor.partial, part]) : part);
        if (!cursor.session) {
          cursor.session = metadata(record);
          if (!cursor.session) {
            cursor.excluded = true;
            return;
          }
          if (end - TAIL > cursor.offset + nl + 1) {
            cursor.offset = end - TAIL;
            cursor.partial = Buffer.alloc(0);
            cursor.skip = true;
            continue chunks;
          }
        } else if (record) usage.record(apply(cursor.session, record));
      }
      cursor.partial = Buffer.alloc(0);
      cursor.skip = false;
      start = nl + 1;
    }
    cursor.offset += bytesRead;
  }
}

export class Monitor {
  private files = new Map<string, Cursor>();
  private watcher?: FSWatcher;
  private queued = new Set<string>();
  private busy = false;
  private nextCheck = 0;
  private nextScan = 0;
  private root: string;
  private initial = true;
  unavailable = false;
  constructor(
    readonly usage = new UsageStore(),
    base = home,
    private markers = markerDir,
  ) {
    this.root = join(base, "sessions");
  }

  sessions(now = Date.now()) {
    const list: Session[] = [];
    for (const { session: s } of this.files.values()) {
      if (
        s &&
        s.updated &&
        now - s.updated < (s.state === "working" || s.state === "attention" ? 24 : 8) * HOUR
      )
        list.push(s);
    }
    return list;
  }

  private listen() {
    if (this.watcher) return;
    try {
      this.watcher = watch(this.root, { recursive: true, persistent: false }, (_, name) => {
        if (name && rollout.test(name)) this.queued.add(name);
        else this.nextScan = 0;
      });
      this.watcher.on("error", () => this.close());
    } catch {
      /* polling fallback */
    }
  }
  close() {
    this.watcher?.close();
    this.watcher = undefined;
    this.initial = true;
  }

  private async discover(now: number) {
    const candidates: { name: string; at: number }[] = [];
    await stat(this.root);
    // A conversation resumed today can be in a directory created months ago.
    // Check old dates only on startup. The recursive watcher sees later appends.
    const dates = new Set<string>();
    for (let i = -1; i <= 7; i++) {
      dates.add(new Date(now - i * 24 * HOUR).toISOString().slice(0, 10).replaceAll("-", "/"));
    }
    if (this.initial) {
      const folders = async (path: string, pattern: RegExp) => {
        const entries = await readdir(path, { withFileTypes: true }).catch(() => []);
        return entries.filter((e) => e.isDirectory() && pattern.test(e.name)).map((e) => e.name);
      };
      for (const y of await folders(this.root, /^\d{4}$/)) {
        for (const m of await folders(join(this.root, y), /^\d{2}$/)) {
          for (const d of await folders(join(this.root, y, m), /^\d{2}$/)) dates.add(y + "/" + m + "/" + d);
        }
      }
      this.initial = false;
    }
    for (const date of dates) {
      const names = await readdir(join(this.root, date), { withFileTypes: true }).catch(() => []);
      for (const entry of names) {
        const name = date + "/" + entry.name;
        if (!entry.isFile() || !rollout.test(name) || this.files.has(name)) continue;
        const info = await lstat(join(this.root, name)).catch(() => null);
        if (info && now - info.mtimeMs < 24 * HOUR) candidates.push({ name, at: info.mtimeMs });
      }
    }
    for (const c of candidates.sort((a, b) => b.at - a.at).slice(0, 40)) this.queued.add(c.name);
    this.unavailable = false;
  }

  private async update(name: string, now: number) {
    const path = join(this.root, name);
    const info = await lstat(path);
    if (!info.isFile() || now - info.mtimeMs > 24 * HOUR) {
      this.files.delete(name);
      return;
    }
    let cursor = this.files.get(name);
    if (!cursor || cursor.inode !== info.ino || cursor.offset > info.size) {
      cursor = { offset: 0, inode: info.ino, partial: Buffer.alloc(0), skip: false };
      this.files.set(name, cursor);
    }
    if (cursor.excluded || info.size === cursor.offset) return;
    const file = await open(path, "r");
    try {
      await read(file, cursor, info.size, this.usage);
      const s = cursor.session;
      if (s && now - s.updated > HOUR && ["done", "stopped"].includes(s.state)) s.state = "idle";
    } finally {
      await file.close();
    }
  }

  async tick(now = Date.now(), force = false) {
    if (this.busy) return;
    this.busy = true;
    try {
      if (force || now >= this.nextScan) {
        try {
          this.listen();
          await this.discover(now);
        } catch {
          this.unavailable = true;
          this.close();
        }
        this.nextScan = now + (this.watcher ? 60_000 : 5000);
      }
      if (force || now >= this.nextCheck) {
        for (const name of this.files.keys()) this.queued.add(name);
        this.nextCheck = now + (this.watcher ? 5000 : 1500);
      }
      const names = [...this.queued];
      this.queued.clear();
      for (const name of names) {
        try {
          await this.update(name, now);
        } catch {
          this.files.delete(name);
        }
      }
      for (const cursor of this.files.values()) {
        const s = cursor.session;
        if (s?.state !== "working") continue;
        const file = await stat(join(this.markers, s.id)).catch(() => undefined);
        if (!file?.isFile() || cursor.marker === file.mtimeMs) continue;
        cursor.marker = file.mtimeMs;
        if (file.mtimeMs >= s.updated) attention(s, file.mtimeMs);
      }
    } finally {
      this.busy = false;
    }
  }
}
