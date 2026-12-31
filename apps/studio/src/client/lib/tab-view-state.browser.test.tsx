import { afterEach, describe, expect, it, vi } from "vitest";

import { restoreTabScrolls } from "./tab-view-state";

const scroller = (root: HTMLElement) => {
  const element = root.querySelector("[data-scroller]");
  if (!element) {
    throw new Error("no scroller");
  }
  return element;
};

describe("where a tab was scrolled, put back", () => {
  describe("on a slow load", () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    const slowTab = () => {
      vi.useFakeTimers({
        toFake: ["clearInterval", "performance", "setInterval"],
      });
      const root = document.createElement("div");
      document.body.append(root);
      const done = vi.fn();
      restoreTabScrolls(root, [{ left: 0, path: [0], top: 300 }], done);
      return { done, root };
    };
    const SHORT = `<div data-scroller style="height: 100px; overflow: auto"><div style="height: 120px"></div></div>`;

    it("scrolls back once the content comes in, however late", () => {
      const { done, root } = slowTab();
      vi.advanceTimersByTime(6000);
      expect(done).not.toHaveBeenCalled();
      root.innerHTML = SHORT.replace("120px", "1000px");
      vi.advanceTimersByTime(50);
      expect(scroller(root).scrollTop).toBe(300);
      expect(done).toHaveBeenCalledOnce();
      root.remove();
    });

    it("stops at the end of a page that came back shorter", async () => {
      const { done, root } = slowTab();
      vi.advanceTimersByTime(6000);
      root.innerHTML = SHORT;
      // The change is heard in a microtask.
      await Promise.resolve();
      vi.advanceTimersByTime(1000);
      expect(done).not.toHaveBeenCalled();
      vi.advanceTimersByTime(300);
      expect(done).toHaveBeenCalledOnce();
      root.remove();
    });
  });
});
