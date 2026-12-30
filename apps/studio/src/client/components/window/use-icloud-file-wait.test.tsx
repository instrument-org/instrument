import { SPINNER_DELAY_MS } from "@/client/components/file-loading";
import { type ICloudFileState, SYNC_WAIT_MS } from "@/shared/icloud-file";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import { type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** What main says of the file, asked afresh each time. */
const main = vi.hoisted(() => ({
  service: "icloud-drive",
  state: null as ICloudFileState | null,
}));
vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(
    {},
    {
      query: (route) =>
        route === "files.iCloudFileState"
          ? main.state && { service: main.service, state: main.state }
          : undefined,
    },
  ),
}));

import { useICloudFileWait } from "./use-icloud-file-wait";

const FILE =
  "/Users/mac-user/Library/Mobile Documents/com~apple~CloudDocs/notes.md";

function renderWait(initialProps: { isMissing: boolean }) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return renderHook(
    (props: { isMissing: boolean }) =>
      useICloudFileWait({ hostPath: FILE, ...props }),
    {
      initialProps,
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={queryClient}>
          {children}
        </QueryClientProvider>
      ),
    },
  );
}

async function wait(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  main.service = "icloud-drive";
  main.state = null;
});
afterEach(() => {
  vi.useRealTimers();
});

describe("useICloudFileWait", () => {
  it("waits for a missing file at once, says it hasn't synced after the wait, and starts over on Try Again", async () => {
    main.state = "waiting";
    const { result } = renderWait({ isMissing: true });
    await wait(0);
    expect(result.current.stage).toBe("waiting");
    await wait(SYNC_WAIT_MS);
    expect(result.current.stage).toBe("not-synced");
    act(() => {
      result.current.tryAgain();
    });
    await wait(0);
    expect(result.current.stage).toBe("waiting");
  });

  it("says a file here by name only is downloading only past the viewer's half second, until it's here", async () => {
    main.state = "downloading";
    const { result } = renderWait({ isMissing: false });
    await wait(SPINNER_DELAY_MS - 1);
    expect(result.current.stage).toBeUndefined();
    await wait(1);
    expect(result.current.stage).toBe("downloading");
    main.state = null;
    await wait(1000);
    expect(result.current.stage).toBeUndefined();
  });

  it("says a file too large to download unasked is downloading once its tab asks for it, from its own service", async () => {
    main.state = "in-cloud";
    main.service = "dropbox";
    const { result } = renderWait({ isMissing: false });
    await wait(SPINNER_DELAY_MS);
    expect(result.current).toMatchObject({
      service: "dropbox",
      stage: "downloading",
    });
  });

  it("says it hasn't synced at once while offline", async () => {
    main.state = "offline";
    const { result } = renderWait({ isMissing: true });
    await wait(0);
    expect(result.current.stage).toBe("not-synced");
  });

  it.each([
    { here: null, name: "a file on this computer" },
    { here: "in-cloud" as const, name: "a file here by name only" },
  ])(
    "leaves $name that goes while it is open to Can't find",
    async ({ here }) => {
      main.state = here;
      const { rerender, result } = renderWait({ isMissing: false });
      await wait(0);
      main.state = "waiting";
      rerender({ isMissing: true });
      await wait(0);
      expect(result.current.stage).toBeUndefined();
      act(() => {
        result.current.tryAgain();
      });
      await wait(SYNC_WAIT_MS);
      expect(result.current.stage).toBeUndefined();
    },
  );

  it("leaves a missing file outside iCloud Drive to Can't find", async () => {
    const { result } = renderWait({ isMissing: true });
    await wait(SYNC_WAIT_MS);
    expect(result.current.stage).toBeUndefined();
  });
});
