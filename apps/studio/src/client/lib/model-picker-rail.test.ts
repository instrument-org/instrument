import { AIProviderConfigIdSchema } from "@instrument-org/shared";
import { describe, expect, it } from "vitest";

import { type ListFailure } from "./list-failure-words";
import { accountLine, railEntries } from "./model-picker-rail";
import { signedOutNotice } from "./model-status";

const id = AIProviderConfigIdSchema.parse;
const failure: ListFailure = {
  config: { id: id("key"), type: "anthropic" },
  message: "no",
  reason: "refused",
};
const chatgpt = { at: 0, id: "me", label: "me@example.com" };

it("lists every connection, Instrument first, whether or not it lists models", () => {
  const rail = railEntries({
    connections: [
      { id: id("key"), name: "Anthropic", type: "anthropic" },
      { id: id("new"), isLoading: true, name: "OpenAI", type: "openai" },
      { id: "instrument", name: "Instrument", type: "instrument" },
    ],
    errors: [failure],
  });
  expect(
    rail.map(({ failed, isLoading, name }) => ({
      failed: failed?.reason,
      isLoading,
      name,
    })),
  ).toEqual([
    { name: "Instrument" },
    { failed: "refused", name: "Anthropic" },
    { isLoading: true, name: "OpenAI" },
  ]);
});

it("keeps an account signed out by itself, under its own name when the chosen model is on it", () => {
  const account = { ...chatgpt, type: "chatgpt-account" } as const;
  const said = {
    ...signedOutNotice(account),
    connection: {
      id: "me",
      name: "ChatGPT",
      provider: "chatgpt-account" as const,
    },
    text: "the composer’s own words",
  };
  expect(railEntries({ signedOut: [account] })).toMatchObject([
    { id: "me", missing: { text: "You’re signed out of ChatGPT" } },
  ]);
  expect(railEntries({ notice: said, signedOut: [account] })).toMatchObject([
    { id: "me", missing: { text: said.text }, name: "me@example.com" },
  ]);
});

describe("accountLine", () => {
  const now = new Date(2026, 11, 31, 8, 0);
  const at = (day: number, hour: number) =>
    new Date(2026, 11, day, hour, 10).toISOString();
  const session = (used: number, resetsAt = at(31, 10)) => ({
    label: "5-hour",
    resetsAt,
    used,
  });
  const week = (used: number) => ({
    label: "Weekly",
    resetsAt: new Date(2027, 0, 3, 11, 0).toISOString(),
    used,
  });
  const line = (...windows: ReturnType<typeof session>[]) =>
    accountLine({ now, plan: "Max", usage: { windows } });

  it.each([
    [
      "the session's use",
      [session(17.6), week(31)],
      "Max · 18% used this session",
    ],
    [
      "the week's where there is no session limit",
      [week(31)],
      "Max · 31% used this week",
    ],
    [
      "when a spent session starts over",
      [session(100), week(62)],
      "Max · Limit reached, resets at 10:10 AM",
    ],
    [
      "when the later of two spent limits starts over",
      [session(100), week(100)],
      "Max · Limit reached, resets Sunday at 11:00 AM",
    ],
    [
      "nothing of a session that has started over",
      [session(100, at(31, 7))],
      "Max",
    ],
  ])("says %s", (_name, windows, words) => {
    expect(line(...windows)).toBe(words);
  });

  it("is the plan alone until usage is read, and empty with neither", () => {
    expect(accountLine({ now, plan: "Max" })).toBe("Max");
    expect(accountLine({ now })).toBe("");
  });
});
