import { afterEach, describe, expect, it, vi } from "vitest";

import {
  captureTabView,
  RESTORE_LONGEST_MS,
  restoreTabView,
} from "./tab-view-state";

function drawTab() {
  const root = document.createElement("div");
  root.innerHTML = `
    <div data-scroller style="height: 100px; overflow: auto">
      <div style="height: 1000px"><button>first</button><button>second</button></div>
    </div>`;
  document.body.append(root);
  return root;
}

const scroller = (root: HTMLElement) => {
  const element = root.querySelector("[data-scroller]");
  if (!element) {
    throw new Error("no scroller");
  }
  return element;
};

describe("a tab's view, carried to another window", () => {
  it("comes back with its keyboard and scrolling where they stood", async () => {
    const leaving = drawTab();
    scroller(leaving).scrollTop = 300;
    leaving.querySelectorAll("button")[1]?.focus({ preventScroll: true });
    const view = captureTabView(leaving);
    leaving.remove();
    expect(view?.scrolls.map(({ top }) => top)).toEqual([300]);

    const arriving = drawTab();
    await new Promise<void>((resolve) => {
      if (view) {
        restoreTabView(arriving, view, resolve);
      }
    });
    expect(scroller(arriving).scrollTop).toBe(300);
    expect(document.activeElement).toBe(arriving.querySelectorAll("button")[1]);
    arriving.remove();
  });

  it("waits for what it stood on to come in", async () => {
    const leaving = drawTab();
    leaving.querySelectorAll("button")[1]?.focus();
    const view = captureTabView(leaving);
    leaving.remove();

    const arriving = document.createElement("div");
    document.body.append(arriving);
    const done = new Promise<void>((resolve) => {
      if (view) {
        restoreTabView(arriving, view, resolve);
      }
    });
    arriving.innerHTML = `<div><div><button>first</button><button>second</button></div></div>`;
    await done;
    expect(document.activeElement).toBe(arriving.querySelectorAll("button")[1]);
    arriving.remove();
  });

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
      restoreTabView(
        root,
        { focus: null, scrolls: [{ left: 0, path: [0], top: 300 }] },
        done,
        { longestMs: RESTORE_LONGEST_MS },
      );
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
