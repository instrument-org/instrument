import { describe, expect, it, vi } from "vitest";

const posted: unknown[][] = [];

vi.mock(import("@instrument-org/workspace/electron"), () => ({
  hostClientInProcess: () =>
    ({
      internal: {
        inbox: {
          post: (batch: unknown[]) => {
            posted.push(batch);
            return Promise.resolve();
          },
        },
      },
    }) as never,
}));

const {
  bindHost,
  hostClient,
  postToHost,
  whenHostReady,
  WorkspaceNotStartedError,
} = await import("./workspace-host-client");

describe("the workspace host client", () => {
  it("holds what main tells the workspace until it starts, then sends it in order", async () => {
    expect(() => hostClient()).toThrow(WorkspaceNotStartedError);

    postToHost({ state: {}, type: "mainState" });
    postToHost({ changed: {}, type: "mainStateChanged" });
    await Promise.resolve();
    postToHost({ state: {}, type: "mainState" });
    await new Promise((resolve) => setImmediate(resolve));
    expect(posted).toEqual([]);

    // The mocked client never reads its context.
    bindHost({ workspaceConfig: {} as never, workspaceRef: {} as never });
    await new Promise((resolve) => setImmediate(resolve));
    expect(posted).toEqual([
      [
        { state: {}, type: "mainState" },
        { changed: {}, type: "mainStateChanged" },
      ],
      [{ state: {}, type: "mainState" }],
    ]);
    expect(hostClient()).toBe(await whenHostReady());
  });

  it("answers the workspace a start asked for again bound", async () => {
    bindHost({ workspaceConfig: {} as never, workspaceRef: {} as never });
    const first = hostClient();
    bindHost({ workspaceConfig: {} as never, workspaceRef: {} as never });
    expect(hostClient()).not.toBe(first);
    expect(await whenHostReady()).toBe(hostClient());
  });
});
