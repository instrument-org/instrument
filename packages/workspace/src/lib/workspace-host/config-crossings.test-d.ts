import { describe, expectTypeOf, it } from "vitest";

import { type WorkspaceConfig } from "../../types";

/*
 * Every function the workspace config carries from main, sorted by how it
 * crosses to the host process (docs/plans/workspace-in-its-host-process.md).
 * Each table must name exactly the functions the config has, so a function
 * added to the config fails here until it is sorted.
 *
 * A synchronous function crosses as one of:
 * - `snapshot`: state main pushes as it changes, which the host reads
 *   synchronously.
 * - `host`: answered in the host from values it holds, with no call to main.
 * - `notice`: a one-way message to main, answered with nothing.
 * - `await`: a call the host waits on, so its callers become asynchronous.
 * - `subscription`: a listener, which becomes a stream of events from main.
 * - `unused`: on a type the config shares, never called by the workspace.
 *
 * The move to the host is done when the synchronous table names only
 * `snapshot`, `host` and `unused`: every `notice`, `await` and
 * `subscription` there leaves it as its function changes shape.
 *
 * An asynchronous function is a `call`, or `reshape` where an argument or
 * its answer carries a function, which no message can.
 */

type AnyFunction = (...args: never[]) => unknown;
type AsyncFunction = (...args: never[]) => Promise<unknown>;

/** Each function in `T`, by its dotted path, whose answer is a promise (`Async`) or is not. */
type FunctionPaths<
  T,
  Async extends boolean,
  Prefix extends string = "",
  Depth extends unknown[] = [],
> = Depth["length"] extends 4
  ? never
  : {
      [K in keyof T & string]-?: NonNullable<T[K]> extends AnyFunction
        ? NonNullable<T[K]> extends AsyncFunction
          ? Async extends true
            ? `${Prefix}${K}`
            : never
          : Async extends true
            ? never
            : `${Prefix}${K}`
        : NonNullable<T[K]> extends
              | bigint
              | boolean
              | number
              | readonly unknown[]
              | string
          ? never
          : NonNullable<T[K]> extends object
            ? FunctionPaths<
                NonNullable<T[K]>,
                Async,
                `${Prefix}${K}.`,
                [...Depth, unknown]
              >
            : never;
    }[keyof T & string];

type SyncPath = FunctionPaths<WorkspaceConfig, false>;
type AsyncPath = FunctionPaths<WorkspaceConfig, true>;

const SYNCHRONOUS = {
  answerTabAsk: "await",
  "apps.oauth.redirectUrl": "snapshot",
  "apps.oauth.relayRedirectUrl": "snapshot",
  "apps.oauth.relayTokenUrl": "snapshot",
  "browser.contentBlocking": "await",
  "browser.getLoadedDocumentUrl": "subscription",
  "browser.getTargetAddress": "snapshot",
  "browser.getTargetMeta": "snapshot",
  "browser.guestCost": "snapshot",
  "browser.isGuestAsleep": "snapshot",
  "browser.isGuestBusy": "snapshot",
  "browser.isGuestEdited": "snapshot",
  "browser.noteRestore": "notice",
  "browser.onTargetDestroyed": "subscription",
  "browser.pageTabCount": "snapshot",
  "browser.personInputAt": "snapshot",
  "browser.setAgentFileRoots": "await",
  "browser.sleepGuest": "notice",
  "browser.stopScreencast": "notice",
  "browser.subscribeEvents": "subscription",
  "browser.subscribeTitle": "subscription",
  "browser.tabSound": "await",
  "browser.tabsWithSoundNews": "snapshot",
  "browser.takeTabSoundNews": "await",
  captureException: "notice",
  chatTabOf: "snapshot",
  cloudServiceOf: "host",
  draftReleased: "notice",
  draftSent: "notice",
  getAIProviderConfigs: "snapshot",
  "hostedLimiter.setLimits": "unused",
  "hostedLimiter.snapshot": "snapshot",
  "imageModelCache.read": "snapshot",
  "imageModelCache.write": "notice",
  isDataless: "host",
  isFeatureOn: "snapshot",
  isHostedFeatureAvailable: "snapshot",
  isPlatformSearchForEveryModel: "snapshot",
  lookUpSentLinkTitles: "notice",
  mayKeepHistory: "snapshot",
  mayOfferFeedback: "snapshot",
  mayScheduleChats: "snapshot",
  mayShareActions: "snapshot",
  maySuggestNextMessage: "snapshot",
  "modelCache.read": "snapshot",
  "modelCache.write": "notice",
  "modelRoutes.read": "snapshot",
  "modelRoutes.remember": "notice",
  "modelRoutes.unavailable": "snapshot",
  readPersonHistory: "await",
  reportPlatformRefusal: "notice",
  "tablessPages.backToNoGroup": "notice",
  "tablessPages.keep": "notice",
  "tablessPages.list": "snapshot",
  "videoModelCache.read": "snapshot",
  "videoModelCache.write": "notice",
  windowForChat: "snapshot",
} as const satisfies Record<
  SyncPath,
  "await" | "host" | "notice" | "snapshot" | "subscription" | "unused"
>;

const ASYNCHRONOUS = {
  "appSettings.list": "call",
  "appSettings.set": "call",
  approximateLocation: "call",
  "apps.connections.get": "call",
  "apps.connections.list": "call",
  "apps.connections.remove": "call",
  "apps.connections.set": "call",
  "apps.disconnect": "call",
  "apps.getCredentials": "call",
  "apps.oauth.store.clearClientInformation": "call",
  "apps.oauth.store.clearTokens": "call",
  "apps.oauth.store.clearTransient": "call",
  "apps.oauth.store.getClientInformation": "call",
  "apps.oauth.store.getCodeVerifier": "call",
  "apps.oauth.store.getState": "call",
  "apps.oauth.store.getTokens": "call",
  "apps.oauth.store.saveClientInformation": "call",
  "apps.oauth.store.saveCodeVerifier": "call",
  "apps.oauth.store.saveState": "call",
  "apps.oauth.store.saveTokens": "call",
  "browser.closeTarget": "call",
  "browser.createTarget": "call",
  "browser.discardTarget": "call",
  "browser.humanCheck": "call",
  "browser.listTargets": "call",
  "browser.loadPage": "call",
  "browser.memoryLevel": "call",
  "browser.pageLayout": "call",
  "browser.sendCommand": "call",
  "browser.zoomOutForAgent": "call",
  browserHasSiteData: "call",
  defaultModelURI: "call",
  driveNames: "call",
  ensureOutputFolderIcon: "call",
  finderEntries: "call",
  getUser: "call",
  guideStepOf: "call",
  // Answers the release as a function: an acquire and a release by lease.
  "hostedLimiter.acquire": "reshape",
  imageModelURI: "call",
  isRefusedFile: "call",
  macAppAccess: "call",
  macosPromptOnScreen: "call",
  "printing.pagePictures": "call",
  "printing.pdfOfPage": "call",
  "printing.printSilently": "call",
  putBackFromTrash: "call",
  readBrowserSites: "call",
  refreshExpiredCredentials: "call",
  replaceRefusedCredential: "call",
  requestDownload: "call",
  resolveAlias: "call",
  trashItem: "call",
  trashItemUndoably: "call",
  videoModelURI: "call",
  webSearch: "call",
  // Answers `masked` as a function: a second call carrying the mask.
  "windowCamera.capture": "reshape",
  "windowCamera.pageShows": "call",
} as const satisfies Record<AsyncPath, "call" | "reshape">;

describe("the workspace config's crossings to the host", () => {
  it("sorts every function the config carries", () => {
    expectTypeOf<keyof typeof SYNCHRONOUS>().toEqualTypeOf<SyncPath>();
    expectTypeOf<keyof typeof ASYNCHRONOUS>().toEqualTypeOf<AsyncPath>();
  });
});
