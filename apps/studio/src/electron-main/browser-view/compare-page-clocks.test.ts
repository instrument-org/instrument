import { type PageReading } from "@instrument-org/workspace/browser";
import { browserTargetOf, StoreId } from "@instrument-org/workspace/schemas";
import { type BrowserService } from "@instrument-org/workspace/workspace-host-protocol";
import { expect, it, vi } from "vitest";

const page = browserTargetOf(StoreId.newTabId());
const reading = vi.fn<() => PageReading>();
vi.mock("./page-clocks", () => ({
  startPageClocks: () => ({ reading }),
}));
const captured = vi.hoisted(() => vi.fn());
vi.mock("../lib/capture-server-exception", () => ({
  captureServerException: captured,
}));

const { emitHostStarted } = await import("../lib/workspace-host-runs");
const { comparePageClocks, withHostClocksCompared } =
  await import("./compare-page-clocks");

it("carries out each act of the host's, whatever comparing it does", async () => {
  const acts = {
    discardTarget: vi.fn(() => Promise.resolve()),
    memoryLevel: () => Promise.resolve("low" as const),
    sleepGuest: vi.fn(),
  };
  const browser = withHostClocksCompared(acts as unknown as BrowserService);
  comparePageClocks({ ask: () => Promise.reject(new Error("No run")) });
  emitHostStarted(1);
  reading.mockImplementation(() => {
    throw new Error("No reading");
  });

  browser.sleepGuest(page);
  await browser.discardTarget(page);

  expect(acts.sleepGuest).toHaveBeenCalledWith(page);
  expect(acts.discardTarget).toHaveBeenCalledWith(page);
  expect(await browser.memoryLevel?.()).toBe("low");
  // The acts were told: the comparison tried to read the page for them.
  expect(reading).toHaveBeenCalled();
  expect(captured).toHaveBeenCalledOnce();
});
