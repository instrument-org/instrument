import { type PopupEvent } from "@/shared/browser";
import { browserTargetOf, StoreId } from "@instrument-org/workspace/client";
import { onTestFinished, expect, it, vi } from "vitest";

import {
  claimPopupSlot,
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
  tell: (_event: unknown): void => undefined,
}));

vi.mock("@/client/rpc/main-client", () => ({
  mainClient: {
    browser: {
      events: {
        popupChanged: {
          call: () =>
            Promise.resolve(
              new ReadableStream({
                start: (stream) => {
                  page.tell = (event) => {
                    stream.enqueue({
                      event,
                      state,
                      targetId,
                    });
                  };
                },
              }),
            ),
        },
      },
      popup: {
        capture: { call: () => Promise.resolve(`data:,${page.looks}`) },
        place: { call: page.place },
        state: { call: () => Promise.resolve(state) },
      },
      syncGuestShown: { call: () => Promise.resolve() },
    },
    window: { noteWakeOnlyAreas: { call: () => Promise.resolve() } },
  },
}));

/** Shows the popup in a slot of the window; answers where its picture stands. */
async function showPopup() {
  onTestFinished(initPopupPool());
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

it("pictures the page again as Find in Page moves on under its bar", async () => {
  const cover = await showPopup();
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(
    new DOMRect(500, 0, 300, 60),
  );
  const bar = document.createElement("div");
  bar.setAttribute("role", "dialog");
  document.body.append(bar);
  onTestFinished(() => {
    bar.remove();
    vi.restoreAllMocks();
  });
  await vi.waitFor(() => {
    expect(cover.style.display).toBe("block");
  });

  page.looks = "found";
  page.tell({
    detail: {
      result: { activeMatchOrdinal: 1, finalUpdate: true, matches: 1 },
    },
    name: "found-in-page",
  } satisfies PopupEvent);
  await vi.waitFor(() => {
    expect(cover.style.backgroundImage).toContain("found");
  });
});
