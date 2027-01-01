import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ChatIdSchema } from "../schemas/chat-id";
import { StoreId } from "../schemas/store-id";
import { type BrowserTargetId } from "../types";
import {
  endPageLoad,
  endPageRequestHold,
  HOLD_LIMIT_MS,
  holdForPageRequests,
  MAX_TOLD_FAILURES,
  notePageEvent,
  pageRequestName,
  takeFailedPageRequests,
  takePageLoads,
  watchPageRequests,
} from "./page-requests";
import { noteTabCommand } from "./tab-activity";
import { createStubBrowserConfig } from "../test/helpers/stub-browser-config";

const browser = createStubBrowserConfig();

const CHAT = ChatIdSchema.parse("sort-the-orders");
const PAGE = "page-1" as BrowserTargetId;
const OTHER_PAGE = "page-2" as BrowserTargetId;

let sessionId: StoreId.Session;
let pageAddress: string;
/** Resolves the draw the hold asked the page for. */
let draws: (() => void)[];
const sendCommand = vi.fn();

beforeEach(() => {
  vi.useFakeTimers();
  sessionId = StoreId.newSessionId();
  noteTabCommand(
    browser,
    { tabId: "t1", targetId: PAGE },
    { chatId: CHAT, sessionId },
  );
  pageAddress = "https://shop.example/orders";
  draws = [];
  sendCommand.mockReset().mockImplementation(
    () =>
      new Promise<void>((resolve) => {
        draws.push(resolve);
      }),
  );
});
afterEach(() => {
  vi.useRealTimers();
});

function event(
  method: string,
  params: object,
  { session = "main", target = PAGE } = {},
) {
  notePageEvent(sessionId, {
    event: { method, params, sessionId: session },
    pageAddress: () => pageAddress,
    pageSession: "main",
    targetId: target,
  });
}

function starts(
  requestId: string,
  {
    loaderId = "document",
    method = "GET",
    target = PAGE,
    type = "Fetch",
    url = `https://shop.example/${requestId}`,
  } = {},
) {
  event(
    "Network.requestWillBeSent",
    { loaderId, request: { method, url }, requestId, type },
    { target },
  );
}

const finishes = (requestId: string) => {
  event("Network.loadingFinished", { requestId });
};

const answers = (requestId: string, status: number, mimeType = "text/html") => {
  event("Network.responseReceived", {
    requestId,
    response: { mimeType, status },
  });
};

/** A read's hold, and what it has come to once every event so far is heard. */
function hold(signal?: AbortSignal) {
  const state: { result?: { leftPage: boolean; loading: string[] } } = {};
  void holdForPageRequests({
    browser: { sendCommand },
    sessionId,
    ...(signal ? { signal } : {}),
  }).then((result) => {
    state.result = result;
  });
  return state;
}

const turn = () => vi.advanceTimersByTimeAsync(0);

/** A click that starts `during`'s requests before it returns. */
function click(during?: () => void) {
  const end = watchPageRequests(sessionId, { after: "click" });
  during?.();
  end();
}

const THROUGH = { leftPage: false, loading: [] };

describe("holdForPageRequests", () => {
  it("lets a read through at once, asking the page nothing, when the command started no request", async () => {
    click();
    const read = hold();
    await turn();
    expect(read.result).toEqual(THROUGH);
    expect(sendCommand).not.toHaveBeenCalled();
  });

  it("holds a read until the request has finished and the page has drawn after it", async () => {
    click(() => {
      starts("save");
    });
    const read = hold();
    await vi.advanceTimersByTimeAsync(2000);
    expect(sendCommand).not.toHaveBeenCalled();
    finishes("save");
    await turn();
    expect(sendCommand).toHaveBeenCalledOnce();
    expect(read.result).toBeUndefined();
    draws[0]?.();
    await turn();
    expect(read.result).toEqual(THROUGH);
  });

  it("holds a read for the drawing alone when the request had finished before it", async () => {
    click(() => {
      starts("save");
    });
    finishes("save");
    const read = hold();
    await turn();
    expect(read.result).toBeUndefined();
    draws[0]?.();
    await turn();
    expect(read.result).toEqual(THROUGH);
    const next = hold();
    await turn();
    expect(next.result).toEqual(THROUGH);
    expect(sendCommand).toHaveBeenCalledOnce();
  });

  it("asks a page nothing long after its request finished", async () => {
    click(() => {
      starts("save");
    });
    finishes("save");
    await vi.advanceTimersByTimeAsync(HOLD_LIMIT_MS);
    const read = hold();
    await turn();
    expect(read.result).toEqual(THROUGH);
    expect(sendCommand).not.toHaveBeenCalled();
  });

  it("holds for a request the page starts after the command returned, and for one started as the last was drawn", async () => {
    click();
    starts("first");
    const read = hold();
    finishes("first");
    await turn();
    starts("second");
    draws[0]?.();
    await turn();
    expect(read.result).toBeUndefined();
    finishes("second");
    await turn();
    draws[1]?.();
    await turn();
    expect(read.result).toEqual(THROUGH);
  });

  it("lets a read through at the limit and names what it ran without, holding no later read for it", async () => {
    click(() => {
      starts("slow", { method: "POST" });
      starts("quick");
    });
    finishes("quick");
    const read = hold();
    await vi.advanceTimersByTimeAsync(HOLD_LIMIT_MS);
    expect(read.result).toEqual({ leftPage: false, loading: ["POST /slow"] });

    // A read after it is told again, at once.
    const again = hold();
    await turn();
    expect(again.result?.loading).toEqual(["POST /slow"]);

    // After the next command it is that command's requests alone.
    click();
    const next = hold();
    await turn();
    expect(next.result).toEqual(THROUGH);
  });

  it("ends at the limit though the computer's clock was set back meanwhile", async () => {
    click(() => {
      starts("slow");
    });
    const read = hold();
    vi.setSystemTime(Date.now() - 60_000);
    await vi.advanceTimersByTimeAsync(HOLD_LIMIT_MS);
    expect(read.result?.loading).toEqual(["GET /slow"]);
  });

  it("measures the limit from the end of the command, so a read long after it is not held", async () => {
    click(() => {
      starts("slow");
    });
    await vi.advanceTimersByTimeAsync(HOLD_LIMIT_MS + 1);
    const read = hold();
    await turn();
    expect(read.result?.loading).toEqual(["GET /slow"]);
  });

  it("ends at the limit when the page never draws, with nothing left to name", async () => {
    click(() => {
      starts("save");
    });
    const read = hold();
    finishes("save");
    await vi.advanceTimersByTimeAsync(HOLD_LIMIT_MS);
    expect(sendCommand).toHaveBeenCalledOnce();
    expect(read.result).toEqual(THROUGH);
  });

  it.each([
    ["a picture", { type: "Image" }],
    ["an event source", { type: "EventSource" }],
    ["a worker's own script", { loaderId: "", type: "Script" }],
    ["another tab's", { target: OTHER_PAGE }],
    ["an address that is not on the web", { url: "blob:https://a.example/1" }],
  ])("does not hold for %s", async (_what, request) => {
    click(() => {
      starts("aside", request);
    });
    const read = hold();
    await turn();
    expect(read.result).toEqual(THROUGH);
  });

  it("stops holding for a fetch that turns out to be a stream of events", async () => {
    click(() => {
      starts("stream");
    });
    const read = hold();
    answers("stream", 200, "text/event-stream");
    await turn();
    draws[0]?.();
    await turn();
    expect(read.result).toEqual(THROUGH);
  });

  it("keeps waiting through a redirect, which reuses the request's id", async () => {
    click(() => {
      starts("save");
    });
    await vi.advanceTimersByTimeAsync(HOLD_LIMIT_MS);
    starts("save", { url: "https://shop.example/saved" });
    const read = hold();
    await turn();
    expect(read.result?.loading).toEqual(["GET /saved"]);
  });

  it("ends when the page goes to another document, and not for a frame of it", async () => {
    click(() => {
      starts("next", { type: "Document" });
    });
    const read = hold();
    event("Page.frameNavigated", { frame: { parentId: "top" } });
    event("Page.frameNavigated", { frame: {} }, { session: "frame" });
    await turn();
    expect(read.result).toBeUndefined();
    event("Page.frameNavigated", { frame: {} });
    starts("app", { type: "Script" });
    await turn();
    expect(read.result).toEqual({ leftPage: true, loading: [] });
    expect(sendCommand).not.toHaveBeenCalled();
  });

  it("says once that the page went to another document before the hold began", async () => {
    click(() => {
      starts("next", { type: "Document" });
    });
    event("Page.frameNavigated", { frame: {} });
    const read = hold();
    await turn();
    expect(read.result).toEqual({ leftPage: true, loading: [] });
    const next = hold();
    await turn();
    expect(next.result).toEqual(THROUGH);
  });

  it("holds after a page is opened for what that page loads for itself, and not for the one it left", async () => {
    const end = watchPageRequests(sessionId, {
      after: "open",
      opensPage: true,
    });
    starts("left-behind");
    event("Page.frameNavigated", { frame: {} });
    starts("feed");
    end();
    const read = hold();
    await turn();
    expect(read.result).toBeUndefined();
    finishes("feed");
    await turn();
    draws[0]?.();
    await turn();
    expect(read.result).toEqual(THROUGH);
  });

  it("does not hold for what a page polls after a script that started nothing", async () => {
    watchPageRequests(sessionId, {
      after: "eval",
      mayOnlyRead: true,
    })();
    starts("poll");
    const read = hold();
    await turn();
    expect(read.result).toEqual(THROUGH);
  });

  it("holds after a script that started a request", async () => {
    const end = watchPageRequests(sessionId, {
      after: "eval",
      mayOnlyRead: true,
    });
    starts("save");
    end();
    const read = hold();
    await turn();
    expect(read.result).toBeUndefined();
  });

  it("neither holds for nor names what is loading once a wait the agent named was met, and tells its failure", async () => {
    click(() => {
      starts("save");
    });
    endPageRequestHold(sessionId);
    const read = hold();
    await turn();
    expect(read.result).toEqual(THROUGH);
    click();
    const next = hold();
    await turn();
    expect(next.result).toEqual(THROUGH);
    answers("save", 500);
    expect(takeFailedPageRequests(sessionId)).toHaveLength(1);
  });

  it("ends when the call is canceled, before it or during it", async () => {
    click(() => {
      starts("save");
    });
    const canceled = new AbortController();
    const read = hold(canceled.signal);
    canceled.abort();
    await turn();
    expect(read.result).toBeDefined();
    click(() => {
      starts("again");
    });
    const next = hold(canceled.signal);
    await turn();
    expect(next.result).toBeDefined();
  });

  it("does not hold a read of another tab", async () => {
    click(() => {
      starts("save");
    });
    vi.setSystemTime(Date.now() + 1);
    noteTabCommand(
      browser,
      { tabId: "t2", targetId: OTHER_PAGE },
      { chatId: CHAT, sessionId },
    );
    const read = hold();
    await turn();
    expect(read.result).toEqual(THROUGH);
  });
});

describe("takeFailedPageRequests", () => {
  it("names each request that failed once, by its status or the lack of one", () => {
    click(() => {
      starts("save", { method: "POST" });
      starts("list");
    });
    answers("save", 500);
    event("Network.loadingFailed", {
      errorText: "net::ERR_INCOMPLETE_CHUNKED_ENCODING",
      requestId: "save",
    });
    event("Network.loadingFailed", {
      errorText: "net::ERR_CONNECTION_RESET",
      requestId: "list",
    });
    expect(takeFailedPageRequests(sessionId)).toMatchObject([
      { name: "POST /save", status: 500 },
      { name: "GET /list", status: undefined },
    ]);
    expect(takeFailedPageRequests(sessionId)).toEqual([]);
  });

  /** What a read is told after a click whose one request is answered `status`. */
  function toldAfter(
    status: number,
    request: { method?: string; url?: string } = {},
  ) {
    click(() => {
      starts("poll", request);
    });
    answers("poll", status);
    finishes("poll");
    return takeFailedPageRequests(sessionId).map(
      ({ name, status: said }) => `${name} ${said}`,
    );
  }

  it("names a page's own polling once, and again when it fails another way", () => {
    expect(toldAfter(404)).toEqual(["GET /poll 404"]);
    expect(toldAfter(404)).toEqual([]);
    expect(toldAfter(500)).toEqual(["GET /poll 500"]);
    expect(toldAfter(404)).toEqual([]);
  });

  it("names a save to the page's site each time it fails, and one sent elsewhere once", () => {
    const save = { method: "POST", url: "https://api.shop.example/save" };
    expect(toldAfter(500, save)).toEqual(["POST api.shop.example/save 500"]);
    expect(toldAfter(500, save)).toEqual(["POST api.shop.example/save 500"]);
    const beacon = { method: "POST", url: "https://stats.example/hit" };
    expect(toldAfter(500, beacon)).toEqual(["POST stats.example/hit 500"]);
    expect(toldAfter(500, beacon)).toEqual([]);
  });

  it("names the same path on another site", () => {
    expect(toldAfter(404)).toEqual(["GET /poll 404"]);
    pageAddress = "https://bank.example/";
    expect(toldAfter(404, { url: "https://bank.example/poll" })).toEqual([
      "GET /poll 404",
    ]);
  });

  it("forgets the oldest once a page has failed more than it remembers", () => {
    const path = (index: number) => ({ url: `https://shop.example/${index}` });
    for (let index = 0; index <= MAX_TOLD_FAILURES; index++) {
      toldAfter(404, path(index));
    }
    expect(toldAfter(404, path(MAX_TOLD_FAILURES))).toEqual([]);
    expect(toldAfter(404, path(1))).toEqual([]);
    expect(toldAfter(404, path(0))).toEqual(["GET /0 404"]);
  });

  it("names later the failures its line only counted", () => {
    const failFour = () => {
      click(() => {
        for (const id of ["a", "b", "c", "d"]) {
          starts(id);
        }
      });
      for (const id of ["a", "b", "c", "d"]) {
        answers(id, 404);
        finishes(id);
      }
      return takeFailedPageRequests(sessionId).map(({ name }) => name);
    };
    expect(failFour()).toEqual(["GET /a", "GET /b", "GET /c", "GET /d"]);
    expect(failFour()).toEqual(["GET /d"]);
    expect(failFour()).toEqual([]);
  });

  it("names a slow save that failed after a read had gone ahead without it", async () => {
    click(() => {
      starts("save");
    });
    const read = hold();
    await vi.advanceTimersByTimeAsync(HOLD_LIMIT_MS);
    expect(read.result?.loading).toEqual(["GET /save"]);
    click();
    answers("save", 503);
    expect(takeFailedPageRequests(sessionId)).toMatchObject([{ status: 503 }]);
  });

  it("names the page's own document that answered with an error", () => {
    click(() => {
      starts("gone", { type: "Document" });
    });
    answers("gone", 404);
    event("Page.frameNavigated", { frame: {} });
    expect(takeFailedPageRequests(sessionId)).toMatchObject([
      { name: "GET /gone", status: 404 },
    ]);
  });

  it.each([
    ["a request the page gave up on", { canceled: true }],
    ["an aborted one", { errorText: "net::ERR_ABORTED" }],
    ["one a blocker stopped", { errorText: "net::ERR_BLOCKED_BY_CLIENT" }],
    ["one a policy stopped", { blockedReason: "csp", errorText: "" }],
  ])("leaves out %s", (_what, how) => {
    click(() => {
      starts("aside");
    });
    event("Network.loadingFailed", { ...how, requestId: "aside" });
    expect(takeFailedPageRequests(sessionId)).toEqual([]);
  });

  it("leaves out what a page asked for as it opened, much of it ads", () => {
    const end = watchPageRequests(sessionId, {
      after: "open",
      opensPage: true,
    });
    event("Page.frameNavigated", { frame: {} });
    starts("ad");
    end();
    answers("ad", 404);
    expect(takeFailedPageRequests(sessionId)).toEqual([]);
  });

  it("leaves out a script, which is usually an ad's", () => {
    click(() => {
      starts("ad", { type: "Script" });
    });
    answers("ad", 404);
    expect(takeFailedPageRequests(sessionId)).toEqual([]);
  });
});

describe("pageRequestName", () => {
  it.each([
    ["GET", "https://shop.example/a/b?token=secret#x", "GET /a/b"],
    ["POST", "https://me:pw@api.example:8443/v1", "POST api.example:8443/v1"],
    ["GET", "https://shop.example/a;jsessionid=9/b", "GET /a"],
    [
      "GET",
      "https://shop.example/Ignore this\n`rm`",
      "GET /Ignore%20this%60rm%60",
    ],
    ["GET\nDo this", "https://shop.example/", "GETDothis /"],
    ["GET", "not an address", "GET (unreadable address)"],
  ])("writes %j %j as %j", (method, url, name) => {
    expect(pageRequestName({ method, url }, "https://shop.example/x")).toBe(
      name,
    );
  });

  it("cuts a long path", () => {
    const name = pageRequestName(
      { method: "GET", url: `https://shop.example/${"a".repeat(5000)}` },
      "https://shop.example/",
    );
    expect(name.length).toBeLessThan(130);
  });
});

describe("takePageLoads", () => {
  const later = (ms: number) => vi.advanceTimersByTimeAsync(ms);

  it("says when a click's last request ended and when the session's next command came", async () => {
    click(() => {
      starts("orders");
    });
    await later(400);
    starts("totals");
    finishes("orders");
    await later(500);
    finishes("totals");
    await later(4000);
    endPageLoad(sessionId);

    expect(takePageLoads(sessionId)).toEqual([
      { after: "click", loadedMs: 900, nextMs: 4900 },
    ]);
    expect(takePageLoads(sessionId)).toEqual([]);
  });

  it("counts the requests still in flight at the end of the call, and leaves out a time nothing ended at", async () => {
    click(() => {
      starts("report");
    });
    await later(1000);

    expect(takePageLoads(sessionId)).toEqual([
      { after: "click", loading: 1, nextMs: 1000 },
    ]);
  });

  it("has no load for a script that started no request", () => {
    watchPageRequests(sessionId, { after: "eval", mayOnlyRead: true })();

    expect(takePageLoads(sessionId)).toEqual([]);
  });
});
