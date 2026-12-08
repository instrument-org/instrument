import { describe, expect, it } from "vitest";

import { sendRecordsAndStop } from "./quit-records";

describe("sendRecordsAndStop", () => {
  // The copier is gone once flushed, and what is written after waits for
  // the next launch, so a phone reads the computer as still open.
  it("writes the last whole files before the copier's last send", async () => {
    const said: string[] = [];
    let sending = false;
    await sendRecordsAndStop(
      {
        flushThenStop: async () => {
          sending = true;
          said.push("flush");
          await Promise.resolve();
          sending = false;
        },
      },
      [() => said.push(sending ? "late status" : "status")],
      1000,
    );

    expect(said).toEqual(["status", "flush"]);
  });
});
