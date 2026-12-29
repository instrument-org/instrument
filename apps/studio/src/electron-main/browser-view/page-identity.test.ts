import type { WebContents } from "electron";

import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vitest";

import { createPageIdentities } from "./page-identity";

const SIGN_IN = "https://accounts.google.com/o/oauth2/auth?client_id=x";

type FakeContents = EventEmitter & {
  debugger: { isAttached: () => boolean };
  id: number;
  getURL: () => string;
  isDestroyed: () => boolean;
  url: string;
};

let nextId = 1;
function fakeContents({ attached = true } = {}) {
  const emitter = new EventEmitter();
  const debuggerState = { attached };
  const contents = Object.assign(emitter, {
    debugger: { isAttached: () => debuggerState.attached },
    id: nextId++,
    getURL: () => contents.url,
    isDestroyed: () => false,
    url: "about:blank",
  });
  // Electron throws here once the renderer is gone, as it is when a page not
  // responding is reloaded.
  Object.defineProperty(contents, "mainFrame", {
    get() {
      throw new Error(
        "Render frame was disposed before WebFrameMain could be accessed",
      );
    },
  });
  // The part of WebContents the record reads; the events are Electron's own
  // names and payloads.
  return { contents: contents as FakeContents & WebContents, debuggerState };
}

function navigation(
  url: string,
  more: Partial<{ isMainFrame: boolean; isSameDocument: boolean }> = {},
) {
  return { isMainFrame: true, isSameDocument: false, url, ...more };
}

function setUp() {
  const applyToPage = vi.fn();
  const identities = createPageIdentities<WebContents>({ applyToPage });
  const { contents, debuggerState } = fakeContents();
  identities.follow(contents);
  const sent = () => applyToPage.mock.calls.map(([, identity]) => identity);
  return { applyToPage, contents, debuggerState, identities, sent };
}

describe("page identities", () => {
  it("switches the page as a redirect enters the listed origin, and back on the way out", () => {
    const { contents, identities, sent } = setUp();
    contents.emit(
      "did-start-navigation",
      navigation("https://stackoverflow.com/users/login"),
    );
    expect(sent()).toEqual([]);

    contents.emit("did-redirect-navigation", navigation(SIGN_IN));
    expect(sent()).toEqual(["product-branded"]);
    expect(identities.identityOf(contents.id)).toBe("product-branded");

    // The sign-in sends the page back to the site that asked.
    contents.emit(
      "did-redirect-navigation",
      navigation("https://stackoverflow.com/users/oauth/google?code=x"),
    );
    expect(sent()).toEqual(["product-branded", "chrome"]);
  });

  it("leaves the identity alone for a subframe or a same-document navigation", () => {
    const { contents, sent } = setUp();
    contents.emit(
      "did-start-navigation",
      navigation(SIGN_IN, { isMainFrame: false }),
    );
    contents.emit(
      "did-start-navigation",
      navigation(SIGN_IN, { isSameDocument: true }),
    );
    expect(sent()).toEqual([]);
  });

  it("goes back to the committed page's identity when a navigation never commits", () => {
    const { contents, sent } = setUp();
    contents.url = "https://example.com/";
    contents.emit("did-start-navigation", navigation(SIGN_IN));
    contents.emit("did-stop-loading");
    expect(sent()).toEqual(["product-branded", "chrome"]);
  });

  it("sends a popup the identity of its first page when its debugger attaches", () => {
    const applyToPage = vi.fn();
    const identities = createPageIdentities<WebContents>({ applyToPage });
    const { contents: popup, debuggerState } = fakeContents({
      attached: false,
    });
    identities.follow(popup);

    identities.goingTo(popup, SIGN_IN);
    expect(applyToPage).not.toHaveBeenCalled();

    debuggerState.attached = true;
    identities.attached(popup);
    expect(applyToPage).toHaveBeenCalledExactlyOnceWith(
      popup,
      "product-branded",
    );
  });

  it("names an embedded player's own requests, and leaves the page around it alone", () => {
    const { contents, identities, sent } = setUp();
    contents.emit("did-start-navigation", navigation("https://example.com/"));
    const request = (
      resourceType: string,
      url: string,
      initiatorOrigin: string,
    ) =>
      identities.requestIdentity({
        initiatorOrigin,
        resourceType,
        url,
        webContentsId: contents.id,
      });
    const player = "https://www.youtube-nocookie.com";
    // The frame's load is the page's request, for the player's address.
    expect(
      request("subFrame", `${player}/embed/x`, "https://example.com"),
    ).toBe("product-branded");
    expect(request("xhr", "https://media.example.net/video", player)).toBe(
      "product-branded",
    );
    expect(
      request("image", `${player}/thumbnail.jpg`, "https://example.com"),
    ).toBe("chrome");
    // Listed for its top-level pages alone.
    expect(request("subFrame", SIGN_IN, "https://example.com")).toBe("chrome");
    expect(sent()).toEqual([]);
  });

  it("names a top-level request by its own address and every other by its page", () => {
    const { contents, identities } = setUp();
    contents.emit("did-start-navigation", navigation(SIGN_IN));
    const id = contents.id;
    expect(
      identities.requestIdentity({
        resourceType: "mainFrame",
        url: "https://example.com/",
        webContentsId: id,
      }),
    ).toBe("chrome");
    expect(
      identities.requestIdentity({ resourceType: "mainFrame", url: SIGN_IN }),
    ).toBe("product-branded");
    // The sign-in page's own scripts and frames, wherever they load from.
    expect(
      identities.requestIdentity({
        resourceType: "script",
        url: "https://www.gstatic.com/a.js",
        webContentsId: id,
      }),
    ).toBe("product-branded");
    expect(
      identities.requestIdentity({
        resourceType: "subFrame",
        url: "https://www.google.com/recaptcha/",
        webContentsId: id,
      }),
    ).toBe("product-branded");
    // No contents made it: a service worker's fetch, say.
    expect(
      identities.requestIdentity({ resourceType: "xhr", url: SIGN_IN }),
    ).toBe("chrome");
  });

  it("forgets a contents once it is destroyed", () => {
    const { contents, identities } = setUp();
    contents.emit("did-start-navigation", navigation(SIGN_IN));
    contents.emit("destroyed");
    expect(identities.identityOf(contents.id)).toBe("chrome");
  });
});
