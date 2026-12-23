import {
  type OnHeadersReceivedListenerDetails,
  type WebContents,
} from "electron";
import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { guests } from "./guest-registry";
import {
  humanCheckOf,
  humanCheckPassed,
  isChallengeResponse,
  noteHumanCheckResponse,
} from "./human-check";
import { type PAGE_SHOWS } from "./human-check-page-script";

vi.mock("electron", () => ({
  app: { on: () => undefined },
  webFrameMain: { fromId: () => ({}) },
}));

describe("isChallengeResponse", () => {
  it.each([
    ["Cloudflare's", "mainFrame", { "CF-Mitigated": ["Challenge"] }, true],
    ["AWS WAF's", "mainFrame", { "x-amzn-waf-action": ["captcha"] }, true],
    [
      "one that let it in",
      "mainFrame",
      { "x-amzn-waf-action": ["allow"] },
      false,
    ],
    ["one in a frame", "subFrame", { "cf-mitigated": ["challenge"] }, false],
  ] satisfies [
    string,
    OnHeadersReceivedListenerDetails["resourceType"],
    Record<string, string[]>,
    boolean,
  ][])("reads %s", (_, resourceType, responseHeaders, is) => {
    expect(isChallengeResponse({ resourceType, responseHeaders })).toBe(is);
  });
});

const CHECK_URL = "https://shop.example.com/cart";

let nextId = 9000;

/** A guest whose pages arrive as a response and then the document it becomes. */
function guest() {
  const id = nextId++;
  const page: { loading: boolean; shows: (typeof PAGE_SHOWS)[number] } = {
    loading: false,
    shows: "content",
  };
  const contents = Object.assign(new EventEmitter(), {
    executeJavaScriptInIsolatedWorld: () => Promise.resolve(page.shows),
    id,
    isAudioMuted: () => true,
    isDestroyed: () => false,
    isLoadingMainFrame: () => page.loading,
    // Cast: only what the registry and the check read of a contents.
  }) as unknown as EventEmitter & WebContents;
  guests.track(contents, "webview");
  const respond = (url: string, isChallenge = false) => {
    noteHumanCheckResponse({
      resourceType: "mainFrame",
      responseHeaders: isChallenge ? { "cf-mitigated": ["challenge"] } : {},
      url,
      webContentsId: id,
      // Cast: only what the note reads of a response.
    } as unknown as OnHeadersReceivedListenerDetails);
  };
  const load = (
    url: string,
    {
      isChallenge = false,
      shows = "content",
      status = 200,
    }: {
      isChallenge?: boolean;
      shows?: (typeof PAGE_SHOWS)[number];
      status?: number;
    } = {},
  ) => {
    respond(url, isChallenge);
    page.shows = shows;
    contents.emit("did-frame-navigate", {}, url, status, "", true, 4, 1);
  };
  return { contents, load, page, respond };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("humanCheckOf", () => {
  it("names the document of a page that is a check, and not one laid over a page", async () => {
    const { contents, load } = guest();
    load(CHECK_URL, { isChallenge: true, status: 403 });
    expect(await humanCheckOf(contents)).toEqual({
      documentId: expect.any(Number),
      reason: "challenge",
      url: CHECK_URL,
    });

    load(CHECK_URL, { shows: "puzzle" });
    expect(await humanCheckOf(contents)).toEqual({
      reason: "challenge",
      url: CHECK_URL,
    });
  });

  it("calls a 429 a rate limit only when its page is no check", async () => {
    const { contents, load } = guest();
    load(CHECK_URL, { shows: "challenge", status: 429 });
    expect(await humanCheckOf(contents)).toMatchObject({ reason: "challenge" });

    load(CHECK_URL, { status: 429 });
    expect(await humanCheckOf(contents)).toMatchObject({
      reason: "rate-limit",
    });
  });

  it("still finds a check after a response that became no document", async () => {
    const { contents, load, respond } = guest();
    load(CHECK_URL, { isChallenge: true, status: 403 });
    respond("https://shop.example.com/invoice.pdf");

    expect(await humanCheckOf(contents)).toMatchObject({ reason: "challenge" });
  });
});

describe("humanCheckPassed", () => {
  /** A guest on a check, and whether it has passed once `ms` have gone by. */
  async function onCheck() {
    const on = guest();
    on.load(CHECK_URL, { isChallenge: true, status: 403 });
    const check = await humanCheckOf(on.contents);
    const passed = async (ms = 2000) => {
      await vi.advanceTimersByTimeAsync(ms);
      return humanCheckPassed(on.contents, {
        documentId: check?.documentId ?? -1,
        url: CHECK_URL,
      });
    };
    return { ...on, passed };
  }

  it("passes once the site's page has been up a while, at the check's own address too", async () => {
    const { load, passed } = await onCheck();
    expect(await passed()).toBe(false);

    load(CHECK_URL);
    expect(await passed(1000)).toBe(false);
    expect(await passed(1000)).toBe(true);
  });

  it.each([
    ["the check again", CHECK_URL, { isChallenge: true, status: 403 }],
    ["another kind of check", CHECK_URL, { shows: "challenge" }],
    ["a blank page", "https://shop.example.com/verify", { shows: "blank" }],
    ["a refusal", CHECK_URL, { status: 403 }],
    ["another site", "https://news.example.org/", {}],
  ] as const)("has not passed on %s", async (_, url, options) => {
    const { load, passed } = await onCheck();
    load(url, options);

    expect(await passed()).toBe(false);
  });

  it("waits out a page still loading", async () => {
    const { load, page, passed } = await onCheck();
    load(CHECK_URL);
    page.loading = true;
    expect(await passed()).toBe(false);

    page.loading = false;
    expect(await passed()).toBe(true);
  });

  it("has not passed on a page that does not answer", async () => {
    const { contents, load, passed } = await onCheck();
    load(CHECK_URL);
    contents.executeJavaScriptInIsolatedWorld = () => new Promise(() => {});
    const asked = passed();
    await vi.advanceTimersByTimeAsync(4000);

    expect(await asked).toBe(false);
  });
});
