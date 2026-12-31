import { describe, expect, it } from "vitest";

import { ChatIdSchema } from "../../schemas/chat-id";
import { StoreId } from "../../schemas/store-id";
import { createStubBrowserConfig } from "../../test/helpers/stub-browser-config";
import { browserTargetOf } from "../../types";
import { notePageEvent, watchPageRequests } from "../page-requests";
import { noteTabCommand } from "../tab-activity";
import { BrowserFollowUp } from "./agent-browser-follow-up";
import {
  holdReadForRequests,
  readsWhatPageShows,
  watchRequestsOf,
} from "./agent-browser-page-requests";

describe("watchRequestsOf", () => {
  it.each([
    [["click", "@e1"], true],
    [["find", "role", "button", "click"], true],
    [["dialog", "accept"], true],
    [["hover", "@e1"], true],
    [["eval", "document.title"], true],
    [["open", "https://example.com"], true],
    [["tab", "new", "https://example.com"], true],
    [["tab", "t1"], false],
    [["snapshot", "-i"], false],
  ])("watches %j: %s", (args, watches) => {
    expect(watchRequestsOf(args, StoreId.newSessionId()) !== undefined).toBe(
      watches,
    );
  });
});

describe("readsWhatPageShows", () => {
  it.each([
    [["snapshot"], true],
    [["is", "visible", "@e1"], true],
    [["get", "count", "li"], true],
    [["get", "url"], false],
    [["click", "@e1"], false],
  ])("reads %j: %s", (args, reads) => {
    expect(readsWhatPageShows(args)).toBe(reads);
  });
});

describe("holdReadForRequests", () => {
  it("leaves a failure a stopped call found for the next read", async () => {
    const sessionId = StoreId.newSessionId();
    const targetId = browserTargetOf(StoreId.newTabId());
    const browser = createStubBrowserConfig();
    noteTabCommand(
      browser,
      { tabId: targetId, targetId },
      { chatId: ChatIdSchema.parse("sort-the-orders"), sessionId },
    );
    const end = watchPageRequests(sessionId, { after: "click" });
    for (const [method, params] of [
      [
        "Network.requestWillBeSent",
        { request: { method: "GET", url: "https://shop.example/list" } },
      ],
      ["Network.responseReceived", { response: { status: 500 } }],
      ["Network.loadingFinished", {}],
    ] as const) {
      notePageEvent(sessionId, {
        event: {
          method,
          params: { ...params, requestId: "1", type: "Fetch" },
          sessionId: "main",
        },
        pageAddress: () => "https://shop.example/",
        pageSession: "main",
        targetId,
      });
    }
    end();
    const notes = async (signal: AbortSignal | undefined) =>
      (
        await holdReadForRequests({
          browser: { sendCommand: () => Promise.resolve({}) },
          followUp: undefined,
          sessionId,
          signal,
        })
      ).notes();
    expect(await notes(AbortSignal.abort())).toEqual([]);
    expect(await notes(undefined)).toEqual([
      "Failed after your last change: GET /list (500).\n",
    ]);
  });

  it("drops what an earlier read went ahead without once a later one lacked nothing", async () => {
    const followUp = new BrowserFollowUp();
    followUp.noteStillLoading("Still loading: GET /search\n");
    const later = await holdReadForRequests({
      browser: { sendCommand: () => Promise.reject(new Error("not asked")) },
      followUp,
      sessionId: StoreId.newSessionId(),
      signal: undefined,
    });
    later.notes();
    expect(followUp.takeNews("")).toEqual([]);
    followUp.noteStillLoading("Still loading: GET /search\n");
    expect(followUp.takeNews("")).toEqual(["Still loading: GET /search"]);
  });
});
