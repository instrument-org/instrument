import { SYNC_WAIT_MS } from "@/shared/icloud-file";
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useSyncWait } from "./use-sync-wait";

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

const wait = (ms: number) => {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
};

describe("useSyncWait", () => {
  it("waits the whole wait before saying it hasn't synced, and starts over for a new ask", () => {
    const initialProps: { waitingFor: string | undefined } = {
      waitingFor: "notes.md",
    };
    const { rerender, result } = renderHook(
      (props: typeof initialProps) =>
        useSyncWait({ isOffline: false, ...props }),
      { initialProps },
    );
    expect(result.current).toBe("waiting");
    wait(SYNC_WAIT_MS - 1);
    expect(result.current).toBe("waiting");
    wait(1);
    expect(result.current).toBe("not-synced");

    rerender({ waitingFor: "notes.md 1" });
    expect(result.current).toBe("waiting");

    rerender({ waitingFor: undefined });
    expect(result.current).toBeUndefined();
    rerender({ waitingFor: "notes.md 1" });
    expect(result.current).toBe("waiting");
  });

  it("says it hasn't synced at once while offline", () => {
    const { rerender, result } = renderHook(
      (props: { isOffline: boolean }) =>
        useSyncWait({ waitingFor: "notes.md", ...props }),
      { initialProps: { isOffline: true } },
    );
    expect(result.current).toBe("not-synced");
    rerender({ isOffline: false });
    expect(result.current).toBe("waiting");
  });
});
