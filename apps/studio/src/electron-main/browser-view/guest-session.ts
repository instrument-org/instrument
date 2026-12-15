import { getBrowserSessionDir } from "@instrument-org/workspace/electron";
import { BrowserWindow, session, type Session } from "electron";
import fs from "node:fs";
import path from "node:path";

import {
  onPrivateSessionEnd,
  onPrivateSessionStart,
  privatePartition,
} from "../lib/private-session";
import { applySpellCheckerLanguages } from "../lib/spellcheck-languages";
import { applyStandardUserAgent } from "../lib/user-agent";
import {
  blockedRequestResponse,
  cspResponse,
  enableContentBlocking,
  pageSiteOf,
} from "./content-blocking";
import { forgetPrivateDownloads } from "./download-list";
import { routeGuestDownloads } from "./downloads";
import { keepSessionCookies } from "./session-cookies";
import { lastWindowInputAt, mayOpenInAnotherApp } from "./external-app-links";
import {
  askToOpenInAnotherApp,
  forgetPrivateAppLinks,
} from "./external-app-prompt";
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
import { guests } from "./guest-registry";
import { noteHumanCheckResponse } from "./human-check";
import { log } from "./log";
import {
  forgetPrivateSiteCapture,
  grantedTo,
  handleMediaRequest,
  letAskToShareScreen,
  listenForPageCapture,
  originOf,
} from "./page-capture";
import { listenForPageEdits } from "./page-edits";
import { listenForUnusedPageChords } from "./unused-page-chords";
import { pageCertificates } from "./page-certificates";
import { pageIdentities } from "./page-identity";
import { watchPageMedia } from "./page-media";
import { watchBusyPage } from "./busy-pages";
import { listenForPictureInPicture } from "./page-picture-in-picture";
import { listenForPageSize } from "./page-size";
import { refusePasskeys } from "./passkey-policy";
import { withCallStacksOn } from "./page-stack";
import {
  isPrivateSession,
  isThirdPartyRequest,
  notePrivateSession,
  noteProfileSession,
  withoutHeader,
} from "./private-browsing";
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
 * The workspace's browser session, which every guest of a normal window and
 * every window such a guest's page opens runs in, set up the first time it
 * is asked for and handed back as it is after that. What every browser
 * session does for a page is set up by `configureBrowserSession`; this one
 * adds what only the workspace's profile keeps: its session cookies across
 * launches, the spelling languages, the extensions, and an early contact
 * with the search engine.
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
  noteProfileSession(guestSession);
  configureBrowserSession(guestSession, { isPrivate: false });
  applySpellCheckerLanguages(guestSession);
  enableBrowserExtensions(guestSession, extensionsDirOf(profileDir));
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
 * The private session's browser session, which every guest of a private
 * window and every window such a guest's page opens runs in: in memory, set
 * up as the private session starts, and starting one if none is under way
 * (`lib/private-session.ts`).
 */
export function privateGuestSession(): Session {
  const browserSession = session.fromPartition(privatePartition());
  configurePrivateSession(browserSession);
  return browserSession;
}

/**
 * The session a guest runs in: the private session's for a private window's
 * page, the workspace's profile otherwise.
 */
export function guestSessionFor({
  isPrivate,
  profileDir,
}: {
  isPrivate: boolean;
  profileDir: string;
}): Session {
  return isPrivate ? privateGuestSession() : configureGuestSession(profileDir);
}

/**
 * Sets up a private session's browser session once. Never its spelling
 * languages or download folder, which Electron writes to the `Preferences`
 * file it shares with the default session; no session cookies kept, and no
 * extensions, which Electron refuses in a session in memory.
 */
function configurePrivateSession(browserSession: Session) {
  if (isPrivateSession(browserSession)) {
    return;
  }
  notePrivateSession(browserSession);
  configureBrowserSession(browserSession, { isPrivate: true });
  if (getWorkspacePreferences().get("searchEngine") === "google") {
    void contactGoogle(browserSession);
  }
}

// A private session's browser starts with no cookies and a new id for each
// camera and microphone: clearing its cookies first resets the salt pages
// read device ids through. Its end cancels its downloads still running,
// forgets what its pages were told about sites, and clears everything the
// session kept, since Electron frees a session in memory only at quit.
onPrivateSessionStart(async (partition) => {
  const browserSession = session.fromPartition(partition);
  configurePrivateSession(browserSession);
  await browserSession.clearStorageData({ storages: ["cookies"] });
});
onPrivateSessionEnd(async (partition) => {
  forgetPrivateDownloads();
  forgetPrivateSiteCapture();
  forgetPrivateAppLinks();
  const browserSession = session.fromPartition(partition);
  await Promise.all([
    browserSession.clearStorageData(),
    browserSession.clearCache(),
  ]);
});

let isProcessListening = false;

/**
 * Registers what a browser session does for a page, once per session: the
 * guest registry that tells its contents apart, the permission policy, the
 * user agent, the local-file rule and ad blocking (one request listener
 * between them), ad blocking's CSP filters, the passkey refusal and the note
 * of a human check a response asks for (one headers listener between them),
 * screen sharing and downloads. A private session also goes without
 * third-party cookies, in the same listeners. What the process hears from
 * every page's preload is registered with the first session.
 */
function configureBrowserSession(
  guestSession: Session,
  { isPrivate }: { isPrivate: boolean },
) {
  // Before any contents exists in the session, so each one has a record from
  // its first navigation on. Every window in the session but a tab's guest is
  // one a guest's page opened: it keeps the open policy for the windows it
  // opens in turn, and never shows a file. A private page is none of the
  // extensions'.
  guests.watchSession(
    guestSession,
    (contents) => (contents.getType() === "webview" ? "webview" : "popup"),
    (record) => {
      pageIdentities.follow(record.contents);
      watchPageMedia(record);
      watchBusyPage(record);
      dropScreenSharesOnLeave(record.contents);
      if (!isPrivate) {
        record.contents.on("did-create-window", (window) => {
          registerExtensionWindow(window);
        });
        listenForExtensionCommands(record.contents);
      }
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
      if (permission === "fullscreen") {
        const record = guests.get(wc.id);
        const host = wc.hostWebContents;
        const asked = {
          record,
          shown: record?.entry?.shown ?? false,
          windowFocused:
            !!host &&
            !host.isDestroyed() &&
            !!BrowserWindow.fromWebContents(host)?.isFocused(),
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
        const host = wc.hostWebContents;
        const asked = {
          record,
          shown: record?.entry?.shown ?? false,
          windowFocused:
            !!host &&
            !host.isDestroyed() &&
            !!BrowserWindow.fromWebContents(host)?.isFocused(),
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
      const windowInputAt = lastWindowInputAt(wc.hostWebContents?.id);
      if (!mayOpenInAnotherApp(record, windowInputAt)) {
        const now = Date.now();
        log.info(
          `link to another app refused guest=${wc.id} scheme=${URL.parse(externalURL)?.protocol ?? "none"} role=${record?.role ?? "none"} tabInputAgoMs=${record?.userInputAt ? now - record.userInputAt : "never"} windowInputAgoMs=${windowInputAt ? now - windowInputAt : "never"}`,
        );
        callback(false);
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
  // there (device names included) until the tab leaves for another origin.
  guestSession.setPermissionCheckHandler(
    (wc, permission, requestingOrigin) =>
      permission === "clipboard-sanitized-write" ||
      (permission === "media" &&
        !!wc &&
        grantedTo(wc, originOf(requestingOrigin))),
  );
  // A request to another site than its tab's page's goes without cookies
  // in a private session, both ways.
  const isThirdParty = (details: {
    resourceType: string;
    url: string;
    webContentsId?: number;
  }) =>
    isPrivate &&
    isThirdPartyRequest({
      pageSite:
        details.webContentsId === undefined
          ? undefined
          : pageSiteOf(details.webContentsId),
      resourceType: details.resourceType,
      url: details.url,
    });
  // The identity of stock Chrome for this engine on every page but the origins
  // `identity-exceptions.ts` lists, decided per top-level page and the same in
  // its requests and in the page (`page-identity.ts`).
  applyStandardUserAgent(guestSession, {
    identityOf: (details) => pageIdentities.requestIdentity(details),
    originOf: resentFormOrigin,
    otherRequestHeaders: (details, headers) =>
      isThirdParty(details) ? withoutHeader(headers, "Cookie") : headers,
  });
  confineLocalPagesToTheirFolder(guestSession, (details) => {
    noteMainFrameRequest(details);
    return blockedRequestResponse(details);
  });
  enableContentBlocking(guestSession, (id) => guests.isAdBlockExempt(id));
  refusePasskeys(guestSession, (details) => {
    noteHumanCheckResponse(details);
    const response = withCallStacksOn(details, cspResponse(details));
    if (!isThirdParty(details)) {
      return response;
    }
    return {
      ...response,
      responseHeaders: withoutHeader(
        response.responseHeaders ?? details.responseHeaders ?? {},
        "Set-Cookie",
      ),
    };
  });
  shareScreensFrom(guestSession);
  routeGuestDownloads(guestSession, guests, { askHeld: askSaveWhileHeld });
  if (!isProcessListening) {
    isProcessListening = true;
    listenForPageCapture();
    listenForPageEdits();
    listenForUnusedPageChords();
    listenForPictureInPicture();
    listenForPageSize();
  }
}

/** The longest launch waits for the kept session cookies before pages load without them. */
const COOKIE_RESTORE_WAIT_MS = 2000;

/**
 * Resolves once the session cookies the last run kept are set back, or after
 * `COOKIE_RESTORE_WAIT_MS`, so the workspace starts, and its windows' pages
 * load, signed in. At once when no page has opened the session.
 */
export async function sessionCookiesRestored(): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  await Promise.race([
    configured?.cookiesRestored,
    new Promise<void>((resolve) => {
      timer = setTimeout(resolve, COOKIE_RESTORE_WAIT_MS);
    }),
  ]);
  clearTimeout(timer);
}

/**
 * Turns the extensions on at launch, opening the browser's session if no
 * page has yet, so the window's buttons find them up rather than asking
 * before anything answers.
 */
export function startBrowserExtensions(): void {
  const profileDir = getBrowserSessionDir();
  enableBrowserExtensions(
    configureGuestSession(profileDir),
    extensionsDirOf(profileDir),
  );
}

/** Where the store keeps what it installs: beside the profile, not in it. */
function extensionsDirOf(profileDir: string): string {
  return path.join(path.dirname(profileDir), "extensions");
}
