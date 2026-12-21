import { noop } from "radashi";
import { vi } from "vitest";

/**
 * Runs `during` with every timer the page sets in the meantime held, then
 * runs the ones not cleared by then, in the order they were set. For a test
 * whose clicks and hovers have to land inside a product's short timer: under
 * load a round trip to the browser can outlast the timer, and held, it
 * cannot. A timer the product should have cleared and did not still runs.
 *
 * Not Vitest's fake timers, which Vitest moves on by the real time each
 * click, hover and `expect.element` poll takes.
 */
export async function holdingTimers(during: () => Promise<void>) {
  const held = new Map<unknown, () => void>();
  const { clearTimeout: clearRealTimeout, setTimeout: setRealTimeout } =
    globalThis;
  const sets = vi.spyOn(globalThis, "setTimeout").mockImplementation((run) => {
    const handle = setRealTimeout(noop);
    held.set(handle, () => {
      run();
    });
    return handle;
  });
  const clears = vi
    .spyOn(globalThis, "clearTimeout")
    .mockImplementation((handle) => {
      held.delete(handle);
      clearRealTimeout(handle);
    });
  try {
    await during();
  } finally {
    sets.mockRestore();
    clears.mockRestore();
  }
  for (const run of held.values()) {
    run();
  }
}
