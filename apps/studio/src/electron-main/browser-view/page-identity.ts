import type { WebContents } from "electron";

import {
  identityForFrameOrigin,
  identityForUrl,
} from "../lib/identity-exceptions";
import { applyPageIdentity, type BrowserIdentity } from "../lib/user-agent";

type Contents = Pick<
  WebContents,
  "getURL" | "id" | "isDestroyed" | "on" | "once"
> & { debugger: Pick<WebContents["debugger"], "isAttached"> };

/**
 * Which identity each page in the browser session has, decided by the origin
 * its top-level page is on (`identityForUrl`), and kept the same in the page
 * and in its requests.
 *
 * A contents takes the identity of the address it is going to as a top-level
 * navigation starts and at each redirect, so the document that commits reads
 * the identity its own request carried. The page's half goes out at once
 * through `applyToPage` (CDP, which cancels nothing) when a debugger is
 * attached, and when one attaches later (`attached`). When the page loading
 * stops, it is set again from the address the main frame is on, for a
 * navigation that never committed.
 *
 * A request takes the identity by its own address when it is a top-level
 * navigation, redirect hops included, and otherwise the identity of the
 * contents that made it: subresources and subframes follow the top-level page,
 * as they do in any browser. The exception is a frame on an origin listed with
 * `inFrames`, whose own load and requests take that origin's identity whatever
 * page it is in. Any other request no contents made is `chrome`.
 */
export function createPageIdentities<C extends Contents>({
  applyToPage,
}: {
  applyToPage: (contents: C, identity: BrowserIdentity) => void;
}) {
  const identities = new Map<number, BrowserIdentity>();

  const identityOf = (id: number | undefined): BrowserIdentity =>
    (id === undefined ? undefined : identities.get(id)) ?? "chrome";

  function goingTo(contents: C, url: string) {
    const identity = identityForUrl(url);
    if (identityOf(contents.id) === identity) {
      return;
    }
    identities.set(contents.id, identity);
    if (!contents.isDestroyed() && contents.debugger.isAttached()) {
      applyToPage(contents, identity);
    }
  }

  return {
    /** Sends the page its identity once a debugger is attached to it. */
    attached(contents: C) {
      applyToPage(contents, identityOf(contents.id));
    },
    /**
     * Follows `contents` from its creation, before its first navigation.
     */
    follow(contents: C) {
      const { id } = contents;
      const onNavigation = (details: {
        isMainFrame: boolean;
        isSameDocument: boolean;
        url: string;
      }) => {
        if (details.isMainFrame && !details.isSameDocument) {
          goingTo(contents, details.url);
        }
      };
      contents.on("did-start-navigation", onNavigation);
      contents.on("did-redirect-navigation", onNavigation);
      // `getURL`, since `mainFrame` throws once the renderer is gone, and a
      // killed renderer (Reload on a page not responding) stops loading.
      contents.on("did-stop-loading", () => {
        if (!contents.isDestroyed()) {
          goingTo(contents, contents.getURL());
        }
      });
      contents.once("destroyed", () => {
        identities.delete(id);
      });
    },
    /**
     * Sets the identity of a contents whose first page is already on its way
     * (a popup), before a debugger attaches to it.
     */
    goingTo,
    identityOf,
    /** The identity a request in the browser session carries. */
    requestIdentity(details: {
      initiatorOrigin?: string;
      resourceType: string;
      url: string;
      webContentsId?: number;
    }): BrowserIdentity {
      if (details.resourceType === "mainFrame") {
        return identityForUrl(details.url);
      }
      const frameOrigin =
        details.resourceType === "subFrame"
          ? URL.parse(details.url)?.origin
          : details.initiatorOrigin;
      return (
        identityForFrameOrigin(frameOrigin) ?? identityOf(details.webContentsId)
      );
    },
  };
}

/** The browser session's one record of its pages' identities. */
export const pageIdentities = createPageIdentities<WebContents>({
  applyToPage: applyPageIdentity,
});
