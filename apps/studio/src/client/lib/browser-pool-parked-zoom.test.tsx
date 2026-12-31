import { WINDOW_LAYERS } from "@/client/lib/window-layers";
import { type BrowserGuestTarget } from "@/shared/browser";
import { AGENT_PAGE_LAYOUT_WIDTH } from "@instrument-org/shared";
import {
  type BrowserTargetId,
  browserTargetOf,
  StoreId,
} from "@instrument-org/workspace/client";
import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";

import {
  getGuestElement,
  initBrowserPool,
  setPagePanes,
  setPaintHost,
  showOverSlot,
} from "./browser-pool";

// A stream that stays open without ever yielding, as the pool's event
// subscriptions are while nothing happens.
async function* quiet(signal?: AbortSignal) {
  await new Promise((resolve) => {
    signal?.addEventListener("abort", resolve);
  });
  yield* [];
}

const main = vi.hoisted(() => {
  let wake: ((targets: unknown[]) => void) | null = null;
  let reconciled = () => {};
  let zoomOut: ((value: { targetId: string }) => void) | null = null;
  return {
    isListening: () => wake !== null && zoomOut !== null,
    /** Resolves once the pool has brought itself in line and asks for more. */
    say: (targets: unknown[]) =>
      new Promise<void>((resolve) => {
        reconciled = resolve;
        wake?.(targets);
        wake = null;
      }),
    /** Main asking the window to zoom a page out for an agent. */
    zoomOutForAgent: (targetId: string) => {
      zoomOut?.({ targetId });
    },
    zoomOuts: async function* (signal?: AbortSignal) {
      while (!signal?.aborted) {
        yield await new Promise<{ targetId: string }>((resolve) => {
          zoomOut = resolve;
        });
      }
    },
    rejoinSiteZoom: vi.fn((_input: { targetId: string }) => Promise.resolve()),
    zoomGuestAlone: vi.fn((_input: { factor: number; targetId: string }) =>
      Promise.resolve(),
    ),
    wait: () => {
      reconciled();
      return new Promise<unknown[]>((resolve) => {
        wake = resolve;
      });
    },
  };
});

vi.mock("@/client/lib/page-zoom", () => ({
  inPage: (length: number) => `${length}px`,
  pageZoom: () => 1,
}));
vi.mock("@/client/lib/browser-host", () => ({ WINDOW_BROWSER_HOST: "main" }));
vi.mock("@/client/lib/capture-exception", () => ({
  captureException: vi.fn(),
}));
vi.mock("@/client/rpc/client", async () => {
  const stream = {
    call: (_input: unknown, options?: { signal?: AbortSignal }) =>
      Promise.resolve(quiet(options?.signal)),
  };
  const done = { call: () => Promise.resolve() };
  return {
    rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({
      browser: {
        events: {
          pagePressed: stream,
          pageTyped: stream,
          restoreHostFocus: stream,
          setGuestSurface: stream,
          zoomOutForAgent: {
            call: (_input: unknown, options?: { signal?: AbortSignal }) =>
              Promise.resolve(main.zoomOuts(options?.signal)),
          },
        },
        live: {
          targets: {
            call: (_input: unknown, options?: { signal?: AbortSignal }) =>
              Promise.resolve(
                (async function* () {
                  while (!options?.signal?.aborted) {
                    yield await main.wait();
                  }
                })(),
              ),
          },
        },
        rejoinSiteZoom: { call: main.rejoinSiteZoom },
        returnsKeyboard: { call: () => Promise.resolve(false) },
        zoomGuest: done,
        zoomGuestAlone: { call: main.zoomGuestAlone },
        syncFocus: done,
        syncGuestShown: done,
        syncGuestSurface: done,
        syncHostFocus: done,
        syncRasterBudget: done,
        syncWindowInView: done,
      },
    }),
  };
});

const target = (id: BrowserTargetId): BrowserGuestTarget => ({
  asleep: false,
  attached: true,
  generation: 1,
  id,
  navigated: true,
  popup: false,
});

/** A guest up as Electron brings one up: ready, then its page loaded. */
const comeUp = (id: BrowserTargetId, webContentsId: number) => {
  const guest = [...document.querySelectorAll("webview")].find((each) =>
    each.getAttribute("partition")?.includes(id),
  );
  if (!guest) {
    throw new Error("no guest mounted");
  }
  Object.assign(guest, {
    getWebContentsId: () => webContentsId,
    getZoomFactor: () => 1,
  });
  guest.dispatchEvent(new Event("dom-ready"));
  guest.dispatchEvent(new Event("did-stop-loading"));
};

const PANE = "group:0";
const pages: BrowserTargetId[] = [];
let nextContents = 1;

/** A new page whose tab stands in a pane last shown `width` wide, parked. */
const parkedPage = async (width: number) => {
  const page = browserTargetOf(StoreId.newTabId());
  pages.push(page);
  await main.say(pages.map(target));
  comeUp(page, nextContents++);
  setPagePanes(new Map(pages.map((each) => [each, PANE])));
  // Its pane shows the first page at that width, which sets the pane's size.
  const [first = page] = pages;
  const owner = Symbol("pane");
  showOverSlot(first, { height: 700, width, x: 0, y: 0 }, owner);
  setPaintHost(first, owner);
  // Parked pages follow the pane's size once it has settled.
  await vi.waitFor(() => {
    expect(getGuestElement(page)?.style.width).toBe(`${width}px`);
  });
  return page;
};

/** The person bringing the page up in its pane at `width`, then putting it away. */
const showThenPark = (
  page: BrowserTargetId,
  width: number,
  layoutWidth?: number,
) => {
  const owner = Symbol("pane");
  showOverSlot(
    page,
    { height: 700, width, x: 0, y: 0 },
    owner,
    null,
    WINDOW_LAYERS.page,
    undefined,
    undefined,
    layoutWidth,
  );
  setPaintHost(page, owner);
};

const lastZoomOf = (page: BrowserTargetId) =>
  main.zoomGuestAlone.mock.calls
    .filter(([input]) => input.targetId === page)
    .at(-1)?.[0].factor;

let stop: () => void;
beforeAll(async () => {
  stop = initBrowserPool();
  await vi.waitFor(
    () => {
      expect(main.isListening()).toBe(true);
    },
    { interval: 1 },
  );
  // The first page, whose showing gives the pane its size for the rest.
  await parkedPage(800);
});
afterAll(() => {
  stop();
});
afterEach(() => {
  vi.useRealTimers();
});

const zoomOut = async (page: BrowserTargetId) => {
  main.zoomOutForAgent(page);
  await vi.waitFor(() => {
    expect(lastZoomOf(page)).toBeDefined();
  });
};

it("zooms a parked page out to the desktop width at its pane's size, and keeps it until someone has seen it", async () => {
  const page = await parkedPage(800);
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });

  await zoomOut(page);
  expect(getGuestElement(page)?.style.width).toBe("800px");
  expect(800 / lastZoomOf(page)!).toBeGreaterThanOrEqual(
    AGENT_PAGE_LAYOUT_WIDTH,
  );
  // A slot letting go of it, as one that never showed it does.
  setPaintHost(page, Symbol("elsewhere"));
  vi.advanceTimersByTime(60_000);

  expect(main.rejoinSiteZoom).not.toHaveBeenCalledWith({ targetId: page });
});

it("puts a page the person opened back on its site's zoom once it has been seen and put away", async () => {
  const page = await parkedPage(800);
  await zoomOut(page);
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });

  showThenPark(page, 800);
  vi.advanceTimersByTime(60_000);

  expect(main.rejoinSiteZoom).toHaveBeenCalledWith({ targetId: page });
});

it("keeps a page an agent opened at the desktop width once its slot has shown it", async () => {
  const page = await parkedPage(800);
  await zoomOut(page);
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });

  showThenPark(page, 800, AGENT_PAGE_LAYOUT_WIDTH);
  vi.advanceTimersByTime(60_000);

  expect(main.rejoinSiteZoom).not.toHaveBeenCalledWith({ targetId: page });
});

it("parks a page in a pane too narrow for the least zoom wide enough for it", async () => {
  const page = await parkedPage(400);

  await zoomOut(page);

  expect(getGuestElement(page)?.style.width).toBe("768px");
  expect(lastZoomOf(page)).toBe(0.75);
});
