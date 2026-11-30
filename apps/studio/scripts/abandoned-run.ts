// Notices a dev run nobody is driving any more, so the supervisor can stop it:
// one whose agent exited, whose checkout was removed (a finished worktree), or
// that studio-drive has not driven for IDLE_LIMIT_MS.
//
// The owner is the nearest `claude` or `codex` process above the supervisor
// when it starts. A detached boot is reparented only once its launcher exits,
// and studio-drive waits for the app to come up, so the chain is still whole at
// that point. Claude Code's CLAUDE_PID is the fallback when it is not. The
// owner's start time is kept beside its pid, so a later process given the same
// pid does not count as the owner still running. A run with no agent above it
// (a person's terminal, an editor, CI) has no owner and is never stopped for
// that.
//
// Codex Desktop runs commands under an app-server that outlives every chat, so
// a run it booted is stopped by the idle limit instead.
//
// Only the idle limit applies on Windows, which has no `ps` to read owners with.

import { execFileSync } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import path from "node:path";

const POLL_MS = 30_000;

export const IDLE_LIMIT_MS = 3 * 60 * 60 * 1000;

const AGENT_COMMANDS = new Set(["claude", "codex"]);

type ProcessInfo = { command: string; parent: number; started: string };

type ReadProcess = (pid: number) => ProcessInfo | undefined;

type Owner = { pid: number; started: string };

/** `ps` on one process, or undefined when it is gone or cannot be read. */
function readProcess(pid: number): ProcessInfo | undefined {
  if (process.platform === "win32") {
    return;
  }
  let listed: string;
  try {
    listed = execFileSync(
      "ps",
      ["-o", "ppid=", "-o", "lstart=", "-o", "comm=", "-p", String(pid)],
      { encoding: "utf8", env: { ...process.env, LC_ALL: "C" } },
    ).trim();
  } catch {
    // ps exits non-zero when the process is gone.
    return;
  }
  const match = /^(\d+)\s+(\w{3}\s+\w{3}\s+\d+\s+[\d:]+\s+\d{4})\s+(.+)$/.exec(
    listed,
  );
  if (!match) {
    return;
  }
  return {
    command: match[3] ?? "",
    parent: Number(match[1]),
    started: match[2] ?? "",
  };
}

function isAgent(info: ProcessInfo) {
  return AGENT_COMMANDS.has(path.basename(info.command));
}

/**
 * The agent process that started `pid`: the nearest `claude` or `codex`
 * above it, else the process CLAUDE_PID names when that is still a Claude.
 */
export function findOwner(
  pid: number,
  claudePid: string | undefined,
  read: ReadProcess = readProcess,
): Owner | undefined {
  let current = read(pid)?.parent;
  // Bounded, so a parent table read mid-change cannot walk in a circle.
  for (let depth = 0; current && current > 1 && depth < 64; depth++) {
    const info = read(current);
    if (!info) {
      break;
    }
    if (isAgent(info)) {
      return { pid: current, started: info.started };
    }
    current = info.parent;
  }
  const fallback = Number(claudePid);
  if (Number.isInteger(fallback) && fallback > 1) {
    const info = read(fallback);
    if (info && isAgent(info)) {
      return { pid: fallback, started: info.started };
    }
  }
  return;
}

/** Why the run should stop, or undefined while someone may still be using it. */
export function whyAbandoned(state: {
  checkoutExists: boolean;
  lastDrivenMs: number | undefined;
  nowMs: number;
  owner: Owner | undefined;
  ownerNow: ProcessInfo | undefined;
}) {
  if (!state.checkoutExists) {
    return "its checkout was removed";
  }
  if (
    state.owner &&
    (!state.ownerNow || state.ownerNow.started !== state.owner.started)
  ) {
    return `the agent that started it (pid ${state.owner.pid}) exited`;
  }
  if (
    state.lastDrivenMs !== undefined &&
    state.nowMs - state.lastDrivenMs > IDLE_LIMIT_MS
  ) {
    return "studio-drive has not driven it for 3 hours";
  }
  return;
}

/**
 * Calls `onAbandoned` once, with the reason, when the run should stop. The
 * idle limit reads the modified time of studio-drive's record for the
 * instance, which every command touches; a run started without studio-drive
 * has none and is never idle.
 */
export function watchForAbandonment(onAbandoned: (reason: string) => void) {
  const owner = findOwner(process.pid, process.env.CLAUDE_PID);
  const checkout = path.resolve(import.meta.dirname, "../package.json");
  const record = process.env.STUDIO_DRIVE_SESSION_FILE;
  const timer = setInterval(() => {
    let lastDrivenMs: number | undefined;
    try {
      lastDrivenMs = record ? statSync(record).mtimeMs : undefined;
    } catch {
      // No record, nothing to measure idleness by.
    }
    const reason = whyAbandoned({
      checkoutExists: existsSync(checkout),
      lastDrivenMs,
      nowMs: Date.now(),
      owner,
      ownerNow: owner && readProcess(owner.pid),
    });
    if (reason) {
      clearInterval(timer);
      onAbandoned(reason);
    }
  }, POLL_MS);
  timer.unref();
  return owner;
}
