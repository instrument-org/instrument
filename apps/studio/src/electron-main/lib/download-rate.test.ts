import { describe, expect, it } from "vitest";

import {
  createDownloadRate,
  RATE_WINDOW_MS,
  WAIT_AFTER_MS,
} from "./download-rate";

describe("createDownloadRate", () => {
  it("averages over the window, dropping reports older than it", () => {
    const rate = createDownloadRate();
    rate.add(0, 0);
    // A burst long before, then a steady 100 KB a second.
    rate.add(1000, 10e6);
    for (let at = 2000; at <= 1000 + RATE_WINDOW_MS * 2; at += 1000) {
      rate.add(at, 10e6 + ((at - 1000) / 1000) * 100e3);
    }
    expect(rate.bytesPerSecond()).toBe(100e3);
  });

  it("gives a speed from reports further apart than the window", () => {
    const rate = createDownloadRate();
    rate.add(0, 0);
    rate.add(RATE_WINDOW_MS * 2, 4e6);
    expect(rate.bytesPerSecond()).toBe(4e6 / ((RATE_WINDOW_MS * 2) / 1000));
  });

  it("starts over when the download starts again", () => {
    const rate = createDownloadRate();
    rate.add(0, 0);
    rate.add(5000, 50e6);
    rate.add(6000, 0);
    expect(rate.bytesPerSecond()).toBeUndefined();
  });

  it("waits longer before calling a pause when reports come far apart", () => {
    const rate = createDownloadRate();
    rate.add(0, 0);
    rate.add(30_000, 1e6);
    rate.add(60_000, 2e6);
    expect(rate.waitAfterMs()).toBe(90_000);
    expect(createDownloadRate().waitAfterMs()).toBe(WAIT_AFTER_MS);
  });
});
