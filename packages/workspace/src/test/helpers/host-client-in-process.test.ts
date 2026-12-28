import { describe, expect, it } from "vitest";

import { tellApp } from "../../lib/agent-news";
import { loadModelPicks } from "../../lib/settings/model-picks";
import { getWorkspaceConfig } from "../../lib/workspace-config";
import { mainState, mainStateOf } from "../../lib/workspace-host/main-state";
import { type WorkspaceRPCContext } from "../../rpc/base";
import { assertCrossesPort, crossPort } from "./crosses-port";
import { hostClientInProcess } from "./host-client-in-process";
import { nextInboxBatch } from "./inbox-batch";
import { createMockServices } from "./mock-services";
import { recordingWorkspace } from "./recording-workspace";

const workspace = recordingWorkspace();

function context(): WorkspaceRPCContext {
  return {
    hasStarted: true,
    services: createMockServices({ workspace }),
    workspaceConfig: getWorkspaceConfig(),
    workspaceRef: workspace,
  };
}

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
    const state = mainStateOf(getWorkspaceConfig());
    await hostClientInProcess(context()).internal.inbox.post(
      nextInboxBatch([{ state, type: "mainState" }]),
    );
    expect(mainState.current()).toEqual(state);
    expect(mainState.current()).not.toBe(state);
  });

  it("refuses an item of a stream that could not cross a port", async () => {
    await loadModelPicks(getWorkspaceConfig());
    const { internal } = hostClientInProcess(context());
    const words = await internal.events.agent();
    const facts = await words.next();
    expect(facts.value).toMatchObject({ type: "facts" });
    // An error where an id belongs.
    tellApp({
      chatId: new Error("not an id") as never,
      ended: "waiting",
      type: "scheduledRunEnded",
    });

    await expect(
      (async () => {
        for await (const _word of words) {
          // Until the item that can't cross.
        }
      })(),
    ).rejects.toThrow(
      "An item of internal.events.agent can't cross to another process: news.chatId is an instance of Error",
    );
  });
});
