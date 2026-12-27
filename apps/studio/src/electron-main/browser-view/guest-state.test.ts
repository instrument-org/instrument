import type { WebContents } from "electron";

import { browserTargetOf, StoreId } from "@instrument-org/workspace/electron";
import { EventEmitter } from "node:events";
import { expect, it } from "vitest";

import {
  followGuestState,
  forgetGuestMoved,
  noteGuestMoved,
  publishGuestState,
} from "./guest-state";

const targetId = browserTargetOf(StoreId.newTabId());

/**
 * A guest and the window it is in, with what goes to the window in order:
 * the guest's state, and each of its events as Electron forwards it, from a
 * listener added as the guest is made.
 */
function guestInWindow() {
  const told: unknown[] = [];
  const page = {
    back: false,
    forward: false,
    loading: false,
    title: "",
    url: "about:blank",
    zoom: 1,
  };
  const guest = Object.assign(new EventEmitter(), {
    getTitle: () => page.title,
    getURL: () => page.url,
    getZoomFactor: () => page.zoom,
    hostWebContents: {
      isDestroyed: () => false,
      send: (_channel: string, { state }: { state: unknown }) => {
        told.push(state);
      },
    },
    id: 7,
    isDestroyed: () => false,
    isLoading: () => page.loading,
    navigationHistory: {
      canGoBack: () => page.back,
      canGoForward: () => page.forward,
    },
  });
  for (const event of ["did-navigate", "page-title-updated", "destroyed"]) {
    guest.on(event, () => {
      told.push(event);
    });
  }
  // The stand-in has what following a guest reads of one, and no more.
  return { guest: guest as unknown as WebContents, page, told };
}

it("tells the window a guest's state ahead of each event that moved it", () => {
  const { guest, page, told } = guestInWindow();
  followGuestState(targetId, guest);

  page.url = "https://example.com/";
  page.title = "example.com";
  page.back = true;
  guest.emit("did-navigate");
  page.title = "Example";
  guest.emit("page-title-updated");
  // Nothing moved, so nothing is said.
  guest.emit("did-navigate");

  expect(told).toMatchInlineSnapshot(`
    [
      {
        "canGoBack": false,
        "canGoForward": false,
        "loading": false,
        "title": "",
        "url": "about:blank",
        "zoom": 1,
      },
      {
        "canGoBack": true,
        "canGoForward": false,
        "loading": false,
        "title": "example.com",
        "url": "https://example.com/",
        "zoom": 1,
      },
      "did-navigate",
      {
        "canGoBack": true,
        "canGoForward": false,
        "loading": false,
        "title": "Example",
        "url": "https://example.com/",
        "zoom": 1,
      },
      "page-title-updated",
      "did-navigate",
    ]
  `);
});

it("sends a change a listener put ahead of it makes with the event, and a later one after", async () => {
  const { guest, page, told } = guestInWindow();
  followGuestState(targetId, guest);
  told.length = 0;
  guest.prependListener("did-navigate", () => {
    page.zoom = 1.5;
  });
  guest.on("did-navigate", () => {
    page.back = true;
  });

  guest.emit("did-navigate");
  await Promise.resolve();

  expect(told).toMatchInlineSnapshot(`
    [
      {
        "canGoBack": false,
        "canGoForward": false,
        "loading": false,
        "title": "",
        "url": "about:blank",
        "zoom": 1.5,
      },
      "did-navigate",
      {
        "canGoBack": true,
        "canGoForward": false,
        "loading": false,
        "title": "",
        "url": "about:blank",
        "zoom": 1.5,
      },
    ]
  `);
});

it("tells the window of a change with no event when asked, and that a guest is gone", () => {
  const { guest, page, told } = guestInWindow();
  followGuestState(targetId, guest);
  told.length = 0;

  page.zoom = 0.9;
  publishGuestState(guest);
  publishGuestState(guest);
  guest.emit("destroyed");

  expect(told).toMatchInlineSnapshot(`
    [
      {
        "canGoBack": false,
        "canGoForward": false,
        "loading": false,
        "title": "",
        "url": "about:blank",
        "zoom": 0.9,
      },
      "destroyed",
      null,
    ]
  `);
});

it("leaves a page that is no webview's guest alone", () => {
  const page = Object.assign(new EventEmitter(), { id: 8 });
  // A popup's page, which has no window it is a guest of.
  followGuestState(targetId, page as unknown as WebContents);
  expect(page.eventNames()).toEqual([]);
});

it("tells the window a page is where its file moved, until it loads from elsewhere", () => {
  const { guest, page, told } = guestInWindow();
  page.url = "file:///garden/form.html";
  followGuestState(targetId, guest);
  const renamed = (from: string, to: string) => (url: string) =>
    url.replace(`/${from}/`, `/${to}/`);
  const urlTold = () => told.at(-1);

  noteGuestMoved(guest, renamed("garden", "yard"));
  expect(urlTold()).toMatchObject({ url: "file:///yard/form.html" });
  noteGuestMoved(guest, renamed("yard", "field"));
  expect(urlTold()).toMatchObject({ url: "file:///field/form.html" });

  // Another folder may take the old name once the page has gone on.
  forgetGuestMoved(guest);
  publishGuestState(guest);
  expect(urlTold()).toMatchObject({ url: "file:///garden/form.html" });
});
