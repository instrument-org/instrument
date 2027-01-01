import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { NO_MODELS } from "../../test/helpers/no-models";
import { usePlaces } from "../../test/helpers/use-places";
import { AbsolutePathSchema } from "../../schemas/paths";
import {
  claudeUsageReading,
  claudeUsageStands,
  forgetSignedOutUsage,
  loadClaudeUsage,
  noteClaudeReply,
  readClaudeUsage,
  startClaudeUsageReads,
} from "./claude-usage";
import { type ModelAccess } from "./model-access";

const NOW = new Date("2026-12-17T12:00:00.000Z");
const minutes = (count: number) => count * 60_000;

let machineDir: string;
let signedIn: string[];
const usage = vi.fn<NonNullable<ModelAccess["claudeAccount"]>["usage"]>();

const access: ModelAccess = {
  ...NO_MODELS,
  claudeAccount: {
    isRead: () => true,
    status: () => Promise.resolve({ accounts: [], kind: "signed-in" }),
    statusKnown: () => Promise.resolve(),
    usage,
  },
  getAIProviderConfigs: () =>
    signedIn.map((id) => ({ id, type: "claude-account" })) as never,
};

const windows = (used: number) => [
  { label: "5-hour", resetsAt: "2026-12-17T15:00:00.000Z", used },
  { label: "Weekly", resetsAt: "2026-12-20T15:00:00.000Z", used: 40 },
];

beforeEach(async () => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  machineDir = fs.mkdtempSync(path.join(os.tmpdir(), "claude-usage-"));
  signedIn = ["home", "work"];
  usage.mockReset();
  usage.mockImplementation(() => Promise.resolve({ windows: windows(50) }));
  usePlaces({
    workspaceMachineDir: AbsolutePathSchema.parse(machineDir),
  });
  await loadClaudeUsage();
});

afterEach(() => {
  vi.useRealTimers();
  fs.rmSync(machineDir, { force: true, recursive: true });
});

/** The accounts read since the last ask, once their reads are kept. */
async function accountsRead() {
  await vi.waitFor(() => {
    for (const { value } of usage.mock.settledResults) {
      expect(value).toBeDefined();
    }
  });
  const read = usage.mock.calls.map(([id]) => id).toSorted();
  usage.mockClear();
  return read;
}

it("shares one read between everything that asks at once, and keeps it for the next launch", async () => {
  const [first, second] = await Promise.all([
    readClaudeUsage(access, "home"),
    readClaudeUsage(access, "home"),
  ]);
  expect(usage).toHaveBeenCalledTimes(1);
  expect(first).toEqual({ readAt: NOW.toISOString(), windows: windows(50) });
  expect(second).toBe(first);

  await vi.waitFor(() => {
    expect(fs.existsSync(path.join(machineDir, "claude-usage.json"))).toBe(
      true,
    );
  });
  await loadClaudeUsage();
  expect(claudeUsageReading("home")).toEqual(first);
});

it("keeps the last reading when a read fails", async () => {
  const kept = await readClaudeUsage(access, "home");
  usage.mockRejectedValue(new Error("no usage"));
  await expect(readClaudeUsage(access, "home")).rejects.toThrow("no usage");
  expect(claudeUsageReading("home")).toEqual(kept);
});

it.each([
  ["just read", 0, true],
  ["five minutes on", minutes(5), false],
])("stands while it is %s", (_when, later, stands) => {
  const reading = { readAt: NOW.toISOString(), windows: windows(50) };
  expect(claudeUsageStands(reading, { now: NOW.getTime() + later })).toBe(
    stands,
  );
});

it("stands no more once one of its windows has started over", () => {
  const reading = { readAt: NOW.toISOString(), windows: windows(50) };
  expect(
    claudeUsageStands(reading, {
      forMs: Infinity,
      now: Date.parse("2026-12-17T15:00:00.000Z"),
    }),
  ).toBe(false);
});

it("takes in the limit a reply reports, leaving the others", async () => {
  await readClaudeUsage(access, "home");
  noteClaudeReply(access, "home", {
    limit: "five_hour",
    percentUsed: 91.5,
    resetsAt: Date.parse("2026-12-17T15:00:00.000Z") / 1000,
  });
  expect(claudeUsageReading("home")?.windows).toEqual(windows(91.5));
});

it("reads nothing after a reply while no other device shows it", async () => {
  noteClaudeReply(access, "home", undefined);
  expect(await accountsRead()).toEqual([]);
});

it("reads every account once another device shows them, then after replies: the one replying after five minutes, the others after an hour", async () => {
  startClaudeUsageReads(access);
  expect(await accountsRead()).toEqual(["home", "work"]);

  noteClaudeReply(access, "home", undefined);
  expect(await accountsRead()).toEqual([]);

  vi.setSystemTime(NOW.getTime() + minutes(6));
  noteClaudeReply(access, "home", undefined);
  expect(await accountsRead()).toEqual(["home"]);

  vi.setSystemTime(NOW.getTime() + minutes(61));
  noteClaudeReply(access, "home", undefined);
  expect(await accountsRead()).toEqual(["home", "work"]);
});

it("waits five minutes after a read that failed", async () => {
  usage.mockRejectedValue(new Error("no usage"));
  const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  startClaudeUsageReads(access);
  await vi.waitFor(() => {
    expect(warn).toHaveBeenCalledTimes(2);
  });
  usage.mockClear();
  noteClaudeReply(access, "home", undefined);
  expect(usage).not.toHaveBeenCalled();
  vi.setSystemTime(NOW.getTime() + minutes(6));
  noteClaudeReply(access, "home", undefined);
  expect(usage).toHaveBeenCalled();
  warn.mockRestore();
});

it("forgets the usage of an account signed out, whose id the next sign-in takes", async () => {
  await Promise.all([
    readClaudeUsage(access, "home"),
    readClaudeUsage(access, "work"),
  ]);
  signedIn = ["work"];
  forgetSignedOutUsage(access);
  expect(claudeUsageReading("home")).toBeUndefined();
  expect(claudeUsageReading("work")).toBeDefined();
});
