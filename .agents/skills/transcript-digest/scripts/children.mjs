// Tasks a chat started, read from the chat's own records, where each is a
// session whose header names the session it was started from, and exported
// with the repo's exporter. The only part of the digest that needs this
// machine's chat folders.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { analyze, parseTranscript } from "./parse.mjs";

const REPO = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../..",
);

/**
 * Every session in the chat's record folder, from the first line of each
 * log: one file per session per device, named `<session>.<device>.jsonl`,
 * whose first line is the session's header (`t: "session"`). A session
 * carried on by another device has a file per device, so the headers are
 * keyed by session id and the first one read wins.
 */
function readSessions(chatDir) {
  const sessions = new Map();
  for (const name of fs.readdirSync(chatDir).toSorted()) {
    if (!name.endsWith(".jsonl") || name.startsWith("marks.")) {
      continue;
    }
    let header;
    try {
      const text = fs.readFileSync(path.join(chatDir, name), "utf8");
      header = JSON.parse(text.slice(0, text.indexOf("\n")));
    } catch {
      continue;
    }
    if (header?.t === "session" && !sessions.has(header.id)) {
      sessions.set(header.id, header);
    }
  }
  return [...sessions.values()];
}

export function loadChildren(root) {
  // `chatDir` in the app's export (`taskDir` in an older one), `source` in
  // script:dump-session-transcript's.
  const chatDir =
    root.p.meta.chatDir ?? root.p.meta.taskDir ?? root.p.meta.source ?? "";
  if (!chatDir || !fs.existsSync(chatDir)) {
    return [{ id: "(the chat's tasks)", missing: chatDir || "no chat folder" }];
  }
  const sessions = readSessions(chatDir);
  if (sessions.length === 0) {
    return [{ id: "(the chat's tasks)", missing: `records in ${chatDir}` }];
  }
  const chatSession =
    root.p.meta.sessionId ?? sessions.find((s) => !s.parent)?.id;
  const tasks = sessions
    .filter((s) => s.parent && s.parent === chatSession)
    .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
  return tasks.map((task) => {
    const id = task.handle ? `${task.handle} ${task.id}` : task.id;
    try {
      const md = exportSession(chatDir, task.id);
      const p = parseTranscript(md);
      return { id, file: md, p, a: analyze(p) };
    } catch (error) {
      return { id, missing: error.message };
    }
  });
}

/**
 * Renders one session of the chat in `chatDir` (its own, when `sessionId` is
 * absent) with script:dump-session-transcript, and returns the file. One
 * cached export per session of a folder, overwritten on each run, so the path
 * the digest prints stays valid for reading the transcript directly. The
 * folder's whole path names it, since every problem report's chat is in a
 * folder called `chat`.
 */
export function exportSession(chatDir, sessionId) {
  const cache = path.join(process.env.TMPDIR ?? "/tmp", "transcript-digest");
  fs.mkdirSync(cache, { recursive: true });
  const folder = path.resolve(chatDir);
  const key = createHash("sha256").update(folder).digest("hex").slice(0, 8);
  const md = path.join(
    cache,
    `${sessionId ?? path.basename(folder)}-${key}.md`,
  );
  try {
    execFileSync(
      "pnpm",
      [
        "--silent",
        "--filter",
        "@instrument-org/workspace",
        "run",
        "script:dump-session-transcript",
        folder,
        ...(sessionId ? ["--session", sessionId] : []),
        "--output",
        md,
      ],
      { cwd: REPO, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
    );
  } catch (error) {
    // The exporter's own message is the last thing it printed.
    const said = String(error.stderr ?? "")
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean)
      .findLast((l) => !l.startsWith("at ") && !l.startsWith("Node.js"));
    throw new Error(said ?? error.message);
  }
  return md;
}
