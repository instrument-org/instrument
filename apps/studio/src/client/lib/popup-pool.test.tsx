import { browserTargetOf, StoreId } from "@instrument-org/workspace/client";
import { onTestFinished, expect, it, vi } from "vitest";

import {
  claimPopupSlot,
  getPopup,
  getPopupElement,
  initPopupPool,
  picturePopupsBehind,
  reconcilePopups,
} from "./popup-pool";

const targetId = browserTargetOf(StoreId.newTabId());
const slot = { height: 600, width: 800, x: 0, y: 0 };
const state = vi.hoisted(() => ({
  canGoBack: false,
  canGoForward: false,
  favicons: [],
  loading: false,
  title: "Sign in",
  url: "https://accounts.example/",
  webContentsId: 7,
  zoom: 1,
}));
const page = vi.hoisted(() => ({
  /** What the page looks like, which its next picture is of. */
  looks: "opened",
  place: vi.fn(() => Promise.resolve()),
  print: vi.fn((_page: object) => Promise.reject(new Error("No printer"))),
  wakeOnly: vi.fn((_told: { areas: object[] }) => Promise.resolve()),
  tell: (_event: unknown, _state?: object): void => undefined,
}));

vi.mock("@/client/lib/utils", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/client/lib/utils")>()),
  isMacOS: () => true,
}));
const toastError = vi.hoisted(() => vi.fn());
vi.mock("@/client/lib/toast", () => ({ toast: { error: toastError } }));
vi.mock("@/client/rpc/main-client", () => ({
  mainClient: {
    browser: {
      events: {
        popupChanged: {
          call: () =>
            Promise.resolve(
              new ReadableStream({
                start: (stream) => {
                  page.tell = (event, changed) => {
                    stream.enqueue({
                      event,
                      state: { ...state, ...changed },
                      targetId,
                    });
                  };
                },
              }),
            ),
        },
      },
      page: { print: { call: page.print } },
      popup: {
        capture: { call: () => Promise.resolve(`data:,${page.looks}`) },
        place: { call: page.place },
        state: { call: () => Promise.resolve(state) },
      },
      syncGuestShown: { call: () => Promise.resolve() },
    },
    window: { noteWakeOnlyAreas: { call: page.wakeOnly } },
  },
}));

/** Shows the popup in a slot of the window; answers where its picture stands. */
async function showPopup(onHeard: (what: string) => void = () => undefined) {
  onTestFinished(
    initPopupPool({
      onLoaded: () => {
        onHeard("loaded");
      },
      onShownChange: () => {
        onHeard("shown change");
      },
    }),
  );
  await new Promise<void>((adopted) => {
    reconcilePopups([{ id: targetId, popup: true } as never], adopted);
  });
  onTestFinished(() => {
    reconcilePopups([], () => undefined);
  });
  claimPopupSlot(targetId, Symbol("slot"), {
    bounds: slot,
    layer: 0,
    takesPointer: true,
  });
  const cover = getPopupElement(targetId)?.querySelector<HTMLElement>(
    "[data-popup-picture]",
  );
  if (!cover) {
    throw new Error("The popup was not adopted.");
  }
  return cover;
}

it("stands a picture behind a popup for a picture of the window, with the popup still in sight", async () => {
  const cover = await showPopup();
  expect(cover.style.display).toBe("none");
  page.looks = "behind";
  await picturePopupsBehind();
  expect(cover.style.display).toBe("block");
  expect(cover.style.backgroundImage).toContain("behind");
  expect(page.place.mock.lastCall).toEqual([{ bounds: slot, targetId }]);
});

/** Puts a layer of the window's own up over the page until the test ends. */
function putUp(layer: { attribute: [string, string]; at: DOMRect }) {
  const element = document.createElement("div");
  element.setAttribute(...layer.attribute);
  element.getBoundingClientRect = () => layer.at;
  document.body.append(element);
  onTestFinished(() => {
    element.remove();
  });
  return element;
}

it("starts the page below the find card, still in use, and gives it the whole slot back after", async () => {
  const cover = await showPopup();
  const card = putUp({
    attribute: ["data-page-find", ""],
    at: new DOMRect(500, 8, 300, 44),
  });
  await vi.waitFor(() => {
    expect(page.place.mock.lastCall).toEqual([
      { bounds: { height: 540, width: 800, x: 0, y: 60 }, targetId },
    ]);
  });
  expect(cover.style.display).toBe("none");
  card.remove();
  await vi.waitFor(() => {
    expect(page.place.mock.lastCall).toEqual([{ bounds: slot, targetId }]);
  });
});

it.each([
  ["a dialog", ["role", "dialog"]],
  ["a tooltip on one of the window's layers", ["class", "z-(--layer-menu)"]],
] as [string, [string, string]][])(
  "stands a picture in for the page under %s",
  async (_name, attribute) => {
    const cover = await showPopup();
    putUp({ attribute, at: new DOMRect(100, 0, 90, 30) });
    await vi.waitFor(() => {
      expect(cover.style.display).toBe("block");
    });
    expect(page.place.mock.lastCall).toEqual([{ bounds: null, targetId }]);
  },
);

it("leaves the page live under a layer that is mounted but clear, as the zoom pill is between uses", async () => {
  const cover = await showPopup();
  putUp({
    attribute: ["class", "z-(--layer-menu)"],
    at: new DOMRect(100, 100, 90, 30),
  }).style.opacity = "0";
  putUp({
    attribute: ["data-page-find", ""],
    at: new DOMRect(500, 8, 300, 44),
  });
  // Placed again with both up, below the find card.
  await vi.waitFor(() => {
    expect(page.place.mock.lastCall).toEqual([
      { bounds: { height: 540, width: 800, x: 0, y: 60 }, targetId },
    ]);
  });
  expect(cover.style.display).toBe("none");
});

it("lets a click that brings the window forward press what stands where a popup that closed itself was", async () => {
  await showPopup();
  await vi.waitFor(() => {
    expect(page.wakeOnly.mock.lastCall).toEqual([{ areas: [slot] }]);
  });
  // Main's targets no longer have it, with its tab still up.
  reconcilePopups([], () => undefined);
  await vi.waitFor(() => {
    expect(page.wakeOnly.mock.lastCall).toEqual([{ areas: [] }]);
  });
});

it("says the page's zoom and its steps moved, which no event of the page's does", async () => {
  await showPopup();
  const heard: string[] = [];
  getPopup(targetId)?.on("zoom-set", () => {
    heard.push(`zoom ${getPopup(targetId)?.zoom()}`);
  });
  getPopup(targetId)?.on("steps-set", () => {
    heard.push("steps");
  });
  page.tell(null, { zoom: 1.25 });
  page.tell(null, { canGoBack: true, zoom: 1.25 });
  await vi.waitFor(() => {
    expect(heard).toEqual(["zoom 1.25", "steps"]);
  });
});

it("tells the pool of pages a slot took a popup, and that it loaded", async () => {
  const heard = vi.fn();
  await showPopup(heard);
  expect(heard.mock.calls).toEqual([["shown change"]]);
  page.tell({ detail: {}, name: "did-stop-loading" });
  await vi.waitFor(() => {
    expect(heard.mock.lastCall).toEqual(["loaded"]);
  });
});

it("says a popup's page did not print, as a tab's page does", async () => {
  await showPopup();
  getPopup(targetId)?.print();
  expect(page.print.mock.lastCall).toEqual([{ webContentsId: 7 }]);
  await vi.waitFor(() => {
    expect(toastError).toHaveBeenCalledOnce();
  });
});
