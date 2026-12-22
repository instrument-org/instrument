import { beforeEach, describe, expect, it, vi } from "vitest";

import { type WorkspaceRPCContext } from "../../rpc/base";
import { forgetApps, seedApp } from "../../test/helpers/seed-app";
import { getWorkspaceConfig } from "../workspace-config";
import { assertCrossesPort, crossPort } from "./crosses-port";
import { hostClientInProcess } from "./host-router";
import { applyInbox } from "./internal/inbox";
import { mainState } from "./main-state";
import { ChatIdSchema } from "../../schemas/chat-id";

function context(): WorkspaceRPCContext {
  return {
    workspaceConfig: getWorkspaceConfig(),
    // Nothing here reads the actor, so the cast spares the test booting a
    // workspace machine it would not use.
    workspaceRef: undefined as unknown as WorkspaceRPCContext["workspaceRef"],
  };
}

beforeEach(async () => {
  await forgetApps();
});

describe("the procedures main shares across the host's groups", () => {
  it("answer through the in-process client with what crosses a port", async () => {
    await seedApp("notes", {
      name: "Notes",
      setup: {
        auth: { kind: "none" },
        type: "mcp",
        url: "https://mcp.example.com",
      },
    });
    const { internal } = hostClientInProcess(context());

    expect(
      (await internal.appStore.listApps()).apps.map((app) => app.slug),
    ).toEqual(["notes"]);
    expect(await internal.appStore.loadApp({ slug: "notes" })).toMatchObject({
      app: { name: "Notes", slug: "notes" },
    });
    expect(await internal.appStore.loadApp({ slug: "gone" })).toMatchObject({
      error: { reason: "not-found" },
    });
    expect(await internal.appStore.listServicesToSetUp()).toEqual([]);
    expect(await internal.appStore.readConnection({ slug: "notes" })).toBe(
      undefined,
    );
    expect(
      await internal.appSignIns.isPendingAppUpdate({ state: "unknown" }),
    ).toBe(false);
    expect(
      await internal.chatInfo.chatModelURI({
        chatId: ChatIdSchema.parse("never-started"),
      }),
    ).toBe(undefined);
  });
});

describe("assertCrossesPort", () => {
  it.each([
    ["a function", { onDone: () => undefined }, "onDone is a function"],
    [
      "a class instance",
      { at: new (class Lease {})() },
      "at is an instance of Lease",
    ],
    [
      "an error, which the serializer has no type for",
      { error: { cause: new TypeError("fetch failed") } },
      "error.cause is an instance of TypeError",
    ],
    ["one inside a Set", new Set([() => undefined]), "[0] is a function"],
  ])("refuses %s", (_, value, problem) => {
    expect(() => {
      assertCrossesPort(value, "The answer");
    }).toThrow(`The answer can't cross to another process: ${problem}`);
  });

  it("passes plain data, binary data and the classes the serializer keeps", () => {
    expect(() => {
      assertCrossesPort(
        {
          address: new URL("https://example.com"),
          at: new Date(0),
          bytes: Buffer.from("icon"),
          count: 10n,
          file: new Blob(["icon"]),
          list: [1, "two", null, undefined],
          seen: new Set(["a"]),
          tabs: new Map([["t1", { opened: new Date(0) }]]),
        },
        "The answer",
      );
    }).not.toThrow();
  });
});

describe("crossPort", () => {
  it("answers a copy that shares nothing, with the serializer's classes rebuilt", () => {
    const value = {
      at: new Date(0),
      count: 10n,
      tabs: new Map([["t1", { title: "Docs" }]]),
    };
    const crossed = crossPort(value, "The answer");
    expect(crossed).toEqual(value);
    expect(crossed).not.toBe(value);
    expect(crossed.tabs.get("t1")).not.toBe(value.tabs.get("t1"));
    expect(crossed.at).toBeInstanceOf(Date);
  });
});

describe("the in-process client", () => {
  it("hands a procedure a copy of its input, as a port would", async () => {
    const state = {
      hosted: { available: {}, searchForEveryModel: false },
      imageModelCache: {},
      modelCache: {},
      modelRoutes: {},
      providerConfigs: [],
      unavailableProviders: [],
      videoModelCache: {},
      tabs: { tabOfChat: {}, tabless: [], windowOfChat: { "chat-a": 2 } },
    };
    await hostClientInProcess(context()).internal.inbox.post([
      { state, type: "mainState" },
    ]);
    expect(mainState.current()).toEqual(state);
    expect(mainState.current()).not.toBe(state);
  });

  it("refuses an item of a stream that could not cross a port", async () => {
    const { internal } = hostClientInProcess({
      ...context(),
      // A stand-in for the workspace's actor with only what the procedure
      // reads, its list holding an error where an id belongs.
      workspaceRef: {
        getSnapshot: () => ({
          context: { chatsBeingTrashed: [new Error("not an id")] },
        }),
        subscribe: () => ({ unsubscribe: () => undefined }),
      } as unknown as WorkspaceRPCContext["workspaceRef"],
    });
    const lists = await internal.schedules.chatsBeingTrashed();

    await expect(lists.next()).rejects.toThrow(
      "An item of internal.schedules.chatsBeingTrashed can't cross to another process: 0 is an instance of Error",
    );
  });
});

describe("applyInbox", () => {
  it("applies each message in order, after the one before it finishes", async () => {
    const applied: string[] = [];
    const byType = {
      slow: async (message: { n: number }) => {
        await new Promise((resolve) => setImmediate(resolve));
        applied.push(`slow ${message.n}`);
      },
      fast: (message: { n: number }) => {
        applied.push(`fast ${message.n}`);
      },
    };
    const messages = [
      { n: 1, type: "slow" },
      { n: 2, type: "fast" },
    ];
    await applyInbox(messages, context(), byType);
    expect(applied).toEqual(["slow 1", "fast 2"]);
  });

  it("applies the rest of a batch past one that fails, capturing its type", async () => {
    const applied: number[] = [];
    const captureException = vi.fn();
    const byType = {
      fails: () => {
        throw new Error("no such tab");
      },
      noted: (message: { n: number }) => {
        applied.push(message.n);
      },
    };
    const messages = [
      { n: 1, type: "noted" },
      { type: "fails" },
      { type: "gone" },
      { n: 2, type: "noted" },
    ];
    await applyInbox(
      messages,
      {
        ...context(),
        workspaceConfig: { ...getWorkspaceConfig(), captureException },
      },
      byType,
    );
    expect(applied).toEqual([1, 2]);
    expect(captureException.mock.calls).toEqual([
      [new Error("no such tab"), { area: "inbox", data: { type: "fails" } }],
      [
        new Error('The host has no inbox for "gone"'),
        { area: "inbox", data: { type: "gone" } },
      ],
    ]);
  });
});
