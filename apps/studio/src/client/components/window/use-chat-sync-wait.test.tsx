import { type ChatId } from "@instrument-org/workspace/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import { type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

/** What main says of the workspace's folder and the copier. */
const main = vi.hoisted(() => ({
  answers: true,
  arriving: [] as string[],
  cloudService: "icloud-drive" as string | undefined,
  network: "online",
}));
vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(
    {},
    {
      query: (route) => {
        if (!main.answers && route !== "network.live.status") {
          return new Promise(() => {});
        }
        if (route === "workspace.storage.live.recordsSync") {
          return { arriving: main.arriving };
        }
        if (route === "workspaces.folder") {
          return main.cloudService === undefined
            ? { path: "/Users/mac-user/Instrument" }
            : { cloudService: main.cloudService };
        }
        return route === "network.live.status"
          ? { status: main.network }
          : undefined;
      },
    },
  ),
}));

import { useChatSyncWait } from "./use-chat-sync-wait";

// `as`: a chat id is a branded string.
const CHAT = "01JCHATARRIVING" as ChatId;

async function renderWait(hasNoRecord = true) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const view = renderHook(
    () => useChatSyncWait({ chatId: CHAT, hasNoRecord }),
    {
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={queryClient}>
          {children}
        </QueryClientProvider>
      ),
    },
  );
  // Every answer lands within a task or two of the render.
  for (let task = 0; task < 3; task++) {
    await act(
      () =>
        new Promise<void>((resolve) => {
          setTimeout(resolve, 0);
        }),
    );
  }
  return view.result;
}

beforeEach(() => {
  main.answers = true;
  main.arriving = [CHAT];
  main.cloudService = "icloud-drive";
  main.network = "online";
});

describe("useChatSyncWait", () => {
  it("waits for a chat the copier lists as still coming from iCloud Drive", async () => {
    expect((await renderWait()).current).toBe("waiting");
  });

  it("waits for one coming from another service the app names", async () => {
    main.cloudService = "dropbox";
    expect((await renderWait()).current).toBe("waiting");
  });

  it("never lets a chat be called gone before main has answered", async () => {
    main.answers = false;
    expect((await renderWait()).current).toBe("asking");
  });

  it("says it hasn't synced at once while offline", async () => {
    main.network = "offline";
    expect((await renderWait()).current).toBe("not-synced");
  });

  it.each([
    ["one the copier doesn't list", () => (main.arriving = [])],
    ["a workspace outside iCloud Drive", () => (main.cloudService = undefined)],
    [
      "a workspace in a service the app has no name for",
      () => (main.cloudService = "other"),
    ],
  ])("leaves %s to be called gone", async (_name, arrange) => {
    arrange();
    expect((await renderWait()).current).toBeUndefined();
  });
});
