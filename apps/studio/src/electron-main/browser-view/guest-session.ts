import { browserSessionDir } from "@/electron-main/lib/main-place";
import { app, BrowserWindow, session, type Session } from "electron";
import fs from "node:fs";
import path from "node:path";

import { applySpellCheckerLanguages } from "../lib/spellcheck-languages";
import { applyStandardUserAgent } from "../lib/user-agent";
import {
  blockedRequestResponse,
  cspResponse,
  enableContentBlocking,
} from "./content-blocking";
import { routeGuestDownloads } from "./downloads";
import { keepSessionCookies } from "./session-cookies";
import { lastWindowInputAt, mayOpenInAnotherApp } from "./external-app-links";
import { opensItsOwnPage } from "@/electron-main/lib/hosted-page";
import { askToOpenInAnotherApp } from "./external-app-prompt";
import {
  enableBrowserExtensions,
  listenForExtensionCommands,
  registerExtensionWindow,
} from "./extensions";
import { noteMainFrameRequest, resentFormOrigin } from "./form-resubmit";
import { mayEnterFullScreen } from "./full-screen-policy";
import { mayAskToShareScreen } from "./media-capture-policy";
import { dropScreenSharesOnLeave, shareScreensFrom } from "./screen-share";
import { attachGuestInteractions } from "./guest-interactions";
import { guests, hostOfGuest } from "./guest-registry";
import { noteHumanCheckResponse } from "./human-check";
import { log } from "./log";
import {
  grantedTo,
  handleMediaRequest,
  letAskToShareScreen,
  listenForPageCapture,
  originOf,
} from "./page-capture";
import { handleLocationRequest, hasLocation } from "./page-location";
import { listenForPageEdits } from "./page-edits";
import { listenForCommandMenuTaken } from "./command-menu-in-page";
import { listenForUnusedPageChords } from "./unused-page-chords";
import { pageCertificates } from "./page-certificates";
import { pageIdentities } from "./page-identity";
import { listenForPlayers, watchPlayer } from "./now-playing";
import { watchPageMedia } from "./page-media";
import { watchBusyPage } from "./busy-pages";
import { listenForPictureInPicture } from "./page-picture-in-picture";
import { listenForPageSize } from "./page-size";
import { holdUntil } from "./hold-requests";
import { refusePasskeys } from "./passkey-policy";
import { withCallStacksOn } from "./page-stack";
import {
  confineLocalPagesToTheirFolder,
  refuseLocalFilesIn,
} from "./local-file-policy";
import { getWorkspacePreferences } from "@/electron-main/stores/workspace/preferences";
import { askSaveWhileHeld } from "@/electron-main/windows/held-native";
import { contactGoogle } from "./search-engine";
import { guestWindowOpenHandler, isHttpUrl } from "./window-open-policy";

let configured: null | {
  cookiesRestored: Promise<void>;
  dir: string;
  session: Session;
} = null;

/**
 * The workspace's browser session, which every task guest and every window a
 * guest's page opens runs in, set up the first time it is asked for and
 * handed back as it is after that. Everything the session does for a page is
 * registered here, once: the guest registry that tells its contents apart,
 * the permission policy, the user agent, the local-file rule and ad blocking
 * (one request listener between them), ad blocking's CSP filters, the
 * passkey refusal and the note of a human check a response asks for (one
 * headers listener between them), and downloads.
 *
 * A process opens one workspace, so it has one browser profile; a second
 * folder asked for would be a second profile, which nothing here expects.
 */
export function configureGuestSession(profileDir: string): Session {
  if (configured) {
    if (configured.dir !== profileDir) {
      throw new Error(
        `The browser session is already open at ${configured.dir}, not ${profileDir}`,
      );
    }
    return configured.session;
  }
  // session.fromPath requires the directory to exist (Chromium opens the
  // profile in place), and the workspace's .instrument dir is made lazily.
  fs.mkdirSync(profileDir, { recursive: true });
  const guestSession = session.fromPath(profileDir, { cache: true });
  configured = {
    cookiesRestored: keepSessionCookies(
      guestSession,
      path.dirname(profileDir),
    ).catch((error: unknown) => {
      log.error("Could not restore the session cookies", error);
    }),
    dir: profileDir,
    session: guestSession,
  };

  // Before any contents exists in the session, so each one has a record from
  // its first navigation on. Every window in the session but a tab's guest is
  // one a guest's page opened: it keeps the open policy for the windows it
  // opens in turn, and never shows a file.
  guests.watchSession(
    guestSession,
    (contents) => (contents.getType() === "webview" ? "webview" : "popup"),
    (record) => {
      pageIdentities.follow(record.contents);
      watchPageMedia(record);
      watchPlayer(record);
      watchBusyPage(record);
      dropScreenSharesOnLeave(record.contents);
      record.contents.on("did-create-window", (window) => {
        registerExtensionWindow(window);
      });
      listenForExtensionCommands(record.contents);
      if (record.role === "popup") {
        refuseLocalFilesIn(record.contents);
        // A page's popup becomes a tab as it is made (`adoptPopup` in
        // manager.ts), in this same task, and has a tab's open policy and
        // menu from then on. One left a window of its own gets the open
        // policy, and the menu a tab's page has, for the window itself: it
        // has no tab to open a link in, and steps through its own history.
        setImmediate(() => {
          if (record.entry !== null || record.contents.isDestroyed()) {
            return;
          }
          record.contents.setWindowOpenHandler(guestWindowOpenHandler);
          attachGuestInteractions(record.contents, {
            mayOpen: isHttpUrl,
            step: (direction) => {
              const history = record.contents.navigationHistory;
              if (direction === "back") {
                history.goBack();
              } else {
                history.goForward();
              }
            },
          });
        });
      }
    },
  );

  // Notes each host's certificate as Chromium verifies it, for the site
  // card, and hands back Chromium's own verdict (-3), so which certificates
  // pass is untouched and a refused one still reaches `certificate-error`.
  guestSession.setCertificateVerifyProc((request, callback) => {
    pageCertificates.note(request.hostname, request.certificate);
    callback(-3);
  });

  // Electron auto-approves every permission request (camera, mic,
  // geolocation, notifications, ...) when no handler is set. There's no
  // browser chrome here to show a native prompt, so deny everything rather
  // than silently granting it to whatever site the guest navigates to. The
  // one exception is writing text to the clipboard, which ordinary browsers
  // grant without a prompt and which a page's copy button needs:
  // `navigator.clipboard.writeText` rejects under a denial, and most pages
  // swallow that rejection, so the button does nothing. Reading the clipboard
  // stays denied; a page overwriting it is a click the user made, a page
  // reading it is the user's clipboard handed over. Full screen goes only to
  // a tab a person is looking at and just used (`mayEnterFullScreen`): it
  // takes the whole window into full screen, onto a Space of its own on
  // macOS, and Chromium counts an agent's CDP click as the user gesture it
  // asks for. A page already in full screen may always ask again. Once it is
  // granted, Esc leaves it, and Electron puts the window in full screen and
  // stands the guest over all of it, then puts both back; on macOS the
  // window's pages are told again once its exit animation ends
  // (`full-screen-exit.ts`). A page no slot is showing is still taken back
  // out (`leaveFullScreen` in `browser-pool.ts`). A link to another app (`slack://`) goes to that app
  // when a person just used the tab, or the window showing it while no agent
  // was at work there, and says yes, or said its site always may. The microphone and camera are decided in `page-capture.ts`: a site
  // told always or never, an ask at the omnibar's mark after a person's
  // click in the tab, and refused otherwise.
  guestSession.setPermissionRequestHandler(
    (wc, permission, callback, details) => {
      if (permission === "media") {
        handleMediaRequest(
          wc,
          {
            isMainFrame: details.isMainFrame,
            ...("mediaTypes" in details && details.mediaTypes
              ? { mediaTypes: details.mediaTypes }
              : {}),
            ...("securityOrigin" in details && details.securityOrigin
              ? { securityOrigin: details.securityOrigin }
              : {}),
          },
          callback,
        );
        return;
      }
      if (permission === "geolocation") {
        handleLocationRequest(wc, callback);
        return;
      }
      if (permission === "fullscreen") {
        const record = guests.get(wc.id);
        const host = hostOfGuest(wc);
        const asked = {
          record,
          shown: record?.entry?.shown ?? false,
          windowFocused:
            !!host && !!BrowserWindow.fromWebContents(host)?.isFocused(),
        };
        const allowed = mayEnterFullScreen(asked);
        log.info(
          `full screen ${allowed ? "granted" : "refused"} guest=${wc.id} role=${record?.role ?? "none"} inFullScreen=${String(record?.htmlFullScreen ?? false)} shown=${String(asked.shown)} windowFocused=${String(asked.windowFocused)} inputAgoMs=${record?.userInputAt ? Date.now() - record.userInputAt : "never"}`,
        );
        callback(allowed);
        return;
      }
      // Sharing a screen or window: the session's display media handler
      // (`screen-share.ts`) asks which once this lets the page ask at all.
      if (permission === "display-capture") {
        const record = guests.get(wc.id);
        const host = hostOfGuest(wc);
        const asked = {
          record,
          shown: record?.entry?.shown ?? false,
          windowFocused:
            !!host && !!BrowserWindow.fromWebContents(host)?.isFocused(),
        };
        const allowed = mayAskToShareScreen(asked);
        log.info(
          `screen share ${allowed ? "may ask" : "refused"} guest=${wc.id} role=${record?.role ?? "none"} shown=${String(asked.shown)} windowFocused=${String(asked.windowFocused)} inputAgoMs=${record?.userInputAt ? Date.now() - record.userInputAt : "never"}`,
        );
        if (allowed) {
          letAskToShareScreen(wc, originOf(details.requestingUrl));
        }
        callback(allowed);
        return;
      }
      if (permission !== "openExternal") {
        callback(permission === "clipboard-sanitized-write");
        return;
      }
      const externalURL =
        "externalURL" in details ? (details.externalURL ?? "") : "";
      const record = guests.get(wc.id);
      if (record?.entry?.takeAppLink?.(externalURL, details.requestingUrl)) {
        callback(false);
        return;
      }
      const windowInputAt = lastWindowInputAt(hostOfGuest(wc)?.id);
      if (!mayOpenInAnotherApp(record, windowInputAt)) {
        const now = Date.now();
        log.info(
          `link to another app refused guest=${wc.id} scheme=${URL.parse(externalURL)?.protocol ?? "none"} role=${record?.role ?? "none"} tabInputAgoMs=${record?.userInputAt ? now - record.userInputAt : "never"} windowInputAgoMs=${windowInputAt ? now - windowInputAt : "never"}`,
        );
        callback(false);
        return;
      }
      // A shared page's own button to open it in Instrument: the person is in
      // it, so there is nothing to ask, and the link goes to this instance
      // rather than to whichever one the system gives the scheme.
      if (opensItsOwnPage(externalURL, details.requestingUrl)) {
        callback(false);
        app.emit("open-url", { preventDefault: () => undefined }, externalURL);
        return;
      }
      askToOpenInAnotherApp(wc, externalURL, details.requestingUrl).then(
        callback,
        () => {
          callback(false);
        },
      );
    },
  );
  // A page granted the microphone or camera in a tab sees them as granted
  // there (device names included) until the tab leaves for another origin,
  // and so the location.
  guestSession.setPermissionCheckHandler(
    (wc, permission, requestingOrigin) =>
      permission === "clipboard-sanitized-write" ||
      (permission === "media" &&
        !!wc &&
        grantedTo(wc, originOf(requestingOrigin))) ||
      (permission === "geolocation" && !!wc && hasLocation(wc)),
  );
  // The identity of stock Chrome for this engine on every page but the origins
  // `identity-exceptions.ts` lists, decided per top-level page and the same in
  // its requests and in the page (`page-identity.ts`).
  applyStandardUserAgent(guestSession, {
    identityOf: (details) => pageIdentities.requestIdentity(details),
    originOf: resentFormOrigin,
  });
  applySpellCheckerLanguages(guestSession);
  // A page asked for before its cookies are back would load signed out, and
  // could be given a new session in place of the one being restored.
  confineLocalPagesToTheirFolder(
    guestSession,
    holdUntil(configured.cookiesRestored, (details) => {
      noteMainFrameRequest(details);
      return blockedRequestResponse(details);
    }),
  );
  enableContentBlocking(guestSession, (id) => guests.isAdBlockExempt(id));
  refusePasskeys(guestSession, (details) => {
    noteHumanCheckResponse(details);
    return withCallStacksOn(details, cspResponse(details));
  });
  shareScreensFrom(guestSession);
  routeGuestDownloads(guestSession, guests, { askHeld: askSaveWhileHeld });
  enableBrowserExtensions(guestSession, extensionsDirOf(profileDir));
  listenForPageCapture();
  listenForPageEdits();
  listenForUnusedPageChords();
  listenForCommandMenuTaken();
  listenForPictureInPicture();
  listenForPlayers();
  listenForPageSize();
  const preferences = getWorkspacePreferences();
  if (preferences.get("searchEngine") === "google") {
    void contactGoogle(guestSession);
  }
  preferences.onDidChange("searchEngine", (engine) => {
    if (engine === "google") {
      void contactGoogle(guestSession);
    }
  });
  return guestSession;
}

/**
 * Resolves once the session cookies the last run kept are set back. At once
 * when no page has opened the session. Pages need not be held for it: their
 * requests wait on their own (`holdUntil`).
 */
export async function sessionCookiesRestored(): Promise<void> {
  await configured?.cookiesRestored;
}

/**
 * Turns the extensions on at launch, opening the browser's session if no
 * page has yet, so the window's buttons find them up rather than asking
 * before anything answers.
 */
export function startBrowserExtensions(): void {
  const profileDir = browserSessionDir();
  enableBrowserExtensions(
    configureGuestSession(profileDir),
    extensionsDirOf(profileDir),
  );
}

/** Where the store keeps what it installs: beside the profile, not in it. */
function extensionsDirOf(profileDir: string): string {
  return path.join(path.dirname(profileDir), "extensions");
}
