import { expect, it } from "vitest";

import { getWorkspaceConfig } from "../workspace-config";
import { recordsCopyOf, refuseRecordsCopiesHere } from "./held-copies";

it("builds no copy of its own in the workspace's host", () => {
  const { deviceId, rootDir } = getWorkspaceConfig();
  refuseRecordsCopiesHere();

  expect(() => recordsCopyOf({ device: deviceId, rootDir })).toThrow(
    "copies only through the one main started",
  );
});
