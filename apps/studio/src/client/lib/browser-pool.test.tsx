import {
  PAGE_DRAWN_CHANNEL,
  PAGE_EDGE_CHANNEL,
} from "@/shared/browser-guest-channels";
import { type GuestStateMessage } from "@/shared/guest-state";
import { browserTargetOf, StoreId } from "@instrument-org/workspace/client";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import {
  canShowInPlaceOf,
  hasDrawnPage,
  hasFailedLoad,
  getAttachedTargetsSnapshot,
  getGuest,
  initBrowserPool,
  isShownPageBlank,
  onPageEdge,
  onUnusedEscape,
  setPagePanes,
  setPaintHost,
  settlePress,
  showInPlaceOf,
  showOverSlot,
  subscribeDrawnPages,
} from "./browser-pool";
import { returnKeyboardFromAgent } from "./keyboard-home";
import {
  giveKeyboardTo,
  holdKeyboardFromPages,
  pageHoldingKeyboard,
  takeKeyboardOnArrival,
} from "./page-keyboard";
import { installKeyboardLoan } from "./keyboard-loan";

const targetTab = StoreId.newTabId();
const target = browserTargetOf(targetTab);
// A tab opened behind the one on screen, which no slot has shown.
const behind = browserTargetOf(StoreId.newTabId());

// A stream that stays open without ever yielding, as the pool's event
// subscriptions are while nothing happens.
async function* quiet(signal?: AbortSignal) {
  await new Promise((resolve) => {
    signal?.addEventListener("abort", resolve);
  });
  yield* [];
}

// Main's asks of the window, which a test sends when it needs to: the
// keyboard given back after an agent's command, and a person's press in a page.
const asks = vi.hoisted(() => {
  const feed = <T,>() => {
    let wake: ((value: T) => void) | null = null;
    return {
      send: (value: T) => {
        wake?.(value);
      },
      stream: (_input: unknown, options?: { signal?: AbortSignal }) =>
        Promise.resolve(
          (async function* () {
            while (!options?.signal?.aborted) {
              yield await new Promise<T>((resolve) => {
                wake = resolve;
              });
            }
          })(),
        ),
    };
  };
  return {
    hostFocus: { synced: 0 },
    // Each page focus the window reported to main.
    pageFocus: { synced: [] as unknown[] },
    // Each page the window asked main to let play sound.
    pageSound: { allowed: [] as unknown[] },
    pressed: feed<{ targetId: string }>(),
    restore: feed<{ taken: boolean }>(),
    // Whether main says a page holding the keyboard gives it back.
    returns: { value: false },
    // Each time the window told main where it shows websites.
    wakeOnlyAreas: { told: [] as unknown[] },
  };
});

// What main says next about the target, which a test sends when it needs to.
const targets = vi.hoisted(() => {
  const queued: boolean[] = [];
  let waiting: ((asleep: boolean) => void) | null = null;
  return {
    next: (asleep: boolean) => {
      if (waiting) {
        waiting(asleep);
        waiting = null;
      } else {
        queued.push(asleep);
      }
    },
    take: () =>
      new Promise<boolean>((resolve) => {
        const asleep = queued.shift();
        if (asleep === undefined) {
          waiting = resolve;
        } else {
          resolve(asleep);
        }
      }),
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
        allowPageSound: {
          call: (input: unknown) => {
            asks.pageSound.allowed.push(input);
            return Promise.resolve();
          },
        },
        events: {
          pagePressed: { call: asks.pressed.stream },
          pageTyped: stream,
          restoreHostFocus: { call: asks.restore.stream },
          setGuestSurface: stream,
        },
        live: {
          targets: {
            call: (_input: unknown, options?: { signal?: AbortSignal }) =>
              Promise.resolve(
                (async function* () {
                  const snapshot = (asleep: boolean) => [
                    { asleep, attached: true, generation: 1, id: target },
                    {
                      asleep: false,
                      attached: true,
                      generation: 1,
                      id: behind,
                    },
                  ];
                  yield snapshot(false);
                  while (!options?.signal?.aborted) {
                    yield snapshot(await targets.take());
                  }
                })(),
              ),
          },
        },
        syncFocus: {
          call: (input: unknown) => {
            asks.pageFocus.synced.push(input);
            return Promise.resolve();
          },
        },
        syncGuestShown: done,
        syncGuestSurface: done,
        returnsKeyboard: { call: () => Promise.resolve(asks.returns.value) },
        syncHostFocus: {
          call: () => {
            asks.hostFocus.synced += 1;
            return Promise.resolve();
          },
        },
        syncRasterBudget: done,
        syncWindowInView: done,
      },
      window: {
        noteWakeOnlyAreas: {
          call: ({ areas }: { areas: unknown }) => {
            asks.wakeOnlyAreas.told.push(areas);
            return Promise.resolve();
          },
        },
      },
    }),
  };
});

/** The pool's element for the one target, as the page holds it. */
const element = () => document.querySelector("webview");

// What main says of a guest, which a test sends when it needs to.
let tellGuestState: (told: GuestStateMessage) => void = () => undefined;

let stop: () => void;
beforeAll(async () => {
  window.api.onGuestState = (listener) => {
    tellGuestState = listener;
    return () => undefined;
  };
  stop = initBrowserPool();
  await vi.waitFor(
    () => {
      expect(element()).not.toBeNull();
    },
    { interval: 1 },
  );
});
afterAll(() => {
  stop();
});

const placement = () => {
  const { style } = element()?.parentElement ?? {};
  return { left: style?.left, opacity: style?.opacity, zIndex: style?.zIndex };
};

const visibility = () => element()?.parentElement?.style.visibility;

const inline = Symbol("inline pane");
const popOut = Symbol("popped-out window");
const inlineBounds = { height: 800, width: 500, x: 700, y: 80 };
const popOutBounds = { height: 740, width: 760, x: 500, y: 130 };

// Runs first: a guest has its blank document only until its first page.
it("keeps a new guest out of sight in its slot until its first page commits", () => {
  const navigate = (url: string) => {
    element()?.dispatchEvent(Object.assign(new Event("did-navigate"), { url }));
  };
  expect(isShownPageBlank()).toBe(false);
  showOverSlot(target, inlineBounds, inline);
  expect(placement().opacity).toBe("0.001");
  expect(isShownPageBlank()).toBe(true);
  navigate("about:blank");
  expect(placement().opacity).toBe("0.001");
  expect(isShownPageBlank()).toBe(true);
  navigate("https://example.com/");
  expect(placement().opacity).toBe("1");
  // In sight, and nothing in it yet.
  expect(isShownPageBlank()).toBe(true);
  setPaintHost(target, inline);
});

it("counts a guest's page as drawn once it draws, and tells whoever asked", () => {
  const told = vi.fn();
  const stopHearing = subscribeDrawnPages(told);
  expect(hasDrawnPage(target)).toBe(false);
  element()?.dispatchEvent(
    Object.assign(new Event("ipc-message"), { channel: PAGE_DRAWN_CHANNEL }),
  );
  expect(hasDrawnPage(target)).toBe(true);
  expect(isShownPageBlank()).toBe(false);
  expect(told).toHaveBeenCalledTimes(1);
  stopHearing();
});

it("keeps the page in the frontmost slot while one beneath measures after it", () => {
  showOverSlot(target, popOutBounds, popOut, null, 41);
  showOverSlot(target, inlineBounds, inline);
  expect(placement()).toMatchInlineSnapshot(`
    {
      "left": "500px",
      "opacity": "1",
      "zIndex": "41",
    }
  `);

  // Letting go hands the page to the slot still asking for it.
  setPaintHost(target, popOut);
  expect(placement()).toMatchInlineSnapshot(`
    {
      "left": "700px",
      "opacity": "1",
      "zIndex": "0",
    }
  `);

  setPaintHost(target, inline);
  expect(placement()).toMatchInlineSnapshot(`
    {
      "left": "0px",
      "opacity": "0.001",
      "zIndex": "-1",
    }
  `);
});

it("marks the page's guest while a slot shows it", () => {
  showOverSlot(target, inlineBounds, inline);
  expect(element()?.hasAttribute("data-page-on-screen")).toBe(true);
  setPaintHost(target, inline);
  expect(element()?.hasAttribute("data-page-on-screen")).toBe(false);
});

it("tells main where the page on screen can be seen, and once it is put away", async () => {
  vi.spyOn(window.electron.process, "platform", "get").mockReturnValue(
    "darwin",
  );
  asks.wakeOnlyAreas.told = [];
  showOverSlot(target, inlineBounds, inline);
  await Promise.resolve();
  setPaintHost(target, inline);
  await Promise.resolve();
  expect(asks.wakeOnlyAreas.told).toEqual([[inlineBounds], []]);
});

// Tab would otherwise carry the keyboard into a page no one can see. jsdom has
// no Tab order, so this reads what puts a guest out of the browser's.
it("leaves a page in the window's Tab order only while a slot shows it", () => {
  showOverSlot(target, inlineBounds, inline);
  expect(element()?.getAttribute("tabindex")).toBeNull();
  setPaintHost(target, inline);
  expect(element()?.getAttribute("tabindex")).toBe("-1");
});

describe("the keyboard after an agent's command", () => {
  const guestOf = (id: string) => {
    const guest = [...document.querySelectorAll<HTMLElement>("webview")].find(
      (each) => each.getAttribute("partition")?.includes(id) === true,
    );
    if (!guest) {
      throw new Error("no guest");
    }
    // jsdom focuses only what is editable or has a tab index; Electron's guest takes focus itself.
    guest.setAttribute("contenteditable", "true");
    return guest;
  };
  const settled = () =>
    new Promise((resolve) => {
      setTimeout(resolve, 0);
    });

  it("leaves a page the agent's command put it in", async () => {
    const guest = guestOf(behind);
    guest.focus();
    asks.restore.send({ taken: false });
    await settled();
    expect(document.activeElement).toBe(document.body);
  });

  it("stays in a page the person pressed in", async () => {
    const guest = guestOf(target);
    asks.pressed.send({ targetId: target });
    await settled();
    guest.focus();
    asks.restore.send({ taken: false });
    await settled();
    expect(document.activeElement).toBe(guest);
    guest.blur();
  });
});

describe("a page found holding a keyboard it took from a field", () => {
  let endLoans: () => void;
  let field: HTMLInputElement;
  let left: number;
  const guest = () => {
    const found = [...document.querySelectorAll<HTMLElement>("webview")].find(
      // The tab no test before these pressed in.
      (each) => each.getAttribute("partition")?.includes(behind) === true,
    );
    if (!found) {
      throw new Error("no guest");
    }
    // jsdom focuses only what is editable or has a tab index; Electron's guest takes focus itself.
    found.setAttribute("contenteditable", "true");
    return found;
  };
  const taken = async () => {
    field.focus();
    left = 0;
    guest().focus();
    window.dispatchEvent(new Event("blur"));
    await new Promise((resolve) => {
      setTimeout(resolve, 20);
    });
  };
  const waited = () =>
    new Promise((resolve) => {
      setTimeout(resolve, 200);
    });
  // jsdom draws nothing and has no checkVisibility, so every element counts
  // as shown.
  beforeAll(() => {
    Element.prototype.checkVisibility = () => true;
  });
  afterAll(() => {
    // @ts-expect-error jsdom's own prototype has none.
    delete Element.prototype.checkVisibility;
  });
  beforeEach(() => {
    endLoans = installKeyboardLoan({
      isPersonsPage: () => false,
    });
    field = document.createElement("input");
    field.addEventListener("blur", () => {
      left += 1;
    });
    document.body.append(field);
    asks.hostFocus.synced = 0;
  });
  afterEach(() => {
    endLoans();
    field.remove();
    guest().blur();
  });

  it("is left alone while main says an agent's command gives it back", async () => {
    asks.returns.value = true;
    await taken();
    await waited();
    expect(document.activeElement).toBe(guest());
    expect(left).toBe(0);
  });

  it("gives it back to the field with no press of the person's, and tells main the window has it", async () => {
    asks.returns.value = false;
    await taken();
    await waited();
    expect(document.activeElement).toBe(field);
    expect(left).toBe(0);
    expect(asks.hostFocus.synced).toBeGreaterThan(0);
  });

  it("keeps it after a press of the person's, and the field hears", async () => {
    asks.returns.value = false;
    await taken();
    asks.pressed.send({ targetId: behind });
    await waited();
    expect(document.activeElement).toBe(guest());
    expect(left).toBe(1);
  });
});

it("gives the page to the newer of two slots on one layer, and keeps it there as the older re-measures", () => {
  const older = Symbol("older");
  const newer = Symbol("newer");
  showOverSlot(target, inlineBounds, older);
  showOverSlot(target, popOutBounds, newer);
  showOverSlot(target, inlineBounds, older);
  expect(placement().left).toMatchInlineSnapshot(`"500px"`);

  // The older slot parking does not take the page from the newer.
  setPaintHost(target, older);
  expect(placement().left).toMatchInlineSnapshot(`"500px"`);
  setPaintHost(target, newer);
});

describe("a page in full screen", () => {
  // jsdom has no Fullscreen API; Electron makes the `<webview>` this
  // document's full-screen element while its page is in full screen.
  let fullScreenElement: Element | null = null;
  const exitFullscreen = vi.fn(() => {
    fullScreenElement = null;
    return Promise.resolve();
  });
  beforeAll(() => {
    Object.defineProperty(document, "fullscreenElement", {
      configurable: true,
      get: () => fullScreenElement,
    });
    Object.defineProperty(document, "exitFullscreen", {
      configurable: true,
      value: exitFullscreen,
    });
  });
  afterEach(() => {
    fullScreenElement = null;
    exitFullscreen.mockClear();
  });

  const enterFullScreen = () => {
    fullScreenElement = element();
    document.dispatchEvent(new Event("fullscreenchange"));
  };

  it("stays in full screen while a slot shows it, and leaves once the last one lets go", () => {
    showOverSlot(target, popOutBounds, popOut, null, 41);
    showOverSlot(target, inlineBounds, inline);
    enterFullScreen();
    expect(exitFullscreen).not.toHaveBeenCalled();

    setPaintHost(target, popOut);
    expect(exitFullscreen).not.toHaveBeenCalled();

    setPaintHost(target, inline);
    expect(exitFullscreen).toHaveBeenCalledOnce();
  });

  it("leaves at once when nothing shows it", () => {
    enterFullScreen();
    expect(exitFullscreen).toHaveBeenCalledOnce();
  });

  it("leaves another element's full screen alone", () => {
    showOverSlot(target, inlineBounds, inline);
    fullScreenElement = document.body;
    setPaintHost(target, inline);
    expect(exitFullscreen).not.toHaveBeenCalled();
  });
});

// Runs last: it brings the guest to dom-ready, which the placement cases
// above do not need.
it("hands out the guest only once it is ready, and never throws for one gone", () => {
  const webview = element();
  if (!webview) {
    throw new Error("no guest mounted");
  }
  expect(getGuest(target)).toBeNull();
  expect(getAttachedTargetsSnapshot().has(target)).toBe(false);

  let attached = true;
  const notAttached = () => {
    if (!attached) {
      throw new Error("The WebView must be attached to the DOM");
    }
  };
  const goBack = vi.fn();
  Object.assign(webview, {
    canGoBack: () => {
      notAttached();
      return true;
    },
    getURL: () => {
      notAttached();
      return "https://example.com/";
    },
    getWebContentsId: () => 7,
    goBack,
    reload: notAttached,
  });
  webview.dispatchEvent(new Event("dom-ready"));

  const guest = getGuest(target);
  expect(guest?.webContentsId).toBe(7);
  expect(getAttachedTargetsSnapshot().has(target)).toBe(true);
  expect(guest?.url()).toBe("https://example.com/");
  expect(guest?.step("back")).toBe(true);
  expect(goBack).toHaveBeenCalledOnce();

  attached = false;
  expect(guest?.url()).toBe("");
  expect(guest?.step("back")).toBe(false);
  expect(() => guest?.reload()).not.toThrow();
});

// Main knows whether the person muted the page; the element doesn't.
it("asks main to let a page play when an address is typed in it, and leaves the element's mute alone", async () => {
  asks.pageSound.allowed = [];
  const setAudioMuted = vi.fn();
  Object.assign(element() ?? {}, {
    loadURL: () => Promise.resolve(),
    setAudioMuted,
  });
  vi.spyOn(document, "hasFocus").mockReturnValueOnce(true);

  await getGuest(target)?.load("https://example.com/typed");

  expect(asks.pageSound.allowed).toEqual([{ targetId: target }]);
  expect(setAudioMuted).not.toHaveBeenCalled();
});

it("asks main to let a page play when the person reloads or steps it, and not when it reloads by itself", () => {
  Object.assign(element() ?? {}, {
    canGoBack: () => true,
    goBack: vi.fn(),
    reload: vi.fn(),
  });
  const focus = vi.spyOn(document, "hasFocus").mockReturnValue(true);
  asks.pageSound.allowed = [];
  const guest = getGuest(target);

  guest?.reload({ byItself: true });
  expect(asks.pageSound.allowed).toEqual([]);

  guest?.reload();
  guest?.step("back");
  expect(asks.pageSound.allowed).toHaveLength(2);
  focus.mockRestore();
});

it("answers from what main last said of the guest, and asks the element only once main says it is gone", () => {
  const guest = getGuest(target);
  if (!guest) {
    throw new Error("no guest ready");
  }
  const asked = vi.fn(() => {
    throw new Error("The WebView must be attached to the DOM");
  });
  Object.assign(element() ?? {}, {
    canGoBack: asked,
    canGoForward: asked,
    getTitle: asked,
    getURL: asked,
    getZoomFactor: asked,
    isLoading: asked,
  });
  const read = () => ({
    canGoBack: guest.canGoBack(),
    canGoForward: guest.canGoForward(),
    isLoading: guest.isLoading(),
    title: guest.title(),
    url: guest.url(),
    zoom: guest.zoom(),
  });
  const heard: string[] = [];
  const stops = (["steps-set", "zoom-set"] as const).map((event) =>
    guest.on(event, () => {
      heard.push(`${event} ${JSON.stringify(read())}`);
    }),
  );
  const state = {
    canGoBack: true,
    canGoForward: false,
    loading: true,
    title: "Example",
    url: "https://example.com/a",
    zoom: 1,
  };

  tellGuestState({ state, targetId: target, webContentsId: 7 });
  // The guest made for the target after this one is another guest.
  tellGuestState({
    state: { ...state, title: "Remade", url: "https://example.com/remade" },
    targetId: target,
    webContentsId: 8,
  });
  expect(read()).toMatchInlineSnapshot(`
    {
      "canGoBack": true,
      "canGoForward": false,
      "isLoading": true,
      "title": "Example",
      "url": "https://example.com/a",
      "zoom": 1,
    }
  `);
  expect(heard).toEqual([]);

  tellGuestState({
    state: { ...state, canGoBack: false, zoom: 1.25 },
    targetId: target,
    webContentsId: 7,
  });
  expect(heard).toMatchInlineSnapshot(`
    [
      "zoom-set {"canGoBack":false,"canGoForward":false,"isLoading":true,"title":"Example","url":"https://example.com/a","zoom":1.25}",
      "steps-set {"canGoBack":false,"canGoForward":false,"isLoading":true,"title":"Example","url":"https://example.com/a","zoom":1.25}",
    ]
  `);
  expect(asked).not.toHaveBeenCalled();

  tellGuestState({ state: null, targetId: target, webContentsId: 7 });
  expect(read()).toMatchInlineSnapshot(`
    {
      "canGoBack": false,
      "canGoForward": false,
      "isLoading": false,
      "title": "",
      "url": "",
      "zoom": 1,
    }
  `);
  expect(asked).toHaveBeenCalledTimes(6);
  tellGuestState({ state: null, targetId: target, webContentsId: 8 });
  for (const stopListening of stops) {
    stopListening();
  }
});

it("hides a parked page while main has it asleep, and shows it in a slot at once", async () => {
  expect(visibility()).toBe("visible");

  targets.next(true);
  await vi.waitFor(
    () => {
      expect(visibility()).toBe("hidden");
    },
    { interval: 1 },
  );

  // The slot does not wait for main to wake it.
  const slot = Symbol("slot");
  showOverSlot(target, inlineBounds, slot);
  expect(visibility()).toBe("visible");

  // Parked again before main has woken it, it stays hidden until main has.
  setPaintHost(target, slot);
  expect(visibility()).toBe("hidden");
  targets.next(false);
  await vi.waitFor(
    () => {
      expect(visibility()).toBe("visible");
    },
    { interval: 1 },
  );
});

it("holds a page off the keyboard until let go, then hands it over, however long the hold", async () => {
  const webview = element();
  if (!webview) {
    throw new Error("no guest mounted");
  }
  const slot = Symbol("slot");
  showOverSlot(target, inlineBounds, slot);
  await Promise.resolve();
  // jsdom's element is a plain one, so the pool's focus is HTMLElement's.
  const focus = vi.spyOn(HTMLElement.prototype, "focus");
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    const letGoOfPress = holdKeyboardFromPages();
    giveKeyboardTo(target);
    const letGoOfDrag = holdKeyboardFromPages();
    letGoOfPress();
    vi.setSystemTime(Date.now() + 60_000);
    expect(focus.mock.contexts).toEqual([]);

    letGoOfDrag();
    expect(focus.mock.contexts).toEqual([webview]);
    letGoOfDrag();
    expect(focus.mock.contexts).toEqual([webview]);
  } finally {
    vi.useRealTimers();
    focus.mockRestore();
    setPaintHost(target, slot);
  }
});

it("lays out a page no slot has shown at the size the pane shows pages at", async () => {
  const container = () =>
    document.querySelectorAll("webview")[1]?.parentElement?.style;
  const pane = Symbol("pane");
  showOverSlot(target, { height: 600, width: 900, x: 0, y: 40 }, pane);
  await vi.waitFor(
    () => {
      expect(container()?.width).toBe("900px");
    },
    { interval: 5 },
  );
  expect(container()?.height).toBe("600px");

  // A host above the pane leaves it be.
  const draft = Symbol("draft window");
  showOverSlot(target, popOutBounds, draft, null, 41);
  setPaintHost(target, draft);
  setPaintHost(target, pane);
  await new Promise((resolve) => setTimeout(resolve, 200));
  expect(container()?.width).toBe("900px");
});

it("lays out a page behind at its own side's size, beside a side of another width", async () => {
  const width = (index: number) =>
    document.querySelectorAll("webview")[index]?.parentElement?.style.width;
  setPagePanes(
    new Map([
      [target, "group:0"],
      [behind, "group:1"],
    ]),
  );
  const left = Symbol("left side");
  const right = Symbol("right side");
  showOverSlot(behind, { height: 600, width: 400, x: 900, y: 40 }, right);
  setPaintHost(behind, right);
  showOverSlot(target, { height: 600, width: 880, x: 0, y: 40 }, left);
  await new Promise((resolve) => setTimeout(resolve, 200));
  expect(width(0)).toBe("880px");
  expect(width(1)).toBe("400px");
  setPaintHost(target, left);
  setPagePanes(new Map());
});

describe("a page parked while it has the keyboard", () => {
  const guest = () => {
    const webview = document.querySelector<HTMLElement>("webview");
    if (!webview) {
      throw new Error("no guest");
    }
    // jsdom focuses only what is editable or has a tab index; Electron's guest takes focus itself.
    webview.setAttribute("contenteditable", "true");
    return webview;
  };
  // The side with the keyboard, still naming the page as its tab group
  // leaves the screen.
  let group: HTMLElement;
  beforeEach(() => {
    group = document.createElement("div");
    group.setAttribute("data-app-tab-active", "");
    const side = document.createElement("div");
    side.setAttribute("data-group-side", "");
    side.setAttribute("data-keyboard", "");
    side.setAttribute("data-page-tab", targetTab);
    group.append(side);
    document.body.append(group);
  });
  afterEach(() => {
    group.remove();
  });

  it("gives it back once a move to another slot would have settled", async () => {
    const slot = Symbol("slot");
    showOverSlot(target, inlineBounds, slot);
    guest().focus();
    setPaintHost(target, slot);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(document.activeElement).toBe(guest());
    await vi.waitFor(
      () => {
        expect(document.activeElement).not.toBe(guest());
      },
      { interval: 10, timeout: 2000 },
    );
  });

  it("gives it back as main puts the page to sleep", async () => {
    const slot = Symbol("slot");
    showOverSlot(target, inlineBounds, slot);
    guest().focus();
    setPaintHost(target, slot);
    targets.next(true);
    await vi.waitFor(
      () => {
        expect(visibility()).toBe("hidden");
      },
      { interval: 1 },
    );
    expect(document.activeElement).not.toBe(guest());
    targets.next(false);
    await vi.waitFor(
      () => {
        expect(visibility()).toBe("visible");
      },
      { interval: 1 },
    );
  });
});

// After the case that brings the guest to dom-ready: a page takes the
// keyboard only once it is ready.
describe("the keyboard between the window and a page", () => {
  const guest = (id = target) => {
    const found = [...document.querySelectorAll<HTMLElement>("webview")].find(
      (each) => each.getAttribute("partition")?.includes(id) === true,
    );
    if (!found) {
      throw new Error("no guest");
    }
    // jsdom focuses only what is editable or has a tab index; Electron's guest takes focus itself.
    found.setAttribute("contenteditable", "true");
    return found;
  };
  const slot = Symbol("slot");
  const wait = (ms: number) =>
    new Promise((resolve) => {
      setTimeout(resolve, ms);
    });
  let field: HTMLInputElement;
  beforeAll(() => {
    Element.prototype.checkVisibility = () => true;
  });
  afterAll(() => {
    // @ts-expect-error jsdom's own prototype has none.
    delete Element.prototype.checkVisibility;
  });
  beforeEach(() => {
    field = document.createElement("input");
    document.body.append(field);
    // Long past any press an earlier case reported.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + 60_000);
  });
  afterEach(() => {
    vi.useRealTimers();
    setPaintHost(target, slot);
    field.remove();
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
  });

  it("goes to a page opened in place of the view once a slot shows it, and back to the window as it parks", async () => {
    takeKeyboardOnArrival(target);
    showOverSlot(target, inlineBounds, slot);
    expect(document.activeElement).toBe(document.body);
    await Promise.resolve();
    expect(document.activeElement).toBe(guest());
    expect(pageHoldingKeyboard()).toBe(target);

    setPaintHost(target, slot);
    expect(document.activeElement).toBe(guest());
    await Promise.resolve();
    expect(document.activeElement).toBe(document.body);
    expect(pageHoldingKeyboard()).toBeNull();
  });

  it("tells main the person took a page it focused on arrival when the window fires no focus for it", async () => {
    // Chromium sometimes makes the guest the active element with no event.
    const silence = (event: Event) => {
      event.stopPropagation();
    };
    window.addEventListener("focus", silence, true);
    asks.pageFocus.synced.length = 0;
    try {
      takeKeyboardOnArrival(target);
      showOverSlot(target, inlineBounds, slot);
      await Promise.resolve();
    } finally {
      window.removeEventListener("focus", silence, true);
    }
    expect(document.activeElement).toBe(guest());
    expect(asks.pageFocus.synced).toEqual([
      { byPerson: true, focused: true, targetId: target },
    ]);
  });

  it("tells main once of a page it focused on arrival when the window fires focus for it", async () => {
    asks.pageFocus.synced.length = 0;
    takeKeyboardOnArrival(target);
    showOverSlot(target, inlineBounds, slot);
    await Promise.resolve();
    expect(document.activeElement).toBe(guest());
    expect(asks.pageFocus.synced).toEqual([
      { byPerson: true, focused: true, targetId: target },
    ]);
  });

  it("makes a page the person comes to theirs when an agent's press already put the keyboard in it", async () => {
    showOverSlot(target, inlineBounds, slot);
    guest().focus();
    asks.pageFocus.synced.length = 0;
    takeKeyboardOnArrival(target);
    await Promise.resolve();
    expect(asks.pageFocus.synced).toEqual([
      { byPerson: true, focused: true, targetId: target },
    ]);
    returnKeyboardFromAgent();
    expect(document.activeElement).toBe(guest());
  });

  it("stays out of a page opened in place of the view once the person focuses somewhere", async () => {
    takeKeyboardOnArrival(target);
    field.focus();
    field.remove();
    showOverSlot(target, inlineBounds, slot);
    await Promise.resolve();
    expect(document.activeElement).toBe(document.body);
  });

  it("stays out of a page opened in place of the view while the keyboard is somewhere", async () => {
    field.focus();
    showOverSlot(target, inlineBounds, slot);
    takeKeyboardOnArrival(target);
    await Promise.resolve();
    expect(document.activeElement).toBe(field);
  });

  it("goes to a page sent the keyboard from wherever it is", () => {
    showOverSlot(target, inlineBounds, slot);
    field.focus();
    giveKeyboardTo(target);
    expect(document.activeElement).toBe(guest());
  });

  it("goes to a page sent the keyboard as a slot shows it, unless the person pressed meanwhile", async () => {
    field.focus();
    giveKeyboardTo(target);
    document.dispatchEvent(new PointerEvent("pointerdown"));
    showOverSlot(target, inlineBounds, slot);
    await Promise.resolve();
    expect(document.activeElement).toBe(field);
    setPaintHost(target, slot);

    giveKeyboardTo(target);
    showOverSlot(target, inlineBounds, slot);
    await Promise.resolve();
    expect(document.activeElement).toBe(guest());
  });

  it("stays in a dialog opened before a page sent the keyboard came up", async () => {
    const dialog = document.createElement("div");
    dialog.dataset.slot = "dialog-content";
    dialog.dataset.state = "open";
    const name = document.createElement("input");
    dialog.append(name);
    giveKeyboardTo(target);
    document.body.append(dialog);
    try {
      name.focus();
      showOverSlot(target, inlineBounds, slot);
      await Promise.resolve();
      expect(document.activeElement).toBe(name);
    } finally {
      dialog.remove();
    }
  });

  it("offers a page's unused Escape to a card up first, unless a dialog is in front of it", () => {
    const heard: string[] = [];
    const letGo = [
      onPageEdge(target, (edge) => heard.push(`page ${edge}`)),
      onUnusedEscape(() => {
        heard.push("card");
        return true;
      }),
    ];
    const send = (edge: string) => {
      guest().dispatchEvent(
        Object.assign(new Event("ipc-message"), {
          args: [edge],
          channel: PAGE_EDGE_CHANNEL,
        }),
      );
    };
    const dialog = document.createElement("div");
    dialog.dataset.slot = "dialog-content";
    dialog.dataset.state = "open";
    try {
      send("escape");
      send("down");
      document.body.append(dialog);
      send("escape");
      expect(heard).toEqual(["card", "page down", "page escape"]);
    } finally {
      dialog.remove();
      for (const release of letGo) {
        release();
      }
    }
  });

  it("is not in a parked page as far as a chord can tell", () => {
    guest(behind).focus();
    expect(pageHoldingKeyboard()).toBeNull();
  });

  describe("with the page on the side of a tab group without the keyboard", () => {
    let group: HTMLElement;
    let home: HTMLElement;
    beforeEach(() => {
      group = document.createElement("div");
      group.setAttribute("data-app-tab-active", "");
      group.innerHTML = `
        <div data-group-side="0" data-keyboard>
          <div data-keyboard-home tabindex="0" aria-label="home"></div>
        </div>
        <div data-group-side="1" data-page-tab="${targetTab}"></div>
      `;
      document.body.append(group);
      const found = group.querySelector<HTMLElement>("[data-keyboard-home]");
      if (!found) {
        throw new Error("no home");
      }
      home = found;
      showOverSlot(target, inlineBounds, slot);
    });
    afterEach(() => {
      group.remove();
    });

    it("never sends it there", async () => {
      giveKeyboardTo(target);
      takeKeyboardOnArrival(target);
      await Promise.resolve();
      await wait(0);
      expect(document.activeElement).toBe(document.body);
    });

    it("takes it back from the page to the side's home a moment after the page took it with no press", async () => {
      guest().focus();
      await wait(50);
      expect(document.activeElement).toBe(guest());
      await wait(200);
      expect(document.activeElement).toBe(home);
    });

    it("leaves it in the page after a press the person made there", async () => {
      asks.pressed.send({ targetId: target });
      await wait(0);
      guest().focus();
      await wait(250);
      expect(document.activeElement).toBe(guest());
    });
  });
});

// After the case that brings the guest to dom-ready: a press puts up only a
// guest ready to be driven.
describe("a page put up on a tab's press", () => {
  const leavingSlot = Symbol("leaving page's slot");
  const arrivingSlot = Symbol("arriving page's slot");
  const leavingGuest = () =>
    [...document.querySelectorAll<HTMLElement>("webview")].find(
      (each) => each.getAttribute("partition")?.includes(behind) === true,
    );
  const looks = (guest: Element | null | undefined) => {
    const { style } = guest?.parentElement ?? {};
    return `${style?.left} ${style?.opacity}`;
  };
  const shown = () => ({
    arriving: looks(element()),
    leaving: looks(leavingGuest()),
  });
  let isUp = true;
  const onSettled = vi.fn();
  const press = () =>
    showInPlaceOf(target, behind, {
      isUp: () => isUp,
      layoutWidth: undefined,
      onSettled,
    });

  beforeAll(() => {
    leavingGuest()?.dispatchEvent(
      Object.assign(new Event("did-navigate"), { url: "https://example.org/" }),
    );
  });
  beforeEach(() => {
    isUp = true;
    onSettled.mockClear();
    showOverSlot(behind, inlineBounds, leavingSlot);
  });
  afterEach(() => {
    settlePress(isUp ? target : behind);
    setPaintHost(behind, leavingSlot);
    setPaintHost(target, arrivingSlot);
  });

  it("stands over the page up's slot at once, and stays as the render's slots take over", () => {
    expect(press()).toBe(true);
    expect(shown()).toMatchInlineSnapshot(`
      {
        "arriving": "700px 1",
        "leaving": "0px 0.001",
      }
    `);
    // The leaving page's slot measuring again before the render keeps it parked.
    showOverSlot(behind, inlineBounds, leavingSlot);
    expect(shown().leaving).toBe("0px 0.001");

    // The render: the leaving panel lets go, the arriving one measures.
    setPaintHost(behind, leavingSlot);
    showOverSlot(target, inlineBounds, arrivingSlot);
    settlePress(target);
    expect(onSettled.mock.calls).toEqual([[true]]);
    expect(shown().arriving).toBe("700px 1");

    // The press left no claim behind: the slot letting go parks the page.
    setPaintHost(target, arrivingSlot);
    expect(shown().arriving).toBe("0px 0.001");
  });

  it("waits for a render that has caught up with the tabs", () => {
    press();
    // A render still showing the leaving page while the tabs have the
    // arriving one up.
    settlePress(behind);
    expect(onSettled).not.toHaveBeenCalled();
    expect(shown().arriving).toBe("700px 1");
  });

  it("puts the leaving page back when the tabs did not switch after all", () => {
    press();
    isUp = false;
    settlePress(behind);
    expect(onSettled.mock.calls).toEqual([[false]]);
    expect(shown()).toMatchInlineSnapshot(`
      {
        "arriving": "0px 0.001",
        "leaving": "700px 1",
      }
    `);
  });

  it("puts up nothing while a press waits on its render", () => {
    press();
    expect(canShowInPlaceOf(target, behind)).toBe(false);
  });

  it.each([
    {
      case: "the page up is not shown",
      setUp: () => {
        setPaintHost(behind, leavingSlot);
      },
    },
    {
      case: "the page up is shown above the pane",
      setUp: () => {
        showOverSlot(behind, popOutBounds, popOut, null, 41);
      },
      tearDown: () => {
        setPaintHost(behind, popOut);
      },
    },
    {
      case: "the page up is cut by what it is seen through",
      setUp: () => {
        showOverSlot(behind, inlineBounds, leavingSlot, null, 0, "0", {
          ...inlineBounds,
          width: 300,
        });
      },
    },
    {
      case: "the page up is viewed as a device",
      setUp: () => {
        showOverSlot(behind, inlineBounds, leavingSlot, {
          height: 600,
          width: 400,
        });
      },
    },
    {
      case: "the pressed page is shown elsewhere",
      setUp: () => {
        showOverSlot(target, popOutBounds, popOut, null, 41);
      },
      tearDown: () => {
        setPaintHost(target, popOut);
      },
    },
  ])("leaves it to the render when $case", ({ setUp, tearDown }) => {
    setUp();
    expect(press()).toBe(false);
    expect(onSettled).not.toHaveBeenCalled();
    tearDown?.();
    showOverSlot(behind, inlineBounds, leavingSlot);
    expect(canShowInPlaceOf(target, behind)).toBe(true);
  });

  it("says a page's load failed until it loads again", () => {
    expect(hasFailedLoad(target)).toBe(false);
    element()?.dispatchEvent(
      Object.assign(new Event("did-fail-load"), {
        errorCode: -105,
        isMainFrame: true,
      }),
    );
    expect(hasFailedLoad(target)).toBe(true);
    element()?.dispatchEvent(new Event("did-start-loading"));
    expect(hasFailedLoad(target)).toBe(false);
  });
});
