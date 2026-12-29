import { describe, expect, it } from "vitest";

import { StoreId } from "../../schemas/store-id";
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
