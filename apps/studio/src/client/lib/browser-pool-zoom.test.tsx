import { WINDOW_LAYERS } from "@/client/lib/window-layers";
import { type BrowserGuestTarget } from "@/shared/browser";
import { AGENT_PAGE_LAYOUT_WIDTH } from "@instrument-org/shared";
import {
  type BrowserTargetId,
  browserTargetOf,
  StoreId,
} from "@instrument-org/workspace/client";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";

import {
  getGuest,
  initBrowserPool,
  setPagePanes,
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

// What main says the window's targets are, which a test sends.
const main = vi.hoisted(() => {
  let wake: ((targets: unknown[]) => void) | null = null;
  let reconciled = () => {};
  return {
    isListening: () => wake !== null,
    /** Resolves once the pool has brought itself in line and asks for more. */
    say: (targets: unknown[]) =>
      new Promise<void>((resolve) => {
        reconciled = resolve;
        wake?.(targets);
        wake = null;
      }),
    // Each zoom the agent's side gave a guest alone.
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

const page = browserTargetOf(StoreId.newTabId());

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

/** A slot narrower than the desktop width, asking for it, as an agent's page tab is. */
const showNarrow = () => {
  showOverSlot(
    page,
    { height: 800, width: 500, x: 700, y: 80 },
    Symbol("pane"),
    null,
    WINDOW_LAYERS.page,
    undefined,
    undefined,
    AGENT_PAGE_LAYOUT_WIDTH,
  );
};

/** The page's guest put away and mounted again, as a discard and its return do. */
const putAwayAndBack = async (webContentsId: number) => {
  await main.say([]);
  await main.say([target(page)]);
  comeUp(page, webContentsId);
};

let stop: () => void;
beforeAll(async () => {
  stop = initBrowserPool();
  await vi.waitFor(
    () => {
      expect(main.isListening()).toBe(true);
    },
    { interval: 1 },
  );
  await main.say([target(page)]);
  comeUp(page, 1);
});
afterAll(() => {
  stop();
});
beforeEach(() => {
  main.zoomGuestAlone.mockClear();
});

it("leaves an agent's page at the person's zoom when its tab's guest comes back", async () => {
  setPagePanes(new Map([[page, "group:0"]]));
  showNarrow();
  expect(main.zoomGuestAlone.mock.lastCall?.[0].factor).toBeLessThan(1);
  getGuest(page)?.setZoom(1);
  main.zoomGuestAlone.mockClear();

  await putAwayAndBack(2);
  showNarrow();

  expect(main.zoomGuestAlone).not.toHaveBeenCalled();
});

it("zooms the page out afresh once its tab has left the window", async () => {
  setPagePanes(new Map());
  await putAwayAndBack(3);
  setPagePanes(new Map([[page, "group:0"]]));

  showNarrow();

  expect(main.zoomGuestAlone.mock.lastCall?.[0].factor).toBeLessThan(1);
});
