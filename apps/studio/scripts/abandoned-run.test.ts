import { describe, expect, it } from "vitest";

import { findOwner, IDLE_LIMIT_MS, whyAbandoned } from "./abandoned-run.ts";

const STARTED = "Mon Nov 30 10:00:00 2026";

/** A process table: pid to [parent, command]. */
function table(rows: Record<number, [number, string]>) {
  return (pid: number) => {
    const row = rows[pid];
    return row && { command: row[1], parent: row[0], started: STARTED };
  };
}

describe("findOwner", () => {
  it.each<{
    claudePid?: string;
    name: string;
    owner: number | undefined;
    rows: Record<number, [number, string]>;
  }>([
    {
      name: "nearest claude above",
      rows: {
        10: [9, "node"],
        9: [8, "bash"],
        8: [7, "claude"],
        7: [1, "fish"],
      },
      owner: 8,
    },
    {
      name: "codex by full path",
      rows: { 10: [9, "node"], 9: [5, "/Users/x/.codex/bin/codex"] },
      owner: 9,
    },
    {
      name: "none above a person's terminal",
      rows: { 10: [9, "node"], 9: [8, "fish"], 8: [1, "Terminal"] },
      owner: undefined,
    },
    {
      name: "reparented, with CLAUDE_PID",
      rows: { 10: [1, "node"], 42: [7, "claude"] },
      claudePid: "42",
      owner: 42,
    },
    {
      name: "reparented, with CLAUDE_PID reused by something else",
      rows: { 10: [1, "node"], 42: [7, "zsh"] },
      claudePid: "42",
      owner: undefined,
    },
    {
      name: "a parent loop",
      rows: { 10: [9, "node"], 9: [10, "node"] },
      owner: undefined,
    },
  ])("$name", ({ rows, claudePid, owner }) => {
    expect(findOwner(10, claudePid, table(rows))?.pid).toBe(owner);
  });
});

describe("whyAbandoned", () => {
  const owner = { pid: 8, started: STARTED };
  const alive = { command: "claude", parent: 1, started: STARTED };
  const now = 10 * IDLE_LIMIT_MS;
  const base = {
    checkoutExists: true,
    lastDrivenMs: now - 1000,
    nowMs: now,
    owner,
    ownerNow: alive,
  };

  it.each([
    { name: "in use", state: base, reason: undefined },
    {
      name: "no owner, never driven",
      state: {
        ...base,
        owner: undefined,
        ownerNow: undefined,
        lastDrivenMs: undefined,
      },
      reason: undefined,
    },
    {
      name: "owner exited",
      state: { ...base, ownerNow: undefined },
      reason: "the agent that started it (pid 8) exited",
    },
    {
      name: "owner pid reused",
      state: {
        ...base,
        ownerNow: { ...alive, started: "Tue Dec  1 09:00:00 2026" },
      },
      reason: "the agent that started it (pid 8) exited",
    },
    {
      name: "checkout removed",
      state: { ...base, checkoutExists: false },
      reason: "its checkout was removed",
    },
    {
      name: "idle",
      state: { ...base, lastDrivenMs: now - IDLE_LIMIT_MS - 1 },
      reason: "studio-drive has not driven it for 3 hours",
    },
  ])("$name", ({ state, reason }) => {
    expect(whyAbandoned(state)).toBe(reason);
  });
});
