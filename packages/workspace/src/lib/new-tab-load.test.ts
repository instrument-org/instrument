import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { StoreId } from "../schemas/store-id";
import { eventsOf } from "../test/helpers/browser-events";
import { browserTargetOf, type BrowserConfig } from "../types";
import {
  createMainFrameLoadGate,
  loadInNewTab,
  NAVIGATE_HOLD_CAP_MS,
  onFirstAddress,
} from "./new-tab-load";

const URL_AT = "https://example.com/";

/** Drain pending microtasks. */
async function flush(): Promise<void> {
  for (let i = 0; i < 8; i++) {
    await Promise.resolve();
  }
}

function frameNavigated(id: string, parentId?: string, url = URL_AT) {
  return {
    frame: { id, ...(parentId === undefined ? {} : { parentId }), url },
    type: "Navigation",
  };
}

/** Attach a resolution flag to a promise. */
function track(p: Promise<unknown>): () => boolean {
  let done = false;
  void p.then(() => {
    done = true;
  });
  return () => done;
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("createMainFrameLoadGate", () => {
  it("resolves when the main frame stops loading", async () => {
    const gate = createMainFrameLoadGate();
    gate.observe("Page.frameNavigated", frameNavigated("main"));
    const done = track(gate.nextMainFrameLoad(20_000).promise);
    await flush();
    expect(done()).toBe(false);

    gate.observe("Page.frameStoppedLoading", { frameId: "main" });
    await flush();
    expect(done()).toBe(true);
  });

  it("ignores an iframe stopping, including one still finishing the prior page", async () => {
    const gate = createMainFrameLoadGate();
    gate.observe("Page.frameNavigated", frameNavigated("main"));
    gate.observe("Page.frameNavigated", frameNavigated("ad", "main"));
    const done = track(gate.nextMainFrameLoad(20_000).promise);

    gate.observe("Page.frameStoppedLoading", { frameId: "ad" });
    await flush();
    expect(done()).toBe(false);

    gate.observe("Page.frameStoppedLoading", { frameId: "main" });
    await flush();
    expect(done()).toBe(true);
  });

  it("releases at the cap when the main frame never stops", async () => {
    const gate = createMainFrameLoadGate();
    gate.observe("Page.frameNavigated", frameNavigated("main"));
    const done = track(gate.nextMainFrameLoad(20_000).promise);

    await vi.advanceTimersByTimeAsync(19_999);
    expect(done()).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(done()).toBe(true);
  });

  it("cancel releases at once and clears the cap timer", async () => {
    const gate = createMainFrameLoadGate();
    gate.observe("Page.frameNavigated", frameNavigated("main"));
    const held = gate.nextMainFrameLoad(20_000);
    const done = track(held.promise);

    held.cancel();
    await flush();
    expect(done()).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("waits for the main frame's load after a fresh navigation resets it", async () => {
    const gate = createMainFrameLoadGate();
    gate.observe("Page.frameNavigated", frameNavigated("main"));
    const first = track(gate.nextMainFrameLoad(20_000).promise);
    gate.observe("Page.frameStoppedLoading", { frameId: "main" });
    await flush();
    expect(first()).toBe(true);

    const second = track(gate.nextMainFrameLoad(20_000).promise);
    await flush();
    expect(second()).toBe(false);
    gate.observe("Page.frameStoppedLoading", { frameId: "main" });
    await flush();
    expect(second()).toBe(true);
  });
});

/** A page just made, whose first navigation the browser answers with `navigated`. */
function newTab(navigated: () => Promise<unknown>) {
  const targetId = browserTargetOf(StoreId.newTabId());
  const hears = { detach: () => {}, event: (_: string, __: unknown) => {} };
  const stopped = vi.fn();
  const browser = {
    events: eventsOf((_target, onDetach, onEvent) => {
      hears.detach = onDetach;
      hears.event = onEvent;
      return stopped;
    }),
    sendCommand: ((_target: unknown, method: string) =>
      method === "Page.navigate"
        ? navigated()
        : // The command's answer goes by its method, which nothing here reads.
          Promise.resolve({})) as BrowserConfig["sendCommand"],
  };
  return { browser, hears, stopped, targetId };
}

describe("a new page sent to its first address", () => {
  it("is loaded once its main frame is, or once its guest goes", async () => {
    for (const ends of ["loads", "goes"] as const) {
      const { browser, hears, stopped, targetId } = newTab(() =>
        Promise.resolve({ loaderId: "loader" }),
      );
      const load = loadInNewTab(browser, targetId, URL_AT);
      const done = track(load);
      await flush();
      hears.event("Page.frameNavigated", frameNavigated("main"));
      await vi.advanceTimersByTimeAsync(NAVIGATE_HOLD_CAP_MS - 1);
      expect(done()).toBe(false);
      if (ends === "goes") {
        hears.detach();
      } else {
        hears.event("Page.frameStoppedLoading", { frameId: "main" });
      }
      await vi.advanceTimersByTimeAsync(0);

      expect(done()).toBe(true);
      await expect(load).resolves.toEqual({ loaded: true });
      expect(stopped).toHaveBeenCalled();
    }
  });

  it.each([
    {
      answered: { errorText: "net::ERR_ABORTED", isDownload: true },
      came: { isDownload: true, stayedBlank: "net::ERR_ABORTED" },
      names: "a file is a download",
    },
    {
      answered: { errorText: "net::ERR_ABORTED" },
      came: { isDownload: false, stayedBlank: "net::ERR_ABORTED" },
      names: "one that answers with nothing leaves it blank",
    },
    {
      answered: { errorText: "net::ERR_CONNECTION_REFUSED" },
      came: { loaded: true },
      names: "one it could not reach has the page that says so",
    },
  ])("at $names", async ({ answered, came }) => {
    const { browser, targetId } = newTab(() => Promise.resolve(answered));

    await expect(loadInNewTab(browser, targetId, URL_AT)).resolves.toEqual(
      came,
    );
  });

  it("is refused where the browser will not take the address", async () => {
    const { browser, targetId } = newTab(() =>
      Promise.reject(new Error("Cannot navigate to invalid URL")),
    );

    await expect(loadInNewTab(browser, targetId, "nonsense")).resolves.toEqual({
      refused: "Cannot navigate to invalid URL",
    });
  });
});

it("hears a blank page's main frame go to its first address, once", async () => {
  const { browser, hears, targetId } = newTab(() => Promise.resolve({}));
  const went = vi.fn();
  onFirstAddress(browser, targetId, went);
  await flush();
  const goes = async (...frame: Parameters<typeof frameNavigated>) => {
    hears.event("Page.frameNavigated", frameNavigated(...frame));
    await vi.advanceTimersByTimeAsync(0);
  };

  await goes("main", undefined, "about:blank");
  await goes("ad", "main");
  expect(went).not.toHaveBeenCalled();
  await goes("main");
  await goes("main");
  expect(went).toHaveBeenCalledOnce();
});
