import { expect, it } from "vitest";

import { trayGuidOf } from "./tray-guid";

it("gives the installed app on Windows one tray GUID, and nothing else any", () => {
  expect(trayGuidOf("win32", { kind: "release" })).toMatch(
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
  );
  expect(trayGuidOf("darwin", { kind: "release" })).toBeUndefined();
  expect(
    trayGuidOf("win32", { kind: "preview", name: "tray" }),
  ).toBeUndefined();
  expect(trayGuidOf("win32", { kind: "development" })).toBeUndefined();
});
