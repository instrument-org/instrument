import { describe, expect, it } from "vitest";

import { heldBytes, heldReplyServer } from "../test/held-memory";
import { fetchReleasingBodies } from "./held-body";

const BODY_CHARACTERS = 32 * 1024 * 1024;

/** Sends a large body made here and kept nowhere once the request is sent. */
async function sendLargeBody(url: string) {
  return fetchReleasingBodies()(url, {
    // One character of two bytes, so the length sent is counted in bytes.
    body: `é${"a".repeat(BODY_CHARACTERS - 1)}`,
    headers: { "content-type": "application/json" },
    method: "POST",
  });
}

describe("fetchReleasingBodies", () => {
  it("keeps no copy of a sent body while the reply streams", async () => {
    const upstream = await heldReplyServer("data: a\n\n", "data: b\n\n");
    const before = heldBytes();
    const response = await sendLargeBody(upstream.url);
    await upstream.replyStarted;
    const held = heldBytes() - before;
    upstream.finish();
    expect(await response.text()).toBe("data: a\n\ndata: b\n\n");
    upstream.close();

    expect(upstream.received).toEqual({
      bytes: BODY_CHARACTERS + 1,
      contentLength: String(BODY_CHARACTERS + 1),
      sentBytes: BODY_CHARACTERS + 1,
    });
    expect(held).toBeLessThan(BODY_CHARACTERS / 4);
  });
});
