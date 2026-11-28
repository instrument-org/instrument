import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createWaitingSpare } from "./waiting-spare";

/** Past the wait before a spare starts. */
const LATER_MS = 10_000;

/** The app as the waiting spare sees it, which opens spares that record what was done to them. */
function setUp({ keepsOne = true } = {}) {
  const opened: {
    isUp: boolean;
    window: { destroy: () => void; isDestroyed: () => boolean };
  }[] = [];
  let wake = () => undefined as void;
  const watchForStale = vi.fn((renew: () => void) => {
    wake = renew;
  });
  const waiting = createWaitingSpare({
    canOpen: () => true,
    keepsOne: () => keepsOne,
    open: () => {
      let isDestroyed = false;
      const spare = {
        isUp: false,
        window: {
          destroy: () => {
            isDestroyed = true;
            waiting.closed(spare.window);
          },
          isDestroyed: () => isDestroyed,
        },
      };
      opened.push(spare);
      return spare;
    },
    watchForStale,
  });
  return {
    opened,
    waiting,
    /** The computer woke, where anything is watching for it. */
    wake: () => {
      wake();
    },
    watchForStale,
  };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("a session in which no drag has taken a spare", () => {
  it("starts none, however many windows open", () => {
    const { opened, waiting } = setUp();
    waiting.keepReady();
    vi.advanceTimersByTime(LATER_MS);
    waiting.keepReady();
    vi.advanceTimersByTime(LATER_MS);

    expect(opened).toHaveLength(0);
  });

  it("starts none when the computer wakes", () => {
    const { opened, wake, waiting, watchForStale } = setUp();
    waiting.keepReady();
    wake();
    vi.advanceTimersByTime(LATER_MS);

    expect(watchForStale).not.toHaveBeenCalled();
    expect(opened).toHaveLength(0);
  });

  it("has none for the first drag, which opens its own", () => {
    const { opened, waiting } = setUp();

    expect(waiting.take()).toBeNull();
    expect(opened).toHaveLength(0);
  });
});

describe("once a drag has taken a spare", () => {
  it("starts one before long, and hands it to the next drag once its page is up", () => {
    const { opened, waiting } = setUp();
    waiting.take();
    waiting.keepReady();
    expect(opened).toHaveLength(0);
    vi.advanceTimersByTime(LATER_MS);
    expect(opened).toHaveLength(1);

    const [spare] = opened;
    expect(waiting.take()).toBeNull();
    if (spare) {
      spare.isUp = true;
    }
    expect(waiting.take()).toBe(spare);
    expect(waiting.take()).toBeNull();
  });

  it("starts another once the one it had is taken and a window opens", () => {
    const { opened, waiting } = setUp();
    waiting.take();
    waiting.keepReady();
    vi.advanceTimersByTime(LATER_MS);
    for (const spare of opened) {
      spare.isUp = true;
    }
    waiting.take();
    waiting.keepReady();
    vi.advanceTimersByTime(LATER_MS);

    expect(opened).toHaveLength(2);
  });

  it("keeps one a drag gives back, and refuses a second", () => {
    const { opened, waiting } = setUp();
    waiting.take();
    const first = {
      isUp: true,
      window: { destroy: vi.fn(), isDestroyed: () => false },
    };
    const second = {
      isUp: true,
      window: { destroy: vi.fn(), isDestroyed: () => false },
    };

    expect(waiting.takeBack(first)).toBe(true);
    expect(waiting.takeBack(second)).toBe(false);
    waiting.keepReady();
    vi.advanceTimersByTime(LATER_MS);
    expect(opened).toHaveLength(0);
    expect(waiting.take()).toBe(first);
  });

  it("starts the waiting one again when the computer wakes", () => {
    const { opened, wake, waiting, watchForStale } = setUp();
    waiting.take();
    waiting.take();
    expect(watchForStale).toHaveBeenCalledTimes(1);
    waiting.keepReady();
    vi.advanceTimersByTime(LATER_MS);

    wake();
    expect(opened[0]?.window.isDestroyed()).toBe(true);
    expect(opened).toHaveLength(1);
    vi.advanceTimersByTime(LATER_MS);
    expect(opened).toHaveLength(2);
    expect(opened[1]?.window.isDestroyed()).toBe(false);
  });

  it("starts none on a wake that finds none waiting, ahead of the one it was about to start", () => {
    const { opened, wake, waiting } = setUp();
    waiting.take();
    waiting.keepReady();

    wake();
    expect(opened).toHaveLength(0);
    vi.advanceTimersByTime(LATER_MS);
    expect(opened).toHaveLength(1);
  });

  it("starts none while none can open", () => {
    const opened: unknown[] = [];
    const waiting = createWaitingSpare({
      canOpen: () => false,
      keepsOne: () => true,
      open: () => {
        const spare = {
          isUp: false,
          window: { destroy: vi.fn(), isDestroyed: () => false },
        };
        opened.push(spare);
        return spare;
      },
      watchForStale: vi.fn(),
    });
    waiting.take();
    waiting.keepReady();
    vi.advanceTimersByTime(LATER_MS);

    expect(opened).toHaveLength(0);
  });
});

describe("an instance that keeps no spare", () => {
  it("starts none even after a drag has taken one, and watches for nothing", () => {
    const { opened, waiting, watchForStale } = setUp({ keepsOne: false });
    waiting.take();
    waiting.keepReady();
    vi.advanceTimersByTime(LATER_MS);

    expect(opened).toHaveLength(0);
    expect(watchForStale).not.toHaveBeenCalled();
  });

  it("still hands the next drag a spare an earlier one gave back", () => {
    const { waiting } = setUp({ keepsOne: false });
    waiting.take();
    const spare = {
      isUp: true,
      window: { destroy: vi.fn(), isDestroyed: () => false },
    };
    waiting.takeBack(spare);

    expect(waiting.take()).toBe(spare);
  });
});
