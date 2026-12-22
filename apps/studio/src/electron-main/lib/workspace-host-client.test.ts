import { type MainState } from "@instrument-org/workspace/electron";
import { describe, expect, it, vi } from "vitest";

const posted: unknown[][] = [];

vi.mock(import("@instrument-org/workspace/electron"), async (original) => ({
  inboxBeforeStart: (await original()).inboxBeforeStart,
  WorkspaceNotStartedError: (await original()).WorkspaceNotStartedError,
  hostClientInProcess: (context) => {
    return {
      internal: {
        control: { context },
        inbox: {
          post: (batch: unknown[]) => {
            posted.push(batch);
            return Promise.resolve();
          },
        },
      },
    } as never;
  },
}));

const {
  bindHost,
  hostClient,
  hostControl,
  postToHost,
  whenHostReady,
  WorkspaceNotStartedError,
} = await import("./workspace-host-client");

/** Main's state, as little of it as there can be. */
const state: MainState = {
  tabs: { tabOfChat: {}, tabless: [], windowOfChat: {} },
};

describe("the workspace host client", () => {
  it("answers the host's control group before the workspace starts, where its context is not read", () => {
    const before = hostControl() as unknown as {
      context: { workspaceConfig: unknown };
    };
    expect(() => before.context.workspaceConfig).toThrow(
      WorkspaceNotStartedError,
    );
  });

  it("holds what main tells the workspace until it starts, then sends it in order, dropping what was a no-op before it", async () => {
    expect(() => hostClient()).toThrow(WorkspaceNotStartedError);

    postToHost({ state, type: "mainState" });
    // Published to no one before the start, so not sent at all.
    postToHost({ type: "accountSignedIn" });
    postToHost({ changed: {}, type: "mainStateChanged" });
    await Promise.resolve();
    postToHost({ state, type: "mainState" });
    await new Promise((resolve) => setImmediate(resolve));
    expect(posted).toEqual([]);

    // The mocked client never reads its context.
    bindHost({ workspaceConfig: {} as never, workspaceRef: {} as never });
    await new Promise((resolve) => setImmediate(resolve));
    expect(posted).toEqual([
      [
        { state, type: "mainState" },
        { changed: {}, type: "mainStateChanged" },
      ],
      [{ state, type: "mainState" }],
    ]);
    postToHost({ type: "accountSignedIn" });
    await new Promise((resolve) => setImmediate(resolve));
    expect(posted.at(-1)).toEqual([{ type: "accountSignedIn" }]);
    expect(hostClient()).toBe(await whenHostReady());
    expect(hostControl()).toBe(hostClient().internal.control);
  });

  it("answers the workspace a start asked for again bound", async () => {
    bindHost({ workspaceConfig: {} as never, workspaceRef: {} as never });
    const first = hostClient();
    bindHost({ workspaceConfig: {} as never, workspaceRef: {} as never });
    expect(hostClient()).not.toBe(first);
    expect(await whenHostReady()).toBe(hostClient());
  });
});
