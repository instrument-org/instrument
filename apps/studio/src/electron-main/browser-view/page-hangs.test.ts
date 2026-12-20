import type { BrowserTargetId } from "@instrument-org/workspace/electron";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/electron-main/rpc/publisher", () => ({
  publisher: { publish: vi.fn() },
}));

const { createPageHangs, PAGE_HANG_MS } = await import("./page-hangs");

const TAB = "tab-1" as BrowserTargetId;

/**
 * A guest whose first `quickAnswers` pings answer at once and whose later
 * ones settle only when the test says.
 */
function guest({ counts = (): boolean => true, quickAnswers = 0 } = {}) {
  let settle = { answer: (_value: unknown) => {}, fail: () => {} };
  const ping = vi.fn(() => {
    if (ping.mock.calls.length <= quickAnswers) {
      return Promise.resolve(0);
    }
    return new Promise((resolve, reject) => {
      settle = { answer: resolve, fail: reject };
    });
  });
  return {
    answer: (value: unknown) => {
      settle.answer(value);
    },
    counts,
    fail: () => {
      settle.fail();
    },
    ping,
    readStack: vi.fn(() => Promise.resolve()),
    reload: vi.fn(),
  };
}

describe("page hangs", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("waits Chromium's hang delay and ping timeout before a page counts", async () => {
    const hangs = createPageHangs(vi.fn());
    hangs.pressed(1, TAB, guest());
    await vi.advanceTimersByTimeAsync(PAGE_HANG_MS - 1);
    expect(hangs.list()).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(hangs.list()).toEqual([TAB]);
  });

  it.each([
    ["answers", (page: ReturnType<typeof guest>) => page.answer(0)],
    ["fails to evaluate", (page: ReturnType<typeof guest>) => page.fail()],
  ])("lets a page that %s in time go", async (_name, settle) => {
    const hangs = createPageHangs(vi.fn());
    const page = guest();
    hangs.pressed(1, TAB, page);
    await vi.advanceTimersByTimeAsync(PAGE_HANG_MS - 1);
    settle(page);
    await vi.advanceTimersByTimeAsync(PAGE_HANG_MS);
    expect(hangs.list()).toEqual([]);
  });

  it("keeps the first press's clock while its ping is out", async () => {
    const hangs = createPageHangs(vi.fn());
    const first = guest();
    hangs.pressed(1, TAB, first);
    await vi.advanceTimersByTimeAsync(PAGE_HANG_MS - 1000);
    hangs.pressed(1, TAB, guest());
    await vi.advanceTimersByTimeAsync(1000);
    expect(hangs.list()).toEqual([TAB]);
  });

  it("pings again after an answer that came before the page locked up", async () => {
    const hangs = createPageHangs(vi.fn());
    const page = guest({ quickAnswers: 1 });
    hangs.pressed(1, TAB, page);
    await vi.advanceTimersByTimeAsync(250);
    expect(page.ping).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(PAGE_HANG_MS - 1);
    expect(hangs.list()).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(hangs.list()).toEqual([TAB]);
  });

  it("stops pinging a second after the person's last press", async () => {
    const hangs = createPageHangs(vi.fn());
    const page = guest({ quickAnswers: Infinity });
    hangs.pressed(1, TAB, page);
    await vi.advanceTimersByTimeAsync(500);
    hangs.pressed(1, TAB, page);
    await vi.advanceTimersByTimeAsync(PAGE_HANG_MS * 2);
    expect(page.ping).toHaveBeenCalledTimes(7);
    expect(hangs.list()).toEqual([]);
  });

  it("clears once the page answers, and says so", async () => {
    const onChange = vi.fn();
    const hangs = createPageHangs(onChange);
    const page = guest();
    hangs.pressed(1, TAB, page);
    await vi.advanceTimersByTimeAsync(PAGE_HANG_MS);
    expect(onChange).toHaveBeenCalledTimes(1);
    page.answer(0);
    await vi.advanceTimersByTimeAsync(0);
    expect(hangs.list()).toEqual([]);
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  it("does not count a missed answer while the page is off screen or held, and counts it a full delay after", async () => {
    let counts = false;
    const hangs = createPageHangs(vi.fn());
    hangs.pressed(1, TAB, guest({ counts: () => counts }));
    await vi.advanceTimersByTimeAsync(PAGE_HANG_MS * 3);
    expect(hangs.list()).toEqual([]);
    counts = true;
    await vi.advanceTimersByTimeAsync(PAGE_HANG_MS);
    expect(hangs.list()).toEqual([TAB]);
  });

  it("puts the card away on Wait and brings it back if the page still does not answer", async () => {
    const hangs = createPageHangs(vi.fn());
    hangs.pressed(1, TAB, guest());
    await vi.advanceTimersByTimeAsync(PAGE_HANG_MS);
    hangs.wait(TAB);
    expect(hangs.list()).toEqual([]);
    await vi.advanceTimersByTimeAsync(PAGE_HANG_MS - 1);
    expect(hangs.list()).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(hangs.list()).toEqual([TAB]);
  });

  it("reads the stack once when the page first stops responding, not again after Wait", async () => {
    const hangs = createPageHangs(vi.fn());
    const page = guest();
    hangs.pressed(1, TAB, page);
    await vi.advanceTimersByTimeAsync(PAGE_HANG_MS - 1);
    expect(page.readStack).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(page.readStack).toHaveBeenCalledTimes(1);
    hangs.wait(TAB);
    await vi.advanceTimersByTimeAsync(PAGE_HANG_MS);
    expect(hangs.list()).toEqual([TAB]);
    expect(page.readStack).toHaveBeenCalledTimes(1);
  });

  it("forgets a guest that goes or moves to another page", async () => {
    const onChange = vi.fn();
    const hangs = createPageHangs(onChange);
    hangs.pressed(1, TAB, guest());
    await vi.advanceTimersByTimeAsync(PAGE_HANG_MS);
    hangs.forget(1);
    expect(hangs.list()).toEqual([]);
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  it("reloads only a page that is not responding", async () => {
    const hangs = createPageHangs(vi.fn());
    const page = guest();
    hangs.pressed(1, TAB, page);
    hangs.reload(TAB);
    expect(page.reload).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(PAGE_HANG_MS);
    hangs.reload(TAB);
    expect(page.reload).toHaveBeenCalledTimes(1);
  });
});
