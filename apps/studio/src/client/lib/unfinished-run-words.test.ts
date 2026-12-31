import { type Schedule } from "@instrument-org/workspace/client";
import { Temporal } from "temporal-polyfill";
import { describe, expect, it } from "vitest";

import { runsOnce, unfinishedRunWords } from "./unfinished-run-words";

// Electron's V8 has Temporal; the Node that runs the tests has none.
if (!("Temporal" in globalThis)) Object.assign(globalThis, { Temporal });

/** An hour of a day in December 2026 on this computer; the 11th is a Friday. */
const at = (day: number, hour: number) =>
  new Date(2026, 11, day, hour).getTime();
const now = at(11, 10);

type Run = Parameters<typeof unfinishedRunWords>[0];

describe("unfinishedRunWords", () => {
  const once = (hour: number, day = 11) => ({
    first: at(day, hour),
    last: at(day, hour),
  });
  const chatgpt = { id: "nora", type: "chatgpt-account" } as const;
  it.each<[string, Run, object]>([
    ["Didn’t run today at 8:00 AM", { ...once(8), reason: "appClosed" }, {}],
    [
      "Didn’t run Tuesday to Thursday",
      { first: at(8, 8), last: at(10, 8), reason: "appClosed" },
      { now: at(12, 10) },
    ],
    [
      "Didn’t run Monday at 9:00 AM. It was only set for that day.",
      { ...once(9, 7), reason: "appClosed" },
      { isOnce: true },
    ],
    [
      "Didn’t run today at 9:00 AM. It was only set for today.",
      { ...once(9), reason: "appClosed" },
      { isOnce: true },
    ],
    [
      "Stopped partway today at 7:00 AM, when Instrument closed",
      { ...once(7), partway: true, reason: "cutOff" },
      {},
    ],
    [
      "Stopped today at 7:00 AM. It ran into a problem.",
      { ...once(7), reason: "failed" },
      {},
    ],
    [
      "Didn’t run Monday at 9:00 AM on Nora’s iMac",
      { ...once(9, 7), reason: "otherComputer" },
      { computer: "Nora’s iMac" },
    ],
    [
      "Didn’t run Monday at 9:00 AM. You’re signed out of ChatGPT.",
      {
        ...once(9, 7),
        provider: chatgpt,
        reason: "refused",
        refusal: "sign-in",
      },
      {},
    ],
    [
      "Didn’t run Monday at 9:00 AM",
      {
        ...once(9, 7),
        provider: chatgpt,
        reason: "refused",
        refusal: "sign-in",
      },
      { isSignedIn: true },
    ],
    [
      "Didn’t run Monday at 9:00 AM. You’re signed out of ChatGPT · sam@finchmail.example",
      {
        ...once(9, 7),
        provider: chatgpt,
        reason: "refused",
        refusal: "sign-in",
      },
      { account: "sam@finchmail.example" },
    ],
    [
      "Didn’t run Monday at 9:00 AM. The API key didn’t work.",
      {
        ...once(9, 7),
        provider: { id: "key", type: "openai" },
        reason: "refused",
        refusal: "sign-in",
      },
      {},
    ],
    [
      "Stopped partway Monday at 9:00 AM. Usage limit reached.",
      { ...once(9, 7), partway: true, reason: "refused", refusal: "usage" },
      {},
    ],
  ])("%s", (words, run, rest) => {
    expect(
      unfinishedRunWords(run, {
        isOnce: false,
        isSignedIn: false,
        now,
        ...rest,
      }),
    ).toBe(words);
  });
});

it.each<[string, Schedule["rule"], boolean]>([
  [
    "a date gone by",
    { start: "2020-01-03T09:00:00", timeZone: "America/New_York" },
    true,
  ],
  [
    "a rule that ended after three",
    {
      recurrenceRules: [{ count: 3, frequency: "daily" }],
      start: "2020-01-03T09:00:00",
      timeZone: "Pacific/Auckland",
    },
    false,
  ],
])("reads whether a schedule runs once: %s", (_, rule, isOnce) => {
  expect(runsOnce(rule)).toBe(isOnce);
});
