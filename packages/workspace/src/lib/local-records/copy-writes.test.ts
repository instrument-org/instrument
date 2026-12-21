import { expect, it } from "vitest";

import { tallyWrites } from "./copy-writes";

it("says what heavy writing was of, the most first, and nothing of a little", () => {
  const writes = tallyWrites();
  writes.add({ bytes: 5_000_000, kind: "chat-records", why: "evicted" });
  expect(writes.take()).toBeUndefined();

  writes.add({ bytes: 1_000_000, kind: "chat-state", why: "whole" });
  for (let i = 0; i < 4; i += 1) {
    writes.add({ bytes: 5_000_000, kind: "chat-records", why: "evicted" });
  }
  expect(writes.take()).toMatchInlineSnapshot(
    `"wrote 21.0 MB in 10m: evicted chat-records 4x 20.0 MB, whole chat-state 1x 1.0 MB"`,
  );
});
