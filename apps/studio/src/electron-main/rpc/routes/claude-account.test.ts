import { call, os } from "@orpc/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { type InitialRPCContext } from "../context";
import { publisher } from "../publisher";
import { claudeAccount } from "./claude-account";

const claudeCode = vi.hoisted(() => ({
  forgetTurnedOff: vi.fn(),
  signedIn: undefined as unknown,
  /** Settles as the launch's first read of Claude Code does. */
  firstRead: Promise.resolve(),
  status: "",
}));

vi.mock("@/electron-main/rpc/base", () => ({ base: os }));
vi.mock("@/electron-main/lib/turned-off-connections", () => ({
  forgetTurnedOff: claudeCode.forgetTurnedOff,
}));
vi.mock("@/electron-main/lib/claude-account", () => ({
  signInToClaude: () => Promise.resolve(claudeCode.signedIn),
  claudeAccountStatus: () => claudeCode.status,
  claudeAccountStatusKnown: () => claudeCode.firstRead,
  refreshClaudeAccountStatus: vi.fn(),
}));

// The route reads nothing of the context; the type asks for one.
const context = {} as InitialRPCContext;
let controller: AbortController;

/** The first status a window is told, once it is. */
async function follow() {
  const live = await call(claudeAccount.live.status, undefined, {
    context,
    signal: controller.signal,
  });
  const told: unknown[] = [];
  void (async () => {
    for await (const status of live) {
      told.push(status);
    }
  })().catch(() => undefined);
  await vi.advanceTimersByTimeAsync(0);
  return told;
}

beforeEach(() => {
  vi.useFakeTimers();
  controller = new AbortController();
  claudeCode.status = "not read";
});
afterEach(() => {
  controller.abort();
  vi.useRealTimers();
});

it("tells a window nothing of Claude Code before the launch's first read of it", async () => {
  let isRead = () => {};
  claudeCode.firstRead = new Promise((resolve) => {
    isRead = resolve;
  });
  const told = await follow();
  expect(told).toEqual([]);

  claudeCode.status = "signed in";
  isRead();
  await vi.advanceTimersByTimeAsync(0);
  expect(told).toEqual(["signed in"]);
});

it("turns an account signed in to on again, and no other", async () => {
  for (const account of [
    undefined,
    { id: "one", kind: "signed-out" },
    { id: "two", kind: "signed-in" },
  ]) {
    claudeCode.signedIn = { account };
    await call(claudeAccount.signIn, { opensIn: "app" }, { context });
  }
  expect(claudeCode.forgetTurnedOff.mock.calls).toEqual([["two"]]);
});

it("answers after three seconds of a first read that hangs, and again once it is in", async () => {
  claudeCode.firstRead = new Promise(() => {});
  const told = await follow();
  await vi.advanceTimersByTimeAsync(3000);
  expect(told).toEqual(["not read"]);

  claudeCode.status = "signed in";
  publisher.publish("claude-account.updated", null);
  await vi.advanceTimersByTimeAsync(0);
  expect(told).toEqual(["not read", "signed in"]);
});
