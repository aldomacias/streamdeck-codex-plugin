import { copyFile, lstat, readFile, writeFile, rename, unlink } from "node:fs/promises";
import { constants } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";
import { randomUUID } from "node:crypto";
import { object, type Fields } from "./usage.js";

export const markerDir = join(homedir(), "Library/Caches/com.aldomacias.codex-deck");
const command = [
  "umask 077",
  'dir="$HOME/Library/Caches/com.aldomacias.codex-deck"',
  "id=$(/usr/bin/plutil -extract session_id raw -o - - 2>/dev/null) || exit 0",
  'case "$id" in ""|*[!a-zA-Z0-9_-]*) exit 0;; esac',
  '/bin/mkdir -p "$dir" && /usr/bin/touch "$dir/$id"',
  "exit 0",
].join("; ");
const group = { hooks: [{ type: "command", async: true, timeout: 2, command }] };
const isOurs = (entry: unknown) => {
  const handlers = object(entry).hooks;
  return Array.isArray(handlers) && handlers.length === 1 && object(handlers[0]).command === command;
};

export async function configure(base: string, mode: "status" | "install" | "remove") {
  const path = join(base, "hooks.json");
  let original: string | undefined;
  try {
    if (!(await lstat(path)).isFile()) throw new Error("Unsupported file");
    original = await readFile(path, "utf8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
  }
  const doc: Fields = original === undefined ? {} : JSON.parse(original);
  if (object(doc) !== doc || (doc.hooks !== undefined && object(doc.hooks) !== doc.hooks))
    throw new Error("Invalid hooks");
  const hooks = object(doc.hooks);
  const entries = hooks.PermissionRequest === undefined ? [] : hooks.PermissionRequest;
  if (!Array.isArray(entries)) throw new Error("Invalid permissions");
  const enabled = entries.some(isOurs);
  if (mode === "status" || enabled === (mode === "install")) return enabled;
  const next = mode === "install" ? [...entries, group] : entries.filter((e) => !isOurs(e));
  if (next.length) hooks.PermissionRequest = next;
  else delete hooks.PermissionRequest;
  doc.hooks = hooks;
  const data = JSON.stringify(doc, null, 2) + "\n";
  if (original === undefined) {
    await writeFile(path, data, { flag: "wx", mode: 0o600 });
  } else {
    const tmp = path + "." + randomUUID();
    try {
      await writeFile(tmp, data, { flag: "wx", mode: 0o600 });
      if ((await readFile(path, "utf8")) !== original) throw new Error("Concurrent edit");
      await copyFile(path, path + ".bak-deck-" + Date.now(), constants.COPYFILE_EXCL);
      await rename(tmp, path);
    } finally {
      await unlink(tmp).catch(() => {});
    }
  }
  return mode === "install";
}
