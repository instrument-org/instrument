import { type BrowserGuestTarget } from "@/shared/browser";
import {
  type BrowserTargetId,
  browserTargetOf,
  StoreId,
} from "@instrument-org/workspace/client";
import { afterAll, beforeAll, expect, it, vi } from "vitest";

import { initBrowserPool, showOverSlot, takeSpareId } from "./browser-pool";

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
    spareTaken: vi.fn((_input: { targetId: string }) => Promise.resolve()),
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
        spareTaken: { call: main.spareTaken },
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
const spare = browserTargetOf(StoreId.newTabId());
const nextSpare = browserTargetOf(StoreId.newTabId());

const target = (
  id: BrowserTargetId,
  more: Partial<BrowserGuestTarget> = {},
): BrowserGuestTarget => ({
  asleep: false,
  attached: true,
  generation: 1,
  id,
  navigated: false,
  popup: false,
  ...more,
});

const guestOf = (id: BrowserTargetId) => {
  const guest = [...document.querySelectorAll("webview")].find((each) =>
    each.getAttribute("partition")?.includes(id),
  );
  if (!guest) {
    throw new Error("no guest mounted");
  }
  return guest;
};

/** Main's word of the targets, and the pool brought in line with it. */
const told = (targets: BrowserGuestTarget[]) => main.say(targets);

/** A guest up as Electron brings one up: ready, then its blank document loaded. */
const comeUp = (id: BrowserTargetId, webContentsId: number) => {
  const guest = guestOf(id);
  Object.assign(guest, { getWebContentsId: () => webContentsId });
  guest.dispatchEvent(new Event("dom-ready"));
  guest.dispatchEvent(new Event("did-stop-loading"));
};

const navigate = (id: BrowserTargetId, url: string) => {
  guestOf(id).dispatchEvent(Object.assign(new Event("did-navigate"), { url }));
};

const opacityOf = (id: BrowserTargetId) =>
  guestOf(id).parentElement?.style.opacity;

const bounds = { height: 800, width: 500, x: 700, y: 80 };

let stop: () => void;
beforeAll(async () => {
  stop = initBrowserPool();
  await vi.waitFor(
    () => {
      expect(main.isListening()).toBe(true);
    },
    { interval: 1 },
  );
});
afterAll(() => {
  stop();
});

it("gives no id while the window has no spare, though it has a page up", async () => {
  await told([target(page)]);
  comeUp(page, 1);

  expect(takeSpareId({ loads: true })).toBeUndefined();
});

it("gives the spare's id only once its guest is up, and once", async () => {
  await told([target(page), target(spare, { attached: false, spare: true })]);
  expect(takeSpareId({ loads: true })).toBeUndefined();
  comeUp(spare, 2);
  // Ready here, and main has yet to say its own side is.
  expect(takeSpareId({ loads: true })).toBeUndefined();
  await told([target(page), target(spare, { spare: true })]);

  expect(takeSpareId({ loads: true })).toBe(spare);
  expect(main.spareTaken.mock.calls).toEqual([[{ targetId: spare }]]);
  expect(takeSpareId({ loads: true })).toBeUndefined();
});

it("keeps a taken spare out of sight in its slot until its tab's page commits", () => {
  showOverSlot(spare, bounds, Symbol("pane"));
  expect(opacityOf(spare)).toBe("0.001");

  navigate(spare, "https://example.com/");

  expect(opacityOf(spare)).toBe("1");
});

it("stays taken while main still calls it a spare, and shows a tab opened at no address at once", async () => {
  await told([
    target(page),
    target(spare, { spare: true }),
    target(nextSpare, { spare: true }),
  ]);
  comeUp(nextSpare, 3);
  await told([target(page), target(spare), target(nextSpare, { spare: true })]);

  expect(takeSpareId({ loads: false })).toBe(nextSpare);
  showOverSlot(nextSpare, bounds, Symbol("pane"));
  expect(opacityOf(nextSpare)).toBe("1");
  expect(takeSpareId({ loads: false })).toBeUndefined();
});
