import { type AppConnection } from "@instrument-org/workspace/electron";
import { describe, expect, it } from "vitest";

import { statusOf } from "./app-connection";

function connection(patch: Partial<AppConnection>): AppConnection {
  return { status: "connected", updatedAt: 0, ...patch };
}

const RECORDS: [string, AppConnection | undefined][] = [
  ["no record", undefined],
  ["connected on this manifest", connection({ manifestHash: "now" })],
  ["connected on another manifest", connection({ manifestHash: "before" })],
  ["connected with no manifest", connection({})],
  ["declined", connection({ status: "declined" })],
  ["failed", connection({ status: "failed" })],
  ["needs approval", connection({ status: "needs-approval" })],
  ["needs a key", connection({ status: "needs-key" })],
  ["needs a sign-in", connection({ status: "needs-sign-in" })],
];

describe("statusOf", () => {
  it("reads a record against the manifest as it is now", () => {
    expect(
      Object.fromEntries(
        RECORDS.map(([name, record]) => [name, statusOf(record, "now")]),
      ),
    ).toMatchInlineSnapshot(`
      {
        "connected on another manifest": "stale",
        "connected on this manifest": "connected",
        "connected with no manifest": "stale",
        "declined": "declined",
        "failed": "failed",
        "needs a key": "needs-key",
        "needs a sign-in": "needs-sign-in",
        "needs approval": "needs-approval",
        "no record": "untested",
      }
    `);
  });
});
