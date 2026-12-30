import { expect, it, vi } from "vitest";

import { workspacePlaces } from "../workspace-places";
import { recordsCopyOf, refuseRecordsCopiesHere } from "./held-copies";

it("builds no copy of its own in the workspace's host", () => {
  const { deviceId, rootDir } = workspacePlaces();
  refuseRecordsCopiesHere();

  expect(() => recordsCopyOf({ device: deviceId, rootDir })).toThrow(
    "copies only through the one main started",
  );
});

it("reads no workspace where it is in the host before its start installs the copier", async () => {
  const { deviceId, rootDir } = workspacePlaces();
  // The host as it is between its link and its start: no places installed yet.
  vi.resetModules();
  const host = await import("./held-copies");
  host.refuseRecordsCopiesHere();

  expect(() => host.recordsCopyOf({ device: deviceId, rootDir })).toThrow(
    "copies only through the one main started",
  );
});
