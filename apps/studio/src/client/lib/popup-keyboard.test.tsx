import { type PopupEvent, type PopupState } from "@/shared/browser";
import { browserTargetOf, StoreId } from "@instrument-org/workspace/client";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  it,
  vi,
} from "vitest";

import {
  getGuestElement,
  initBrowserPool,
  setPaintHost,
  showOverSlot,
} from "./browser-pool";
import { pageHoldingKeyboard, takeKeyboardOnArrival } from "./page-keyboard";

const popup = browserTargetOf(StoreId.newTabId());
const slot = Symbol("the tab's slot");
const bounds = { height: 600, width: 800, x: 200, y: 80 };

const main = vi.hoisted(() => ({
  /** Has main close the popup. */
  closePopup: (): void => undefined,
  moveKeyboard: vi.fn(() => Promise.resolve()),
  syncFocus: vi.fn(() => Promise.resolve()),
  /** Sends the window what the popup's page did. */
  tell: (_event: unknown): void => undefined,
}));

vi.mock("@/client/lib/capture-exception", () => ({
  captureException: vi.fn(),
}));
vi.mock("@/client/rpc/client", async () => {
  const state: PopupState = {
    canGoBack: false,
    canGoForward: false,
    favicons: [],
    loading: false,
    title: "Sign in",
    url: "https://accounts.example/",
    webContentsId: 7,
    zoom: 1,
  };
  const quiet = { call: () => Promise.resolve(new ReadableStream()) };
  const done = { call: () => Promise.resolve() };
  return {
    rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({
      browser: {
        events: {
          pagePressed: quiet,
          pageTyped: quiet,
          popupChanged: {
            call: () =>
              Promise.resolve(
                new ReadableStream({
                  start: (stream) => {
                    main.tell = (event) => {
                      stream.enqueue({ event, state, targetId: popup });
                    };
                  },
                }),
              ),
          },
          restoreHostFocus: quiet,
          setGuestSurface: quiet,
        },
        live: {
          targets: {
            call: () =>
              Promise.resolve(
                new ReadableStream({
                  start: (stream) => {
                    stream.enqueue([
                      { asleep: false, attached: true, id: popup, popup: true },
                    ]);
                    main.closePopup = () => {
                      stream.enqueue([]);
                    };
                  },
                }),
              ),
          },
        },
        popup: {
          moveKeyboard: { call: main.moveKeyboard },
          place: done,
          state: { call: () => Promise.resolve(state) },
        },
        syncFocus: { call: main.syncFocus },
        syncGuestShown: done,
        syncHostFocus: done,
        syncRasterBudget: done,
        syncWindowInView: done,
      },
      window: { noteWakeOnlyAreas: done },
    }),
  };
});

let stop: () => void;
let field: HTMLInputElement;
const element = () => {
  const found = getGuestElement(popup);
  if (!found) {
    throw new Error("The popup was not adopted.");
  }
  return found;
};
const tell = async (event: PopupEvent) => {
  main.tell(event);
  await new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
};
const taken = (asked: boolean) => tell({ detail: { asked }, name: "focus" });

beforeAll(async () => {
  // jsdom draws nothing and has no checkVisibility, so every element counts
  // as shown.
  Element.prototype.checkVisibility = () => true;
  stop = initBrowserPool();
  await vi.waitFor(() => {
    expect(getGuestElement(popup)).not.toBeNull();
  });
});
afterAll(async () => {
  // Its element was just focused, and the timer that settles the keyboard
  // after that goes with the popup; left running, it finds no document.
  main.closePopup();
  await vi.waitFor(() => {
    expect(getGuestElement(popup)).toBeNull();
  });
  stop();
  // @ts-expect-error jsdom's own prototype has none.
  delete Element.prototype.checkVisibility;
});
beforeEach(() => {
  field = document.createElement("input");
  document.body.append(field);
});
afterEach(async () => {
  await tell({ detail: {}, name: "blur" });
  element().blur();
  setPaintHost(popup, slot);
  field.remove();
});

it("goes to a popup opened in front of the person as its slot shows it", async () => {
  vi.spyOn(document, "hasFocus").mockReturnValue(true);
  takeKeyboardOnArrival(popup);
  await Promise.resolve();
  expect(main.moveKeyboard).not.toHaveBeenCalled();
  showOverSlot(popup, bounds, slot);
  await Promise.resolve();
  expect(document.activeElement).toBe(element());
  expect(main.moveKeyboard).toHaveBeenCalledWith({
    intoPage: true,
    targetId: popup,
  });
});

it("leaves the page for a field the window focuses, which the document fires nothing for", async () => {
  showOverSlot(popup, bounds, slot);
  await taken(true);
  main.moveKeyboard.mockClear();
  field.focus();
  await Promise.resolve();
  expect(main.moveKeyboard).toHaveBeenCalledWith({
    intoPage: false,
    targetId: popup,
  });
  expect(document.activeElement).toBe(field);
});

it("is the page's once a press in it takes it, and main hears", async () => {
  showOverSlot(popup, bounds, slot);
  field.focus();
  await taken(false);
  expect(pageHoldingKeyboard()).toBe(popup);
  expect(main.syncFocus).toHaveBeenLastCalledWith(
    expect.objectContaining({ focused: true, targetId: popup }),
  );
  await tell({ detail: {}, name: "blur" });
  expect(main.syncFocus).toHaveBeenLastCalledWith({
    focused: false,
    targetId: popup,
  });
});

it("stays in a field the window focused before main answered", async () => {
  vi.spyOn(document, "hasFocus").mockReturnValue(true);
  showOverSlot(popup, bounds, slot);
  element().focus();
  field.focus();
  await taken(true);
  expect(document.activeElement).toBe(field);
  expect(main.moveKeyboard).toHaveBeenLastCalledWith({
    intoPage: false,
    targetId: popup,
  });
});

it("goes back to the window as the popup's tab leaves the screen", async () => {
  showOverSlot(popup, bounds, slot);
  await taken(false);
  setPaintHost(popup, slot);
  await Promise.resolve();
  await Promise.resolve();
  expect(document.activeElement).not.toBe(element());
  expect(main.moveKeyboard).toHaveBeenLastCalledWith({
    intoPage: false,
    targetId: popup,
  });
});
