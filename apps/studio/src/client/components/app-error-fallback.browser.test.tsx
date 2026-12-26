import { TOOLBAR_HEIGHT } from "@/shared/constants";
import { renderInBrowser } from "@/tests/render-browser";
import { describe, expect, test, vi } from "vitest";

import { AppErrorFallback } from "./app-error-fallback";

// No main process here. The report button reads whether reports send automatically; these tests only
// need it to render.
vi.mock("@/client/rpc/client", async () => {
  const live = (key: string, data: unknown) => ({
    experimental_liveOptions: () => ({ queryFn: () => data, queryKey: [key] }),
  });
  return {
    rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({
      preferences: { live: { get: live("preferences", {}) } },
    }),
  };
});

describe("AppErrorFallback", () => {
  // Read off the point rather than off a class, since what the system acts on
  // is whatever is under the pointer.
  test("drags by the band across the top", async () => {
    await renderInBrowser(
      <AppErrorFallback error={new Error("Simulated render crash")} />,
    );

    const regionAt = (y: number) => {
      const element = document.elementFromPoint(window.innerWidth / 2, y);
      if (!element) {
        throw new Error(`nothing at y=${y}`);
      }
      return getComputedStyle(element).getPropertyValue("-webkit-app-region");
    };

    expect(regionAt(TOOLBAR_HEIGHT - 2)).toBe("drag");
    expect(regionAt(TOOLBAR_HEIGHT + 2)).not.toBe("drag");
  });
});
