import { describe, expect, it } from "vitest";

import { measureHostLoad } from "./host-load";

/**
 * Lets the event loop's delay be sampled: Node's measure samples on a
 * timer of its own, which records a hold only from its second tick after
 * it starts or is reset, so these are real waits a little past its 20 ms.
 */
async function letItSample() {
  // oxlint-disable-next-line studio/no-real-wait -- the measure runs on its own real timer, with nothing to wait on instead
  await new Promise((resolve) => setTimeout(resolve, 30));
}

/** Keeps this thread from its event loop for `heldMs`. */
function holdFor(heldMs: number) {
  const until = performance.now() + heldMs;
  while (performance.now() < until) {
    // Spin without yielding, as a held host would.
  }
}

describe("the host's load, as ping answers it", () => {
  it("says the longest the event loop was held since the last read, then starts over", async () => {
    const read = measureHostLoad();
    await letItSample();
    holdFor(150);
    // The hold is measured on the loop's next turn after it.
    await letItSample();
    const held = read();
    expect(held.eventLoopDelayMaxMs).toBeGreaterThanOrEqual(100);
    expect(held.heapUsedBytes).toBeGreaterThan(0);
    expect(held.inspecting).toBe(false);
    expect(read().eventLoopDelayMaxMs).toBeLessThan(100);
  });
});
