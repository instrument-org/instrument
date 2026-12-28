import { expect, it } from "vitest";

import { tallyWrites } from "./tally-writes";

it("says what heavy writing was of, the most first, and nothing of a little", () => {
  const writes = tallyWrites();
  writes.add("evicted chat-records", 5_000_000);
  expect(writes.take()).toBeUndefined();

  writes.add("whole chat-state", 1_000_000);
  for (let i = 0; i < 4; i += 1) {
    writes.add("evicted chat-records", 5_000_000);
  }
  expect(writes.take()).toMatchInlineSnapshot(
    `"wrote 21.0 MB in 10m: evicted chat-records 4x 20.0 MB, whole chat-state 1x 1.0 MB"`,
  );
});
