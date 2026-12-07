import path from "node:path";

import { expect, it } from "vitest";

import { appProgramPath } from "./app-program";

const LISTED = {
  args: [],
  bundleId: "com.example.calendar",
  program: "Contents/Helpers/calendar-mcp",
  teamId: "ABCDE12345",
};

type Here = NonNullable<Parameters<typeof appProgramPath>[2]>;

const here = (over: Partial<Here> = {}): Here => ({
  appPathOf: () => Promise.resolve("/Applications/Calendar Pro.app"),
  isFile: () => Promise.resolve(true),
  isSignedBy: (_program, teamId) => Promise.resolve(teamId === LISTED.teamId),
  platform: "darwin",
  ...over,
});

it("gives the path of a listed program in an installed app its developer signed", async () => {
  expect(await appProgramPath(LISTED, "Calendar Pro", here())).toEqual({
    path: path.join(
      "/Applications/Calendar Pro.app",
      "Contents/Helpers/calendar-mcp",
    ),
  });
});

it.each([
  ["on another system", { platform: "linux" as const }],
  [
    "of an app that is not installed",
    { appPathOf: () => Promise.resolve(undefined) },
  ],
  [
    "of an app in a folder a chat's commands can write to",
    {
      appPathOf: () =>
        Promise.resolve("/Users/mac-user/Downloads/Calendar Pro.app"),
    },
  ],
  [
    "this version of the app does not have",
    { isFile: () => Promise.resolve(false) },
  ],
  ["someone else signed", { isSignedBy: () => Promise.resolve(false) }],
])("refuses a program %s", async (_case, over) => {
  expect(await appProgramPath(LISTED, "Calendar Pro", here(over))).toEqual({
    error: expect.any(String),
  });
});
