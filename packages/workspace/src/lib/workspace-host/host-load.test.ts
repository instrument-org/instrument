import { describe, expect, it } from "vitest";

import { measureHostLoad } from "./host-load";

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
    await new Promise((resolve) => setTimeout(resolve, 30));
    holdFor(150);
    // The loop's next turn is when the hold is measured.
    await new Promise((resolve) => setTimeout(resolve, 30));
    const held = read();
    expect(held.eventLoopDelayMaxMs).toBeGreaterThanOrEqual(100);
    expect(held.heapUsedBytes).toBeGreaterThan(0);
    expect(held.inspecting).toBe(false);
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(read().eventLoopDelayMaxMs).toBeLessThan(100);
  });
});
