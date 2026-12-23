import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useSeenSrc } from "./use-seen-src";

/** An observer that says everything it watches is on screen, as a row in view would be. */
class SeesEverything {
  constructor(private readonly onChange: IntersectionObserverCallback) {}
  disconnect() {
    // Nothing to release.
  }
  observe(target: Element) {
    this.onChange(
      // Only `isIntersecting` is read.
      [{ isIntersecting: true, target } as IntersectionObserverEntry],
      this as unknown as IntersectionObserver,
    );
  }
  takeRecords() {
    return [];
  }
  unobserve() {
    // See `disconnect`.
  }
}

/** One on a busy window, which says a place was off screen and then on it in one call. */
class SeesLate extends SeesEverything {
  constructor(onChange: IntersectionObserverCallback) {
    super(([entry], observer) => {
      if (entry) {
        onChange(
          [
            // Only `isIntersecting` is read.
            { isIntersecting: false } as IntersectionObserverEntry,
            entry,
          ],
          observer,
        );
      }
    });
  }
}

/** A thumbnail's place mounted on screen, asking for `url`. */
function mountOnScreen(url: string) {
  const hook = renderHook(() => useSeenSrc(url));
  act(() => {
    hook.result.current.ref(document.createElement("div"));
  });
  return hook;
}

describe("useSeenSrc", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("IntersectionObserver", SeesEverything);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("asks at once for a picture on screen with no scroll under way", () => {
    // Clear of any scroll an earlier test made.
    vi.advanceTimersByTime(1000);
    const { result } = mountOnScreen("instrument://thumb/at-rest.png");
    expect(result.current.src).toBe("instrument://thumb/at-rest.png");
  });

  it("asks for a picture whose place came on screen before it was heard of", () => {
    vi.stubGlobal("IntersectionObserver", SeesLate);
    vi.advanceTimersByTime(1000);
    const { result } = mountOnScreen("instrument://thumb/late.png");
    expect(result.current.src).toBe("instrument://thumb/late.png");
  });

  it("waits while a scroll is under way, then asks if it stayed", () => {
    document.dispatchEvent(new Event("scroll"));
    const { result } = mountOnScreen("instrument://thumb/passing.png");
    expect(result.current.src).toBeUndefined();
    act(() => {
      vi.advanceTimersByTime(200);
    });
    expect(result.current.src).toBe("instrument://thumb/passing.png");
  });
});
