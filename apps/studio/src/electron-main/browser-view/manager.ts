import path from "node:path";
import {
  AGENT_PAGE_LAYOUT_WIDTH,
  instrumentLinkOf,
  isInstrumentAddress,
} from "@instrument-org/shared";
import { opensBehindForAgent } from "@/shared/agent-app-link";
import {
  pageTextOfFrames,
  READ_PAGE_TEXT,
} from "@instrument-org/shared/page-text";
import {
  historyStandingOn,
  wholeHistory,
} from "@/electron-main/browser-view/guest-history";
import { createKeptHistories } from "@/electron-main/browser-view/kept-histories";
import { workspaceBrowserDir } from "@/electron-main/lib/get-workspace-folder";
import { publisher } from "@/electron-main/rpc/publisher";
import { keptOpenerOfTab } from "@/electron-main/stores/workspace/kept-state";
import {
  isHistoryOff,
  keepsHistory,
} from "@/electron-main/stores/workspace/preferences";
import { targetIdFromSidePanelPartition } from "@/shared/browser-extensions";
import { movedHostAddress } from "@/shared/file-url";
import {
  type BrowserGuestTarget,
  type GuestLastLoad,
  type PopupState,
  targetIdFromPartition,
} from "@/shared/browser";
import {
  createEventStream,
  DocumentChangedError,
  isPageWork,
  sendNoting,
  type PageReads,
  takeWhatIsLeft,
  USE_MARK_RETRY_MS,
} from "@instrument-org/workspace/browser";
import {
  type AbsolutePath,
  type BrowserTargetId,
  BrowserTargetIdSchema,
  StoreId,
} from "@instrument-org/workspace/schemas";
import {
  type BrowserConfig,
  type BrowserEvent,
  type BrowserTarget,
  type JudgedDocument,
} from "@instrument-org/workspace/workspace-host-protocol";
import {
  type PageWords,
  pageWordsOfFrames,
  READ_PAGE_WORDS,
} from "@/shared/page-words";
import {
  app,
  BrowserWindow,
  type BrowserWindowConstructorOptions,
  type Event as ElectronEvent,
  type InputEvent,
  type NavigationEntry,
  net,
  type WebContents,
  type WebContentsDidStartNavigationEventParams,
  WebContentsView,
  type WindowOpenHandlerResponse,
} from "electron";
import { noop, sleep, throttle } from "radashi";

import { isDrivenInstance } from "../windows/on-screen";
import { runGuestChordAheadOfPage } from "../menus/app-window";
import { pressMenuBarKey } from "../menus/menu-bar";
import { commandWindow } from "../windows/window-command";
import { carryAgentPointer } from "./agent-pointer";
import {
  forgetPickerHold,
  holdPickersForAgent,
  releasePickersToPerson,
  takesRefusedPicker,
} from "./agent-pickers";
import { hasUnsavedInput } from "./extension-open-tabs";
import { type DeviceEmulation, setDeviceEmulation } from "./device-emulation";
import { readEveryFrame } from "./frame-reads";
import {
  captureViewportFrame,
  holdCapture,
  releaseCapture,
  sendCommand,
} from "./dispatch-command";
import { printPageToPDF } from "./print-to-pdf";
import { captureDownloadWillBeginGuid, holdsDownloadEvent } from "./downloads";
import {
  activateExtensionTab,
  movePopupTab,
  registerExtensionTab,
  registerPopupTab,
  selectExtensionTab,
} from "./extensions";
import { isExtensionSidePanelAt } from "./extension-side-panels";
import {
  advanceEntry,
  type BrowserEntry,
  createEntry,
  destroyEntry,
  handleDetach,
  tellDetached,
  hasGuest,
  nextEntryPhase,
  subscribeEvents,
  TargetClosedError,
} from "./entry";
import {
  bouncesGuestFocus,
  createFocusGuard,
  isAgentDrivenCommand,
} from "./focus-guard";
import { adBlockingChanged, isBlocking } from "./content-blocking";
import { attachGuestInteractions } from "./guest-interactions";
import { forgetRasterBudget, hasDesiredGuestSurface } from "./guest-surface";
import {
  agentUsedPageLast,
  isPersonUse,
  forgetWindowInput,
  noteUserInput,
  noteWindowInput,
  personJustUsedTab,
  USER_INPUT_WINDOW_MS,
} from "./external-app-links";
import { resyncPagesAfterFullScreen } from "./full-screen-exit";
import { guests, isHeldForMedia } from "./guest-registry";
import {
  createCertificateExceptions,
  createCertificateRequests,
  createSignInRequests,
  guardGuestSecurity,
} from "./guest-security";
import { configureGuestSession } from "./guest-session";
import {
  mayGuestRest,
  mayGuestSleep,
  sleepGuest,
  wakeGuest,
} from "./guest-sleep";
import { createCoveredPages } from "./covered-pages";
import {
  noteRestored,
  noteTyped,
  signInAt,
  signInPending,
  takeAppHome,
  takeHttpsByDefault,
  takeRestored,
  takeTyped,
} from "./history-intents";
import { createHttpsFallback } from "./https-fallback";
import {
  createTabRecorder,
  type NavigationSnapshot,
  type TabRecorder,
} from "./history-recorder";
import { getHistoryStore } from "./history-store";
import { humanCheckOf, humanCheckPassed } from "./human-check";
import { loadSettled } from "./load-settled";
import { pageLayoutOf } from "./page-layout";
import { pageIdentities } from "./page-identity";
import {
  createSavedHistories,
  historyToSave,
  isSavable,
  SAVED_HISTORIES_FILE,
  type SavedHistory,
} from "./saved-histories";
import {
  createKeptSessionStorage,
  readSessionStorage,
  clearSessionStorage,
  restoreWithSessionStorage,
  TAB_SESSION_STORAGE_FILE,
} from "./tab-session-storage";
import { isAgentInput, isAgentKey } from "./agent-input";
import { lastAgentWork, noteAgentWork } from "./agent-work";
import {
  notePageOpening,
  notePageSentTo,
  notePageSession,
  notePageShown,
  sessionOfPage,
} from "./page-sessions";
import { enableFrameNetwork, noteFrameSession } from "./keyboard-without-focus";
import { createKeysForWindow, windowKeyTarget } from "./keys-for-window";
import { mayPageNavigateTo } from "./local-file-policy";
import { alarms } from "@instrument-org/shared/alarms";
import {
  isConnectionFailure,
  logConnectionFailureDetail,
} from "./load-failure-detail";
import { createFailedLoadRetry } from "./failed-load-retry";
import { askBeforeSendingFormAgain, notePageForm } from "./form-resubmit";
import { log } from "./log";
import { pageShownChanged } from "./now-playing";
import { checkWheel, noteWheelOnHiddenPage } from "./wheel-check";
import {
  agentDownloadsFolderNamed,
  followAgentDownloadsFolders,
  notePageFollowedLink,
  notePageOpenedTab,
  notePersonUsedTab,
} from "./workspace-browser";
import {
  askBeforeClosingPage,
  closePageAfterAsking,
  closingPageMayAskToLeave,
  guardPageLeaving,
  isDebuggerDialogEvent,
  pageDialogs,
  servePageDialogs,
  takePageDialogs,
  wouldPageAskToLeave,
} from "./page-dialogs";
import { guideWindow } from "./guide-window";
import {
  stageIntoDraft,
  unstageFromDraft,
  watchDrafts,
} from "@/electron-main/drafts/serve-drafts";
import { serveGuides } from "./page-guides";
import { readMemoryLevel } from "./memory-level";
import { followScriptOpens } from "./script-opens";
import { createSpareGuests, keepsSparePage } from "./spare-guests";
import { isWatchedInput, pageHangs } from "./page-hangs";
import { describeStack, readPageStack } from "./page-stack";
import { isCapturing } from "./page-capture";
import {
  isEdited,
  lastPutIn,
  isTypedCharacter,
  notePersonEdit,
  typedIntoFrame,
} from "./page-edits";
import { countGuestsWith, noteLoad, pageTabCount } from "../lib/load-note";
import { isModifierKey } from "@/shared/page-key";
import { pageKeyOfInput } from "./page-key";
import {
  openPopupAgentOverlay,
  type PopupAgentOverlayLook,
} from "./popup-agent-overlay";
import {
  forwardPopupEvents,
  leavePopupFullScreen,
  placePopupView,
  takeKeyboardFromNothing,
  movePopupKeyboard,
  popupState,
  publishPopupState,
} from "./popup-tabs";
import {
  applySiteZoom,
  rejoinSiteZoom,
  siteZoomKey,
  startPageZoom,
  zoomPageAlone,
  zoomPageForPerson,
} from "./site-zoom";
import { readPageSpot } from "./page-spot";
import { type PagePress, type PageSpot } from "@/shared/page-spot";
import { keepsSwipe } from "@/shared/trackpad-swipe";
import {
  followGuestState,
  forgetGuestMoved,
  movedGuestUrl,
  noteGuestMoved,
  publishGuestState,
} from "./guest-state";
import { pageKeepsOf, writePageState } from "./page-keeps";
import { createPutAwaySound } from "./put-away-sound";
import {
  agentArrives,
  allowSoundForPerson,
  allowSoundOnceShown,
  carrySound,
  copyMuted,
  forgetMuted,
  hasSoundNews,
  setMutedByAgent,
  setMutedByPerson,
  soundShown,
  soundState,
  startSound,
  takeSoundNews,
} from "./tab-sound";
import { noteCommandMenuKey } from "./command-menu-in-page";
import { offerChordToPage } from "./unused-page-chords";
import {
  isSignInTab,
  noteSignInCommit,
  noteSignInOpened,
  noteSignInPage,
} from "./sign-in-cookies";
import {
  guestWindowOpenHandler,
  isBlankPopup,
  isFileUrl,
  needsOwnTab,
  newTabOpenOf,
  newWindowOpenOf,
  pageAddressOfLink,
  isForAnotherApp,
  sameTabNavigationUrl,
} from "./window-open-policy";

/** How long a page asked to zoom out for the agent may take to lay out again. */
const ZOOM_OUT_WAIT_MS = 1500;
/** How often it is read meanwhile. */
const ZOOM_OUT_POLL_MS = 100;

// How long createTarget waits for the renderer to mount the guest `<webview>`
// and Electron to fire `did-attach-webview`. The app window's renderer is alive
// whenever the agent runs, so attach normally completes in well under a second;
// the timeout only fires if no renderer is available to host the guest.
const ATTACH_TIMEOUT_MS = 15_000;

// How long a window waits on a page handed to it before showing what there is.
const PAGE_LOAD_WAIT_MS = 2000;
// How long before a navigation starts an agent's command still claims it.
// Electron says nothing about who started a navigation, so it is read off
// the agent's own traffic: a command arrives just before the click or the
// navigate it causes. A page's own script that navigates later than this
// after an agent's click is counted as the person's.
const AGENT_NAVIGATION_TAIL_MS = 2000;

// How long after an agent's last command its page stays in the window it is in.
const AGENT_KEEPS_GUEST_MS = 30_000;

const agentCommandTimers = new WeakMap<
  BrowserEntry,
  ReturnType<typeof setTimeout>
>();

// How long a guest brought over from another window waits on its page.
const RESTORE_WAIT_MS = 5000;
// How long after a page commits its guest's history is read for the page it
// left: Chromium hears where that page was scrolled as it unloads, a moment
// after the new one commits.
const LEFT_PAGE_STATE_MS = 150;

/** The isolated world a page is asked in whether it keeps a swipe. */
const SWIPE_WORLD = 1085;

/** How often the live pages' `sessionStorage` is read for the next launch. */
export const SESSION_STORAGE_READ_MS = 10_000;
// How long a page just parked may keep the keyboard before a key reaching it
// counts as taken: the pool waits 500 ms for a page moving between slots
// (`SLOT_MOVE_SETTLE_MS` in `page-keyboard.ts`), and its report of the park
// arrives a moment before the keyboard leaves.
const PARKED_KEYBOARD_SETTLE_MS = 1000;
/** How often a window is told, at most, that the person types in its page. */
const TYPED_TOLD_EVERY_MS = 100;
// How long a spare the window took for a tab waits on that tab's open before
// it is closed as one whose tab never came.
const SPARE_TAKEN_WAIT_MS = 10_000;
// How long a spare has stood, its guest up, before what it costs is logged.
const SPARE_COST_AFTER_MS = 30_000;

const GUEST_PRELOAD = path.join(
  import.meta.dirname,
  "../browser-guest/preload.cjs",
);

/** Puts a popup where it goes: `isLoaded` for one whose page is up already, and the rest, whose page is still to be made at `url`. */
export type PopupPlace = (popup: {
  isLoaded: boolean;
  tabId: StoreId.Tab;
  url: string;
}) => void;

/** Making a page's guest, putting it to sleep, and ending it. */
interface GuestsMade {
  closeTarget: (targetId: BrowserTargetId) => Promise<void>;
  /** Closes a tab's guest while its tab stays, to come back as it is next shown. A page a window shows is kept. */
  discardTarget: (targetId: BrowserTargetId) => Promise<void>;
  /**
   * Stops a guest drawing while no slot shows it: no frames, no animation
   * frames, throttled timers, its page kept as it is. The next command sent to
   * it, or the window showing it, wakes it. Ignored for a guest the window
   * shows, in HTML full screen, or busy (`isGuestBusy`).
   */
  sleepGuest: (targetId: BrowserTargetId) => void;
  createTarget: (
    targetId: BrowserTargetId,
    partitionDir: AbsolutePath,
    /**
     * The window the call came from, whose renderer mounts a guest made for
     * it, and whether that window takes a guest another window has: `parked`
     * unless the other window is showing it, `always` either way.
     */
    host?: { take?: "always" | "parked"; webContentsId: number },
    /**
     * Where the tab stands. A guest discarded there comes back with the pages
     * behind it.
     */
    restoreUrl?: string,
  ) => Promise<void>;
}

/** What an agent reaches of the browser. Which pages a window draws is the page clocks' to say (`page-clocks.ts`). */
type AgentsBrowser = Omit<BrowserConfig, "pageSight">;

export interface BrowserViewManager {
  // Register the `<webview>` attach lifecycle on a window's webContents.
  // Called once the window exists, whether or not a workspace has started:
  // the manager is the app's, so a window opened during setup hosts the
  // guests of the workspace setup starts.
  bindHost: (
    host: WebContents,
    options?: { isHidden?: boolean; isSpare?: () => boolean },
  ) => void;
  // Has `open` called when a page needs a window to mount it and no window
  // is live to take it, so one can be made for it (`page-host.ts`).
  whenNoHost: (open: () => void) => void;
  // Has `changed` called as a page on a window out of sight goes somewhere
  // or takes a title, which no window hears to keep its tab current:
  // `isNewDocument` for a navigation, as the guest says, and none for a title.
  whenHiddenPageChanges: (
    changed: (page: {
      isNewDocument?: boolean;
      targetId: BrowserTargetId;
      title: string;
      url: string;
    }) => void,
  ) => void;
  // Has `placeOf` asked, as a page opens another, where what it opens goes
  // when main places it, which is always an agent's: the manager hands it
  // there in place of the window's word of it. `byAgent` is whether an agent
  // was the last to use the page. `screenPlaceOf` says the same for a screen of
  // the app its page links to: the tab it opens after when the page has none of
  // its own, and nothing when no window can open it.
  whenAgentPageOpens: (
    placeOf: (
      opener: BrowserTargetId,
      use: { byAgent: boolean },
    ) => PopupPlace | undefined,
    screenPlaceOf?: (opener: BrowserTargetId) => undefined | { after?: string },
  ) => void;
  // Whether a person has used any of these pages.
  isPageUsed: (targets: readonly BrowserTargetId[]) => boolean;
  // Whether a person has clicked, tapped, typed or scrolled in the page since
  // its guest was made.
  isPageUsedByPerson: (target: BrowserTargetId) => boolean;
  // What an agent reaches of the browser, and what only main does with it:
  // it makes each page's guest, reads what keeps it, puts it to sleep and
  // ends it.
  browser: AgentsBrowser & GuestsMade & PageReads;
  // Sends a guest to an address on the app's own behalf: a page the person
  // opened, or one brought back to where its tab was. Unlike
  // `browser.sendCommand`, it does not count as an agent working in the
  // page, so another window may still take it. Resolves as the page commits
  // or fails.
  loadPage: (targetId: BrowserTargetId, url: string) => Promise<void>;
  // `browser` as one link to the workspace's host process reaches it, until
  // `closed` fires as the link closes: then the streams it reads of the
  // guests end, so its agents leave the pages they were attached to as they
  // do when they end themselves (`BrowserConfig.attach`).
  browserOverLink: (closed: AbortSignal) => AgentsBrowser;
  // Every target a guest is kept for, a spare's included: each one
  // `browser.getTargetMeta` answers for.
  targetIds: () => BrowserTargetId[];
  // Every target whose guest is up, its first load settled: what a
  // `browser.createTarget` of it has resolved for. A spare is none yet.
  guestsUp: () => BrowserTargetId[];
  // Has `changed` called as what `browser`'s synchronous reads answer may
  // have changed: a guest made, gone, put to sleep or woken; a page
  // committing, moving within itself or failing to load; its sound starting
  // or stopping; DevTools opening or closing on it; a person's input in it;
  // and the answer to each call through `browserOverLink` that can change
  // them. Answers what stops it.
  onGuestsChanged: (changed: () => void) => () => void;
  // Calls `listener` once the target's guest is destroyed, at once for a
  // target with none; answers what stops it.
  onTargetDestroyed: (
    targetId: BrowserTargetId,
    listener: () => void,
  ) => () => void;
  // The targets one window's renderer mounts and whether each guest has
  // attached yet. Its pool mounts a guest for every id; the UI treats only
  // attached ones as live.
  getTargets: (webContentsId: number) => BrowserGuestTarget[];
  // The targets other windows' renderers mount, and whether each shows its
  // page: what a window showing that tab says instead of opening it.
  getTargetsElsewhere: (
    webContentsId: number,
  ) => { canTake: boolean; isInUse: boolean; targetId: BrowserTargetId }[];
  // Whether a window's renderer mounts this target, so that what is asked of
  // its guest goes to that window alone.
  isHostOf: (webContentsId: number, targetId: BrowserTargetId) => boolean;
  // A close the person asked for, of these tabs' pages or of every page one
  // window (`hostId`) or the app shows: each page that may ask runs its
  // `beforeunload` in turn, and only one that holds the close up is brought
  // up in its window and asked, as Chromium does. A page in the
  // window out of sight is not asked. True to close; false once one page's
  // leave question was answered Stay on Page.
  askBeforeClosingPages: (
    closing:
      | { hostId: number }
      | { targetIds: readonly BrowserTargetId[] }
      | "all",
  ) => Promise<boolean>;
  // The guest goes to this window now, as its tab does, with nothing left for
  // the windows to settle between them. Resolves with its page loaded
  // there, or once that is no longer worth waiting for.
  handOffGuest: (
    targetId: BrowserTargetId,
    webContentsId: number,
  ) => Promise<void>;
  // Every page one window's renderer mounts, to another, for a window on its way
  // out with an agent or a person still having use for them. The window closing
  // takes its pages with it, as it does those `staying`, so it waits for this.
  handOffGuestsOf: (
    fromWebContentsId: number,
    toWebContentsId: number,
    staying: readonly BrowserTargetId[],
  ) => Promise<void>;
  // Apply (or, with `device: null`, clear) device emulation on a guest via
  // CDP -- the panel's "View As" menu. See device-emulation.ts for why
  // this is safe here (the caller always computes scale from live bounds and
  // only offers a few bounded, real device sizes) when the same CDP method is
  // refused outright for agent-browser callers.
  setEmulatedDevice: (
    targetId: BrowserTargetId,
    device: DeviceEmulation | null,
  ) => void;
  // Record renderer-reported DOM focus/blur on a guest's `<webview>` element,
  // which is what tells a person taking the guest from focus the agent's own
  // command caused. `webContents.isFocused()` is unreliable for `<webview>`
  // guests (it can get stuck `true` after focus moves to a plain host-page
  // element). `byPerson` is the window's word that it holds the page as the
  // person's: they went to its tab or side, which it may be while an agent's
  // command holds the page.
  setGuestFocus: (
    targetId: BrowserTargetId,
    focused: boolean,
    options?: { byPerson?: boolean },
  ) => void;
  // A popup's page, for the window's handle on it, and its state; null for a
  // target that is not a popup.
  popupOf: (
    targetId: BrowserTargetId,
  ) => null | { page: WebContents; state: PopupState };
  // Show a popup's view over the slot showing its tab, in the window's
  // pixels, or hide it.
  placePopup: (
    targetId: BrowserTargetId,
    bounds: null | { height: number; width: number; x: number; y: number },
  ) => void;
  // Move the keyboard into a popup's page a slot shows, or from it back to
  // its window's page; nothing for a target that is not a popup.
  movePopupKeyboard: (targetId: BrowserTargetId, intoPage: boolean) => void;
  // Lay the agent's overlay over a popup's view (`popup-agent-overlay.ts`)
  // until the returned close; null for a target that is not a popup.
  overlayPopup: (
    targetId: BrowserTargetId,
    look: PopupAgentOverlayLook,
    onDismiss: () => void,
  ) => null | (() => void);
  // Record whether a slot in the window shows a guest or the pool parks it,
  // as the renderer pool reports each change.
  setGuestShown: (targetId: BrowserTargetId, shown: boolean) => void;
  /** A window's word on whether any of it can be seen: not while minimized or covered. */
  setWindowInView: (webContentsId: number, inView: boolean) => void;
  // Record whether a window shows a tab's notice of a failed load, the tab
  // being up, as the notice reports.
  setFailureShown: (targetId: BrowserTargetId, shown: boolean) => void;
  // A window took its spare guest for a tab it is opening, as its pool
  // reports: the spare is closed unless that tab's open reaches main soon.
  spareTaken: (targetId: BrowserTargetId) => void;
  // Keep a guest's history, standing on its page at `url`, for the guest that
  // comes back there as `as`. With `leaving` the guest's own is then cleared.
  keepHistoryFor: (input: {
    as: BrowserTargetId;
    leaving: boolean;
    targetId: BrowserTargetId;
    url: string;
  }) => Promise<void>;
  // Close a closed tab's page as `closeTarget` does, keeping its history and
  // `sessionStorage` for a reopen of the tab (`reopenPage`).
  closeForReopen: (targetId: BrowserTargetId) => Promise<void>;
  // Whether a guest has yet to come up on the history it was given back, so
  // it reads as blank and is not to be sent anywhere.
  isComingBack: (targetId: BrowserTargetId) => boolean;
  // Hand what a closed tab's page kept to the page the reopened tab shows,
  // which goes by an id of its own.
  reopenPage: (from: BrowserTargetId, to: BrowserTargetId) => void;
  // Forget what is kept of a page no tab can bring back: not saved from now,
  // and gone once a reopen or an Undo has had time to ask for it.
  // Answers what calls it off, for a page a tab has again by then.
  forgetKeptPage: (targetId: BrowserTargetId) => () => void;
  // Forget a guest's history but for the page it is on.
  clearHistoryOf: (targetId: BrowserTargetId) => void;
  // Load each page on a file `where` puts somewhere else from there. Its
  // earlier pages may name files that are gone, so its history goes. One
  // with unsaved input stays as it is until it is next loaded, by a reload
  // say, which goes to where the file is.
  movePages: (where: (hostPath: string) => string) => void;
  // The same for one page, whose file another program moved.
  movePage: (
    targetId: BrowserTargetId,
    where: (hostPath: string) => string,
  ) => void;
  // Zoom a guest for the agent's side, keeping its zoom to its own tab from
  // then on rather than to every page of its site, so it never reaches the
  // person's own tabs on the same site. One call, so the zoom is never set
  // while the guest still shares its site's.
  zoomGuestAlone: (targetId: BrowserTargetId, factor: number) => void;
  // Put a guest the agent's side zoomed on its own back on its site's zoom.
  rejoinSiteZoom: (targetId: BrowserTargetId) => void;
  // What is at a point of a guest's local page, the point from the page's
  // corner; null for any other page.
  readPageSpot: (
    targetId: BrowserTargetId,
    press: PagePress,
  ) => Promise<null | PageSpot>;
  // Whether a guest's page keeps a sideways swipe at a point of it for
  // itself (`keepsSwipe`), the point from the page's corner in the window's px.
  pageKeepsSwipe: (
    targetId: BrowserTargetId,
    at: { x: number; y: number },
  ) => Promise<boolean>;
  // Whether a guest's page zooms itself (Chromium's PDF viewer, in `manual`
  // zoom mode), whose zoom is the viewer's own fit rather than a page zoom.
  zoomsItself: (targetId: BrowserTargetId) => boolean;
  // Zoom a guest for the person, which zooms every page of its site, as a
  // browser does, and is remembered for the site (`site-zoom.ts`).
  zoomGuest: (targetId: BrowserTargetId, factor: number) => void;
  // Let a guest play sound, as a page the person opened from the window
  // does (every guest starts muted), from when a slot first shows it.
  allowSound: (targetId: BrowserTargetId) => void;
  // Mute or unmute guests for the person, from a speaker they clicked: only
  // they can unmute a page they muted (`tab-sound.ts`).
  setSoundMutedByPerson: (
    targetIds: readonly BrowserTargetId[],
    muted: boolean,
  ) => void;
  // The text of a guest's page as the person sees it, frames it embeds
  // included, as a window reads it for an agent; undefined for a guest that
  // is not up or did not answer.
  readPageText: (targetId: BrowserTargetId) => Promise<string | undefined>;
  // Resolves once the document a guest's main frame is loading is ready to
  // read, at once for a guest not loading one, after `waitMs` at most.
  pageLoaded: (targetId: BrowserTargetId, waitMs: number) => Promise<void>;
  // What is selected in a guest's page and the text field its cursor is in,
  // in whichever frame they are, for a message sent beside it; undefined
  // for a guest that is not up or did not answer.
  readPageWords: (targetId: BrowserTargetId) => Promise<PageWords | undefined>;
  // Which pages the tabs keep only as a step of a tab's history, every
  // window's; one of them making sound is closed (`put-away-sound.ts`).
  setGuestsPutAway: (targetIds: readonly BrowserTargetId[]) => void;
  // Trust the certificate a tab's page was last refused, when it was for
  // `url`'s site, and load `url` again under it: "Continue" on the page that
  // says the connection isn't private. False when there is none to trust.
  continueDespiteCertificate: (
    targetId: BrowserTargetId,
    url: string,
  ) => boolean;
  // Re-enable warnings on a site whose certificate a person let through, and
  // load its tabs again so they meet the warning. False when it had none.
  reenableCertificateWarnings: (host: string) => Promise<boolean>;
  // How a tab's last page load ended, for a panel that started listening to
  // its guest after it did: a guest's first load can fail before the panel
  // showing it has its listeners on.
  lastLoadOf: (targetId: BrowserTargetId) => GuestLastLoad | null;
  // The tabs still on a page that could not be reached, every window's.
  unreachedTargets: () => BrowserTargetId[];
  // Record focus returning to any element in the host renderer.
  setHostFocus: () => void;
  // Whether a guest that took the keyboard from its window holds it for an
  // agent's command, which hands it back. False for one a person took, or
  // that took it itself.
  returnsKeyboard: (targetId: BrowserTargetId) => boolean;
  // Write every tab's history for the next launch at once, while the guests
  // are still up, and nothing after: a quit's first step.
  saveHistoriesForQuit: () => void;
  // Forget the `sessionStorage` of the origins `isForgotten` names, every
  // origin's where it names none, in the live pages and as kept for each
  // tab's next guest, for clearing the browser's site data.
  forgetSessionStorage: (
    isForgotten?: (origin: string) => boolean,
  ) => Promise<void>;
  // Whether any page would ask before it is left, with nothing shown
  // (`wouldPageAskToLeave`).
  wouldPagesAskToLeave: () => Promise<boolean>;
  // When a person last put something into any page that a restart may not
  // bring back (`lastPutIn`).
  pagesLastPutIn: () => number | undefined;
  // The pages gone whose history is kept for their tab to come back with.
  keptPages: () => BrowserTargetId[];
  // Close every tab's page for an approved quit, running its unload as a
  // tab's close does, once its `sessionStorage` is read and saved for the
  // next launch. Settles once every page is gone.
  closePagesForQuit: () => Promise<void>;
  // Close the pages a window mounts as the window closes, running their
  // unload as a tab's close does, the window mounting none again. Each page's
  // history and `sessionStorage` are kept for its tab to come back with.
  // Settles once they are gone, or after PAGE_CLOSE_MS.
  closePagesOfWindow: (hostId: number) => Promise<void>;
  teardown: () => void;
}

let managerInstance: BrowserViewManager | undefined;

/**
 * How long what is kept of a page outlives the last tab that could bring it
 * back: past the minute and two seconds the Undo of a chat's delete can be
 * taken (`undo-offers.ts` in the workspace package), whose tabs are on no
 * closed list. A reopen that takes its tab off the list first needs a moment
 * of it.
 */
const REOPEN_ASK_MS = 65_000;

/** How long a closing tab's page gets to run its leave handlers before its guest goes anyway. */
const PAGE_CLOSE_MS = 1000;

/** Whether a guest has a page running, one that can run its leave handlers. */
function hasLivePage(guest: WebContents) {
  return !guest.isDestroyed() && !guest.isCrashed();
}

/** How each tab's last main-frame load ended, until its next one starts. */
const lastLoads = new WeakMap<BrowserEntry, GuestLastLoad>();

/** When each tab's current main-frame load started, for its failure's log line. */
const loadStarts = new WeakMap<BrowserEntry, number>();

/** The tabs whose notice of a failed load a window shows now. */
const failuresShown = new WeakSet<BrowserEntry>();

/** Each tab's reloads of a page that failed to load (`failed-load-retry.ts`). */
const failedLoadRetries = new WeakMap<
  BrowserEntry,
  ReturnType<typeof createFailedLoadRetry>
>();

/** The sign-ins the window's tabs are waiting on, which the window draws. */
export const guestSignIns = createSignInRequests(() => {
  publisher.publish("browser.sign-ins-changed", null);
});

/** The sites the window's tabs are waiting on a certificate pick for, which the window draws. */
export const guestCertificateRequests = createCertificateRequests(() => {
  publisher.publish("browser.certificate-requests-changed", null);
});

/** The certificates a person chose to trust anyway, for as long as the app runs. */
export const certificateExceptions = createCertificateExceptions(() => {
  publisher.publish("browser.certificate-exceptions-changed", null);
});

// Whether the host renderer is showing a guest: `parked` when it or an
// ancestor is at the pool's near-zero parking opacity, `offscreen` when laid
// out outside the window, `missing` when no mounted webview holds it.
const describeTabScript = (guestId: number) => `(() => {
  const webview = [...document.querySelectorAll("webview")].find((w) => {
    try { return w.getWebContentsId() === ${guestId}; } catch { return false; }
  });
  if (!webview) return "missing";
  for (let el = webview; el; el = el.parentElement) {
    if (Number(getComputedStyle(el).opacity) < 0.01) return "parked";
  }
  const r = webview.getBoundingClientRect();
  const onScreen = r.right > 0 && r.bottom > 0 && r.left < innerWidth && r.top < innerHeight;
  return onScreen ? "shown" : "offscreen";
})()`;

function createBrowserViewManager(): BrowserViewManager {
  const entries = new Map<BrowserTargetId, BrowserEntry>();
  /**
   * When the workspace was last told the person used each page, so input in
   * a page already told of reads no opener and tells nothing, as the
   * workspace read the opener only for a tab whose use was not on record.
   * Told again once `USE_MARK_RETRY_MS` has passed, when the workspace tries
   * a mark that failed again, and forgotten as the page goes.
   */
  const personUseToldAt = new Map<BrowserTargetId, number>();
  // The agent's overlay over each popup that has one, placed with it.
  const popupOverlays = new Map<
    BrowserTargetId,
    ReturnType<typeof openPopupAgentOverlay>
  >();
  followAgentDownloadsFolders();
  servePageDialogs({
    dialogs: pageDialogs,
    entryOf: (guestId) => guests.entryOf(guestId),
    personUsedAt: (guestId) => guests.get(guestId)?.userInputAt,
  });
  serveGuides({
    drafts: {
      stage: stageIntoDraft,
      unstage: unstageFromDraft,
      watch: watchDrafts,
    },
    entryOf: (guestId) => guests.entryOf(guestId),
    personUsedAt: (guestId) => guests.get(guestId)?.userInputAt,
    windows: guideWindow,
  });
  countGuestsWith(() => {
    const counts = { asleep: 0, live: 0, shown: 0 };
    for (const entry of entries.values()) {
      if (!entry.webContents || entry.webContents.isDestroyed()) {
        continue;
      }
      counts[entry.asleep ? "asleep" : "live"]++;
      if (entry.shown) {
        counts.shown++;
      }
    }
    return counts;
  });
  // The window a guest nothing asked for in particular goes to: the one last
  // in front.
  let frontHost: null | WebContents = null;
  const liveHosts = new Set<WebContents>();
  // A spare window draws the tabs a drag gives it while nothing has changed
  // hands, and the drag says which pages come over. It is no window to go to, and
  // a page it happens to show is not one it gets to take.
  const spareChecks = new Map<number, () => boolean>();
  const isSpareHost = (id: number) => spareChecks.get(id)?.() ?? false;
  // A window kept out of sight to mount pages while no window is open
  // (`page-host.ts`): the front host only while no other is live, and any
  // window showing one of its pages takes it without asking.
  const hiddenHosts = new Set<number>();
  // Windows whose pages are closing as the window does (`closePagesOfWindow`)
  // or the app quits (`closePagesForQuit`), which mount no page again before
  // they go.
  const closingHosts = new Set<number>();
  // Called when a page has no window to go to (`whenNoHost`).
  let openHost: (() => void) | undefined;
  // Where what an agent's page opens goes, when main places it (`whenAgentPageOpens`).
  let agentPopupPlace:
    | Parameters<BrowserViewManager["whenAgentPageOpens"]>[0]
    | undefined;
  // Where a screen of the app an agent's page links to goes (`whenAgentPageOpens`).
  let agentScreenPlace: Parameters<BrowserViewManager["whenAgentPageOpens"]>[1];
  // Called as a page on a window out of sight changes (`whenHiddenPageChanges`).
  let hiddenPageChanged:
    | Parameters<BrowserViewManager["whenHiddenPageChanges"]>[0]
    | undefined;
  /** What a page is in the middle of that keeps it drawing. */
  const doingOf = (entry: BrowserEntry, guest: WebContents) => ({
    busy: browser.isGuestBusy(entry.targetId),
    fullScreen: guests.get(guest.id)?.htmlFullScreen ?? false,
  });
  const coveredPages = createCoveredPages({
    mayRest: (entry) => {
      const guest = entry.webContents;
      return (
        guest !== null &&
        !guest.isDestroyed() &&
        mayGuestRest(entry, doingOf(entry, guest))
      );
    },
    pages: () => entries.values(),
  });
  // The window whose renderer mounts a target, settled on it for good as soon
  // as there is a window to ask.
  const hostIdOf = (entry: BrowserEntry) => {
    entry.hostId ??= frontHost?.id ?? null;
    return entry.hostId;
  };
  const hostOf = (targetId: BrowserTargetId) => {
    const entry = entries.get(targetId);
    const id = entry && hostIdOf(entry);
    if (id === null || id === undefined) {
      return null;
    }
    return [...liveHosts].find((host) => host.id === id) ?? null;
  };
  // A popup's page ended by itself, or a page did in a window an extension
  // opened (`closedItself`), for its window to close the tab. One that ended
  // with its window, or as the window's pages close ahead of it, keeps its
  // tab for when the window comes back.
  const tellClosedItself = (entry: BrowserEntry, openerId: BrowserTargetId) => {
    const { hostId, targetId } = entry;
    if (
      hostId !== null &&
      !closingHosts.has(hostId) &&
      [...liveHosts].some((host) => host.id === hostId)
    ) {
      publisher.publish("browser.popup-closed", { hostId, openerId, targetId });
    }
  };
  const registerPageTab = (entry: BrowserEntry, guest: WebContents) =>
    registerExtensionTab(guest, entry.targetId, (besideId) => {
      tellClosedItself(entry, besideId);
    });
  const liveGuestOf = (targetId: BrowserTargetId) => {
    const guest = entries.get(targetId)?.webContents;
    return guest && !guest.isDestroyed() ? guest : null;
  };
  // The histories of pages whose guests have gone, each under the target its
  // page comes back as.
  const keptHistories = createKeptHistories<
    NonNullable<BrowserEntry["returnTo"]> & { url: string }
  >();
  // Pages whose kept histories are about to be forgotten (`forgetKeptPage`).
  const leavingPages = new Set<BrowserTargetId>();
  // The histories kept on this computer for the next launch: every live
  // guest's and every one kept above, read back into those as the first tab
  // comes back.
  const savedHistories = createSavedHistories({
    fileOf: () => path.join(workspaceBrowserDir(), SAVED_HISTORIES_FILE),
    keepsHistory,
  });
  // Each tab's `sessionStorage`, for the guest that next comes up on its
  // history: read from its live page, and kept beside the histories above.
  const keptSessionStorage = createKeptSessionStorage(() =>
    path.join(workspaceBrowserDir(), TAB_SESSION_STORAGE_FILE),
  );
  // What a page keeps for the guest that next stands in for it. Zoom is its
  // site's and device emulation the window's, which each new guest is given.
  const pageKeeps = pageKeepsOf({
    // An agent's `adblock off`.
    adBlocking: {
      copy: (from, to) => {
        guests.setAdBlocking([to], guests.setAdBlocking([from], undefined));
      },
      forget: (targetId) => {
        guests.setAdBlocking([targetId], true);
      },
      read: () => Promise.resolve(),
    },
    history: {
      copy: (from, to) => {
        keptHistories.copy(from, to);
      },
      forget: (targetId) => {
        keptHistories.forget(targetId);
      },
      read: async (targetId) => {
        const entry = entries.get(targetId);
        const guest = liveGuestOf(targetId);
        // One asleep said where it stands before it slept.
        if (entry && guest && hasLivePage(guest) && !entry.asleep) {
          ensureDebuggerAttached(entry);
          await writePageState(guest);
        }
        if (entries.get(targetId) === entry) {
          keepHistory(targetId);
        }
      },
    },
    mute: {
      copy: copyMuted,
      forget: forgetMuted,
      read: () => Promise.resolve(),
    },
    sessionStorage: {
      copy: (from, to) => {
        keptSessionStorage.copy(from, to);
      },
      forget: (targetId) => {
        keptSessionStorage.forget(targetId);
      },
      read: (targetId) => readSessionStorageOf(targetId),
    },
  });
  let isSavedRead = false;
  const readSavedHistories = () => {
    if (!isSavedRead) {
      isSavedRead = true;
      keptHistories.keepEarlier(savedHistories.read());
      keptSessionStorage.readSaved();
    }
  };
  // The tabs whose histories are kept for the next launch, each with how to
  // read its history. Which they are is told by the page each stands on, since
  // reading a live guest's whole history takes in every page's state. None at
  // all where the person's choice to keep a history was not read, which leaves
  // what is on disk as it is.
  const tabsToSave = () => {
    readSavedHistories();
    type ReadHistory =
      | null
      | undefined
      | { entries: NavigationEntry[]; index: number };
    const saved = new Map<BrowserTargetId, () => ReadHistory>();
    // A person who keeps no history keeps no tab's pages behind it either.
    if (isHistoryOff()) {
      return saved;
    }
    if (!keepsHistory()) {
      return undefined;
    }
    const save = (
      targetId: BrowserTargetId,
      url: string | undefined,
      read: () => ReadHistory,
    ) => {
      if (url !== undefined && isSavable(url)) {
        saved.delete(targetId);
        saved.set(targetId, read);
      }
    };
    for (const [targetId, history] of keptHistories.all()) {
      if (leavingPages.has(targetId)) {
        continue;
      }
      save(targetId, history.entries[history.index]?.url, () => history);
    }
    for (const { returnTo, spare, targetId } of entries.values()) {
      if (spare) {
        continue;
      }
      const url = pageOfGuest(targetId);
      if (url === null) {
        save(targetId, returnTo?.entries[returnTo.index]?.url, () => returnTo);
      } else {
        save(targetId, url, () => historyOfGuest(targetId));
      }
    }
    return saved;
  };
  const historiesToSave = () => {
    const tabs = tabsToSave();
    return (
      tabs &&
      [...tabs].flatMap(
        ([targetId, read]): [BrowserTargetId, SavedHistory][] => {
          const history = read();
          const kept = history && historyToSave(history.entries, history.index);
          return kept ? [[targetId, kept]] : [];
        },
      )
    );
  };
  // Set once a quit has saved them, so the guests closing after it save
  // nothing over what they had.
  let isQuitting = false;
  const saveHistoriesLater = () => {
    if (!isQuitting) {
      savedHistories.writeLater(historiesToSave);
    }
  };
  const writeHistoriesNow = () => {
    try {
      savedHistories.writeNow(historiesToSave());
    } catch (error) {
      log.warn(`quit: could not save the tabs' histories: ${String(error)}`);
    }
  };
  // The tabs whose `sessionStorage` is kept for the next launch: those whose
  // histories are.
  const sessionStorageToSave = () => tabsToSave()?.keys();
  /** Reads a live page's `sessionStorage` into what its tab keeps, unless its guest has gone meanwhile. */
  const readSessionStorageOf = async (targetId: BrowserTargetId) => {
    const guest = liveGuestOf(targetId);
    // A page on its way back does not have what is kept for it yet.
    if (!guest || entries.get(targetId)?.returnTo) {
      return;
    }
    const storage = await readSessionStorage(guest);
    if (liveGuestOf(targetId) === guest) {
      keptSessionStorage.keep(targetId, storage);
    }
  };
  // Every page awake is read now and then, so a relaunch brings back what it
  // had a moment before the quit; a page asleep has had no reason to change it.
  setInterval(() => {
    if (isQuitting) {
      return;
    }
    const reading = [...entries.values()].flatMap((entry) =>
      entry.spare || entry.asleep || entry.closing
        ? []
        : [readSessionStorageOf(entry.targetId)],
    );
    void Promise.all(reading).then(() => {
      if (!isQuitting) {
        keptSessionStorage.keepOnly([
          ...entries.keys(),
          ...keptHistories.all().map(([targetId]) => targetId),
        ]);
        keptSessionStorage.writeLater(sessionStorageToSave);
      }
    });
  }, SESSION_STORAGE_READ_MS).unref();
  const closeIfPlaying = createPutAwaySound({
    close: (targetId) => {
      void browser.discardTarget(targetId);
    },
    describe: (targetId) =>
      URL.parse(liveGuestOf(targetId)?.getURL() ?? "")?.host || "no site",
    info: (line) => {
      log.info(line);
    },
    isAudible: (targetId) =>
      liveGuestOf(targetId)?.isCurrentlyAudible() ?? false,
    // A page in a call plays its call, which closing would hang up, and a
    // video in its own floating window is in sight with its own controls.
    isPutAway: (targetId) => {
      const guest = liveGuestOf(targetId);
      return (
        (entries.get(targetId)?.putAway ?? false) &&
        !isCapturing(guest) &&
        !(guest && guests.get(guest.id)?.pictureInPicture)
      );
    },
    warn: (line) => {
      log.warn(line);
    },
  });
  // Bounces focus stolen by agent CDP activity back to the host renderer.
  const focusGuard = createFocusGuard({ restoreHostFocus });
  // Holds a page's keys for the window after a chord there put up a box of
  // the window's to type in.
  const keysForWindow = createKeysForWindow({
    isShown: (targetId) => entries.get(targetId)?.shown ?? false,
    note: (line) => {
      log.info(line);
    },
  });

  // Whether the user could have seen a target's guest: its window's state, and
  // whether the host renderer shows its tab or parks it (see browser-pool.ts).
  // Written into the log line for each agent press.
  async function describeHost(targetId: BrowserTargetId): Promise<string> {
    const host = hostOf(targetId);
    const guestId = entries.get(targetId)?.webContents?.id;
    if (!host || host.isDestroyed() || guestId === undefined) {
      return "window=none";
    }
    const win = BrowserWindow.fromWebContents(host);
    const window = win
      ? win.isMinimized()
        ? "minimized"
        : win.isVisible()
          ? win.isFocused()
            ? "focused"
            : "unfocused"
          : "hidden"
      : "none";
    const tab: unknown = await host
      .executeJavaScript(describeTabScript(guestId))
      .catch(() => "unknown");
    return `window=${window} tab=${String(tab)}`;
  }

  // Asked of the window whether or not it has the system's focus: a press
  // in a guest moves the keyboard within its window either way, and a
  // person coming back to a window an agent worked in while it was behind
  // finds the keyboard where they left it. The renderer moves nothing
  // unless a page the person did not take holds it.
  function restoreHostFocus(targetId: BrowserTargetId) {
    const host = hostOf(targetId);
    if (!host || host.isDestroyed()) {
      return;
    }
    // Chromium's own answer, which holds in a window with the system's focus:
    // the page a person is in can lose the keyboard to this guest without
    // the window hearing of it.
    const guest = entries.get(targetId)?.webContents;
    publisher.publish("browser.restore-host-focus", {
      taken: guest != null && !guest.isDestroyed() && guest.isFocused(),
      targetId,
    });
  }

  function ensureDebuggerAttached(entry: BrowserEntry) {
    const wc = entry.webContents;
    if (!wc || wc.isDestroyed()) {
      return;
    }
    if (wc.debugger.isAttached()) {
      return;
    }
    const { targetId } = entry;
    wc.debugger.attach("1.3");
    entry.focusEmulated = false;
    entry.frameSessions.clear();
    forgetPickerHold(entry);
    // The page's half of its identity, which its requests already carry: the
    // headers and navigator.userAgentData have to name the same browser, and
    // this is the only side that needs the debugger.
    pageIdentities.attached(wc);

    // An event from a frame the debugger attached under a session of its own
    // carries that session's id; the page's own carry an empty one.
    wc.debugger.on(
      "message",
      (_event, method, params: unknown, sessionId: string) => {
        const current = entries.get(targetId);
        if (!current) {
          return;
        }
        const frameSession = sessionId || undefined;
        noteFrameSession(current, method, params);
        enableFrameNetwork(wc, method, params);
        if (takesRefusedPicker(current, method, params)) {
          return;
        }
        if (method === "Page.downloadWillBegin" && frameSession === undefined) {
          captureDownloadWillBeginGuid(current, params);
        }
        if (
          holdsDownloadEvent(current, method, params) ||
          isDebuggerDialogEvent(method)
        ) {
          return;
        }
        for (const listener of current.eventListeners) {
          listener(method, params, frameSession);
        }
      },
    );

    wc.debugger.on("detach", () => {
      // A guest this tab has since replaced, in another window, is not the tab.
      if (entries.get(targetId) !== entry) {
        return;
      }
      handleDetach(entries, targetId);
      notifyEntriesChanged();
    });
  }

  // A pointer press focuses the guest in the browser process, and the focus
  // guard hands that focus straight back (`bouncesGuestFocus`). Under focus
  // emulation the page sees none of it: no blur closes the menu the press
  // opened, and the clicked field keeps its caret. It stays on for the life of
  // the debugger, since turning it off would blur the page then.
  async function emulateFocus(entry: BrowserEntry) {
    const wc = entry.webContents;
    if (entry.focusEmulated || !wc || wc.isDestroyed()) {
      return;
    }
    ensureDebuggerAttached(entry);
    entry.focusEmulated = true;
    await wc.debugger
      .sendCommand("Emulation.setFocusEmulationEnabled", { enabled: true })
      .catch((error: unknown) => {
        entry.focusEmulated = false;
        log.warn(
          `focus emulation failed targetId=${entry.targetId}: ${String(error)}`,
        );
      });
  }

  // Tells the windows that the zoom of the page in `targetId` moved, and with
  // it every page on the same site, which is zoomed with it.
  function tellZoomMoved(targetId: BrowserTargetId) {
    const page = entries.get(targetId)?.webContents;
    const key = page && !page.isDestroyed() ? siteZoomKey(page.getURL()) : null;
    for (const entry of entries.values()) {
      const other = entry.webContents;
      if (
        !other ||
        other.isDestroyed() ||
        (entry.targetId !== targetId &&
          (key === null || siteZoomKey(other.getURL()) !== key))
      ) {
        continue;
      }
      if (entry.popupView) {
        publishPopupState(entry.targetId, other);
      } else {
        publishGuestState(other);
        publisher.publish("browser.page-zoomed", { targetId: entry.targetId });
      }
    }
  }

  function bindGuest(
    entry: BrowserEntry,
    guest: WebContents,
    // A popup's page, already on its way to the page that opened it.
    { adopted = false }: { adopted?: boolean } = {},
  ) {
    entry.webContents = guest;
    const { targetId } = entry;
    guests.bind(guest.id, entry);
    // Before every listener below that changes the guest's zoom or history
    // on an event, which `followGuestState` says how to add.
    followGuestState(targetId, guest);
    const pageDocument = () => guests.documentOf(guest.id, guest.mainFrame);

    // Where a link on the page may take a tab: a file only from a page on
    // the computer, as Chromium itself allows, and within what an agent
    // driving the tab may reach.
    const mayOpenFromPage = (url: string) => {
      const from = pageDocument();
      return (
        (!isFileUrl(url) || (from !== undefined && isFileUrl(from))) &&
        mayPageNavigateTo(entry.agentFileRoots.values(), from, url)
      );
    };

    // A page the agent can read may not take its tab to a file the agent
    // cannot; see `mayPageNavigateTo`. Fires only for navigations the page
    // starts, never for the address bar or the agent's own `Page.navigate`.
    guest.on("will-frame-navigate", (details) => {
      if (
        details.isMainFrame &&
        !mayPageNavigateTo(
          entry.agentFileRoots.values(),
          pageDocument(),
          details.url,
        )
      ) {
        log.warn(
          `refused a page taking its tab outside the agent's folders targetId=${targetId}`,
        );
        details.preventDefault();
        publisher.publish("browser.navigation-refused", {
          targetId,
        });
      }
    });

    // Allow only genuine sign-in popups, and in front only when the user -- not
    // an agent -- is driving this guest. A popup the agent triggers is one the
    // user never asked for, so it opens as a tab of the chat behind whatever is
    // up, which the agent's result names. When the user drives it, the child window
    // inherits the guest's locked-down, same-partition session (see
    // guestWindowOpenHandler), so the opener/postMessage channel that
    // "Continue with Google" and similar flows complete through stays intact
    // instead of hanging.
    const isAgentLast = () =>
      agentUsedPageLast({
        guarded: focusGuard.isGuarded(targetId),
        lastAgentCommandAt: entry.lastAgentCommandAt,
        userInputAt: guests.get(guest.id)?.userInputAt ?? 0,
      });
    // The command whose press last opened a link into the app, so a page
    // following links on its own after one opens a single tab.
    let openedForCommandAt = 0;
    const takeAppLink = (
      url: string,
      from: string | undefined,
      { background = false, here = false } = {},
    ): boolean => {
      // Only a page on this computer opens the app's own screens: a website
      // asks as it does for any other app.
      const page = pageDocument();
      const isFromFile =
        page !== undefined &&
        isFileUrl(page) &&
        from !== undefined &&
        isFileUrl(from);
      if (personJustUsedTab(guests.get(guest.id))) {
        if (!isFromFile || instrumentLinkOf(url) === undefined) {
          return false;
        }
        publisher.publish("browser.open-in-new-tab", {
          asBookmark: true,
          background,
          ...(here ? { here: true } : {}),
          targetId,
          url,
        });
        return true;
      }
      const { lastAgentCommandAt } = entry;
      if (
        !isAgentLast() ||
        Date.now() - lastAgentCommandAt > USER_INPUT_WINDOW_MS
      ) {
        return false;
      }
      const place = agentScreenPlace?.(targetId);
      const opened =
        isFromFile && opensBehindForAgent(url) && place !== undefined;
      log.info(
        `link to an app ${opened ? "opened behind" : "refused"} for agent scheme=${URL.parse(url)?.protocol ?? "none"} targetId=${targetId}`,
      );
      if (opened) {
        if (openedForCommandAt === lastAgentCommandAt) {
          return true;
        }
        openedForCommandAt = lastAgentCommandAt;
        publisher.publish("browser.open-in-new-tab", {
          ...place,
          asBookmark: true,
          background: true,
          byAgent: true,
          targetId,
          url,
        });
      }
      notePageFollowedLink(targetId, { opened, url });
      return true;
    };
    entry.takeAppLink = (url, from) => takeAppLink(url, from, { here: true });
    const scriptOpens = followScriptOpens(guest, (name) => {
      // The tab the page last opened under that name comes up for the person,
      // as a browser brings it up.
      const reused = [...entries.values()].findLast(
        ({ openedAs }) =>
          openedAs?.opener === targetId && openedAs.name === name,
      );
      if (reused && !isAgentLast()) {
        publisher.publish("browser.show-page", { targetId: reused.targetId });
      }
    });
    guest.setWindowOpenHandler((asked) => {
      const byScript = scriptOpens.wasAsked();
      // A link to a file in the app's own scheme opens as the page's link to
      // that file would, rather than going to the system.
      const details = { ...asked, url: pageAddressOfLink(asked.url) };
      if (
        isInstrumentAddress(details.url) &&
        takeAppLink(details.url, pageDocument(), {
          background: details.disposition === "background-tab",
        })
      ) {
        return { action: "deny" };
      }
      const agentLast = isAgentLast();
      // No person has a page with no tab in front of them, so what it opens
      // is its agent's.
      const place = agentPopupPlace?.(targetId, { byAgent: agentLast });
      const byAgent = place !== undefined || agentLast;
      // Every `file://` document shares one origin, so a popup that kept its
      // opener could read whatever file a local page then took its own tab
      // to. By origin, which a `blob:` page the file made has as well.
      const isLocalPage = guest.mainFrame.origin === "file://";
      // A popup is a tab of the page's group, its page drawn in a view of the
      // window rather than a window of its own (`adoptPopup`).
      if (
        !isLocalPage &&
        guestWindowOpenHandler(details, { byScript }).action === "allow" &&
        (isBlankPopup(details, { byScript }) || mayOpenFromPage(details.url))
      ) {
        return {
          action: "allow",
          createWindow: (options) =>
            adoptPopup(entry, options, {
              byAgent,
              name: details.frameName,
              place,
              url: details.url,
            }),
          // As in Chrome: closing the page that opened it, or moving that
          // page to another window, which loads it again, leaves it open.
          outlivesOpener: true,
          overrideBrowserWindowOptions: {
            webPreferences: {
              // The window says which page has the keyboard. A view's page
              // takes it by default each time it goes somewhere, one opened
              // behind included.
              focusOnNavigation: false,
              nodeIntegrationInSubFrames: true,
              preload: GUEST_PRELOAD,
              scrollBounce: true,
            },
          },
        };
      }
      const response: WindowOpenHandlerResponse = { action: "deny" };
      // A tab a web app's sign-in opens is part of the sign-in, as its
      // popups are (`sign-in-cookies.ts`), so it opens under an id named
      // here, which its pages are noted by from its first.
      const signInTab = (url: string): { tabId?: StoreId.Tab } => {
        if (!isSignInTab(targetId)) {
          return {};
        }
        const tabId = StoreId.newTabId();
        noteSignInOpened(targetId, tabId, url);
        return { tabId };
      };
      // A tab-open gets a tab of its own, as a browser does, while a person
      // rather than an agent is driving the page. An agent's gets one, behind
      // and named in its result as a popup is, only where its page can't go
      // there itself.
      const newTab =
        byAgent && !needsOwnTab(details)
          ? null
          : newTabOpenOf(details, pageDocument());
      if (newTab && byAgent && mayOpenFromPage(newTab.url)) {
        const { url } = newTab;
        const { tabId = StoreId.newTabId() } = signInTab(url);
        opensForAgent(targetId, { tabId, url });
        if (place) {
          place({ isLoaded: false, tabId, url });
          return response;
        }
        publisher.publish("browser.open-in-new-tab", {
          background: true,
          byAgent: true,
          tabId,
          targetId,
          url,
        });
        notePageOpenedTab(targetId, { tabId, url });
        return response;
      }
      if (newTab && mayOpenFromPage(newTab.url)) {
        publisher.publish("browser.open-in-new-tab", {
          ...newTab,
          ...signInTab(newTab.url),
          targetId,
        });
        return response;
      }
      const newWindow = byAgent
        ? null
        : newWindowOpenOf(details, pageDocument());
      if (newWindow && mayOpenFromPage(newWindow.url)) {
        publisher.publish("browser.open-in-new-tab", {
          background: false,
          newWindow: true,
          ...signInTab(newWindow.url),
          targetId,
          url: newWindow.url,
        });
        return response;
      }
      // A denied open leaves the click with nowhere to go, so send the ones
      // that mean "show me this page" to the page it came from. This runs
      // even while an agent drives the guest, where it is the only way a
      // `target=_blank` link is reachable at all: what is withheld is a
      // window, not a navigation, and the agent's CDP connection is pinned to
      // this one page. Deferred because the handler runs inside Chromium's
      // decision for this navigation, and starting another from underneath it
      // is not something Electron promises to survive.
      const url = isForAnotherApp(details.url, (link) =>
        app.getApplicationNameForProtocol(link),
      )
        ? details.url
        : sameTabNavigationUrl(details);
      if (url != null) {
        setImmediate(() => {
          if (!guest.isDestroyed()) {
            void guest.loadURL(url).catch(noop);
          }
        });
      }
      return response;
    });
    guardGuestSecurity(guest, targetId, {
      certificates: guestCertificateRequests,
      exceptions: certificateExceptions,
      signIns: guestSignIns,
    });
    const pageDialogsOf = {
      dialogs: pageDialogs,
      personUsedAt: () => guests.get(guest.id)?.userInputAt,
    };
    takePageDialogs(guest, entry, pageDialogsOf);
    guardPageLeaving(guest, entry, {
      ...pageDialogsOf,
      mayPageGoTo: mayOpenFromPage,
    });
    askBeforeSendingFormAgain(guest, entry, pageDialogsOf);
    // Muted until a person uses the page or an agent unmutes it on purpose,
    // unless the person just went back to its tab (`tab-sound.ts`).
    startSound(guest, targetId);
    startPageZoom(guest);
    // Keep the guest's timers and animations running while the Studio window
    // is minimized or occluded (e.g. the agent works while the user is in
    // another app). It does not guarantee frames: a guest in a window covered
    // by another app's, or minimized, can render nothing while still reporting
    // itself visible. Captures and input make the window draw instead
    // (embedder-draw.ts).
    guest.setBackgroundThrottling(false);

    // Mouse thumb-button navigation + right-click menu so the user can drive it.
    attachGuestInteractions(guest, {
      mayOpen: mayOpenFromPage,
      bookmark: (url, title) => {
        publisher.publish("browser.bookmark-link", { targetId, title, url });
      },
      comment: (press) => {
        publisher.publish("browser.comment-on-page", { press, targetId });
      },
      // Opened as a bookmark of the same address opens.
      openApp: (url, place) => {
        publisher.publish("browser.open-in-new-tab", {
          asBookmark: true,
          background: false,
          ...(place === "tab"
            ? {}
            : place === "here"
              ? { here: true }
              : { into: place }),
          targetId,
          url,
        });
      },
      openIn: (url, place) => {
        publisher.publish("browser.open-in-new-tab", {
          background: false,
          ...(place === "tab" ? {} : { into: place }),
          targetId,
          url,
        });
      },
      step: (direction) => {
        publisher.publish("browser.step-page", { direction, targetId });
      },
    });

    const history = recordHistory(entry, guest);
    const httpsFallback = createHttpsFallback({
      clearTimer: clearTimeout,
      // Deferred out of the event that decided it, as above; the `http`
      // load is still the one the person typed.
      load: (url) => {
        setImmediate(() => {
          if (!guest.isDestroyed()) {
            noteTyped(url);
            void guest.loadURL(url).catch(noop);
          }
        });
      },
      setTimer: setTimeout,
      takeHttpsByDefault,
    });
    // Ctrl and the wheel over the page, which Chromium leaves to the browser
    // to zoom by (never on macOS): the window zooms it as it does for the
    // zoom chords.
    guest.on("zoom-changed", (_event, direction) => {
      publisher.publish("browser.zoom-page", { direction, targetId });
    });
    guest.on("audio-state-changed", (event) => {
      if (event.audible) {
        closeIfPlaying(targetId);
      }
    });
    // What the guest's synchronous reads answer (`onGuestsChanged`): its
    // address, whether it is edited, busy or has sound news.
    guest.on("audio-state-changed", tellGuestsChanged);
    guest.on("did-frame-navigate", tellGuestsChanged);
    guest.on("did-navigate-in-page", tellGuestsChanged);
    guest.on("did-fail-load", tellGuestsChanged);
    guest.on("devtools-opened", tellGuestsChanged);
    guest.on("devtools-closed", tellGuestsChanged);
    const failedLoadRetry = createFailedLoadRetry({
      clearTimer: clearTimeout,
      isOnline: () => net.isOnline(),
      isShown: () => failuresShown.has(entry),
      // Deferred out of the timer's turn, as the fallback's load above.
      reload: () => {
        setImmediate(() => {
          if (!guest.isDestroyed()) {
            guest.reload();
          }
        });
      },
      setTimer: setTimeout,
    });
    failedLoadRetries.set(entry, failedLoadRetry);
    guest.on("did-start-navigation", (details) => {
      if (details.isMainFrame && !details.isSameDocument) {
        // A retry's load leaves the failure shown until it answers.
        if (!failedLoadRetry.started()) {
          lastLoads.delete(entry);
        }
        loadStarts.set(entry, Date.now());
        focusGuard.onNavigationStart(targetId);
        markNavigated(entry, details.url);
        history.start(details.url);
        httpsFallback.start(details.url);
        noteSignInPage(targetId, details.url);
      }
    });
    guest.on("did-redirect-navigation", (details) => {
      if (details.isMainFrame) {
        httpsFallback.answered();
        history.redirect(details.url);
        noteSignInPage(targetId, details.url);
      }
    });
    // The blank page every guest is born on is not somewhere the page has
    // been: once it has somewhere real, that start leaves its history, so
    // back from its first page is the tab's back rather than a step onto
    // an empty page. History compares the list as the commit left it,
    // before the blank start goes, and settles on it after.
    const tellIfHidden = (isNewDocument: boolean | undefined) => {
      if (hiddenPageChanged !== undefined && isOnHiddenHost(entry)) {
        hiddenPageChanged({
          ...(isNewDocument === undefined ? {} : { isNewDocument }),
          targetId,
          title: guest.getTitle(),
          url: guest.getURL(),
        });
      }
    };
    // Ahead of the guest's state going to its window (`followGuestState`),
    // since this sets the page's zoom and drops the blank start from its
    // history.
    const onNavigated = (
      _event: unknown,
      url: string,
      httpResponseCode: number,
    ) => {
      httpsFallback.answered();
      pageHangs.forget(guest.id);
      failedLoadRetry.committed();
      notePageForm(guest.id);
      if (!lastLoads.get(entry)?.errorCode) {
        lastLoads.set(entry, { httpResponseCode, url });
      }
      history.commit({
        after: navigationSnapshot(guest),
        status: httpResponseCode,
        url,
      });
      noteSignInCommit(targetId, url);
      if (applySiteZoom(guest, url)) {
        tellZoomMoved(targetId);
      }
      if (url !== "about:blank") {
        dropBlankStart(guest);
        notePageShown(targetId);
      }
      history.settle(navigationSnapshot(guest));
      tellIfHidden(true);
      saveHistoriesLater();
    };
    guest.prependListener("did-navigate", onNavigated);
    guest.on("did-navigate-in-page", (_event, url, isMainFrame) => {
      if (isMainFrame) {
        history.commitSameDocument({ after: navigationSnapshot(guest), url });
        history.settle(navigationSnapshot(guest));
        tellIfHidden(false);
        saveHistoriesLater();
      }
    });
    guest.on("page-title-updated", (_event, title, explicitSet) => {
      history.title(title, explicitSet);
      tellIfHidden(undefined);
    });
    guest.on("page-favicon-updated", (_event, favicons) => {
      const favicon = favicons[0];
      if (favicon) {
        history.favicon(favicon);
      }
    });
    guest.on("dom-ready", () => {
      focusGuard.onLoadProgress(targetId);
      carryAgentPointer(entry);
    });
    guest.on("did-finish-load", () => {
      focusGuard.onLoadProgress(targetId);
    });
    guest.on("did-stop-loading", () => {
      focusGuard.onLoadSettled(targetId);
      history.stoppedLoading();
    });
    guest.on("focus", () => {
      focusGuard.onGuestFocus(targetId);
    });
    // A click, tap, key or scroll of the person's in the page, from any of
    // its frames. `input-event` hears only the main frame's, so presses and
    // keys are taken from `before-mouse-event` and `before-input-event`,
    // which hear every frame's: a press on a frame from another site (a video
    // player a search result embeds) uses the tab as one on the page does.
    // Touches and the wheel, which neither of those hears, come from
    // `input-event`, so a wheel in a frame below the main one goes unheard.
    const notePersonInput = (type: InputEvent["type"]) => {
      const record = guests.get(guest.id);
      if (record && type === "mouseWheel") {
        record.wasScrolled = true;
      }
      const countedBefore = record?.userInputAt ?? 0;
      const byAgent = isAgentInput(guest, type, focusGuard.isGuarded(targetId));
      const byPerson = noteUserInput(record, type, byAgent);
      const usedEntry = byPerson ? entries.get(targetId) : undefined;
      if (usedEntry) {
        releasePickersToPerson(usedEntry);
      }
      // What started each run of input counted as the person's, which an
      // agent is told of as the user using its tab: a key or click no agent
      // sent, as a test harness driving the app window can send, counts too.
      if (byPerson && Date.now() - countedBefore > USER_INPUT_WINDOW_MS) {
        const host = hostOf(targetId);
        const window =
          host && !host.isDestroyed()
            ? BrowserWindow.fromWebContents(host)
            : null;
        log.info(
          `person input targetId=${targetId} type=${type} windowFocused=${String(window?.isFocused() ?? false)}`,
        );
      }
      if (isPersonUse(type, byAgent)) {
        if (record) {
          record.usedByPerson = true;
        }
        notePersonUsedPage(targetId);
      }
      if (byPerson && type === "mouseDown") {
        // A press takes the page's keyboard even where the window fires no
        // focus for it, its element already being the focused one.
        focusGuard.personTookGuest(targetId);
        keysForWindow.returned(targetId);
        publisher.publish("browser.page-pressed", { targetId });
      }
      if (byPerson) {
        notePageShown(targetId);
        allowSoundForPerson(guest);
        tellGuestsChanged();
      }
    };
    guest.on("before-mouse-event", (_event, mouse) => {
      notePersonInput(mouse.type);
    });
    const tellTyped = throttle(
      { interval: TYPED_TOLD_EVERY_MS, trailing: true },
      () => {
        publisher.publish("browser.page-typed", { targetId });
      },
    );
    // A character typed while a frame below the main one has the keyboard.
    // Heard before the key is dispatched, since a frame in a process of its
    // own raises no `input-event` here.
    guest.on("before-input-event", (event, input) => {
      if (isAgentKey(guest)) {
        return;
      }
      notePersonInput(input.type === "keyDown" ? "keyDown" : "keyUp");
      if (input.type === "keyDown" && !isModifierKey(input.key)) {
        tellTyped();
      }
      const record = guests.get(guest.id);
      if (record && isTypedCharacter(input) && typedIntoFrame(guest)) {
        notePersonEdit(record, "frame");
      }
      const host = hostOf(targetId);
      const window =
        host && !host.isDestroyed()
          ? BrowserWindow.fromWebContents(host)
          : null;
      if (!window) {
        return;
      }
      if (pressMenuBarKey(window, guest.id, input)) {
        event.preventDefault();
        return;
      }
      // A page with the keyboard keeps every key from its window, which
      // still puts up the numbers a held modifier shows.
      const pageKey = pageKeyOfInput(input);
      if (pageKey) {
        commandWindow(window, { key: pageKey, type: "pageKey" });
      }
      const opensCommandMenu = noteCommandMenuKey(window, guest, input, {
        holdKeys: () => {
          keysForWindow.hold(targetId, windowKeyTarget(window.webContents));
        },
      });
      if (opensCommandMenu) {
        return;
      }
      const pageFullScreen = guests.get(guest.id)?.htmlFullScreen ?? false;
      const tabChord = runGuestChordAheadOfPage(window, input, {
        pageFullScreen,
      });
      if (tabChord !== undefined) {
        event.preventDefault();
        log.info(
          `tab chord from page targetId=${targetId} chord="${tabChord.label}" shown=${String(entry.shown)} asleep=${String(entry.asleep)} windowFocused=${String(window.isFocused())}`,
        );
        if (tabChord.handsKeyboardToWindow) {
          keysForWindow.hold(targetId, windowKeyTarget(window.webContents));
        }
        return;
      }
      offerChordToPage(guest, window, input, { pageFullScreen });
      // No slot shows a parked page, so a key of the person's reaching one
      // was meant for something on screen: the keyboard was taken from them,
      // and the key goes to the window. A page just parked keeps the keyboard
      // while the pool waits to see whether it is moving to another slot,
      // which is no one taking it.
      if (
        !entry.shown &&
        Date.now() - entry.parkedAt > PARKED_KEYBOARD_SETTLE_MS &&
        input.type === "keyDown"
      ) {
        alarms.raise(
          "browser:key-in-parked-page",
          () =>
            `Keyboard taken: a key went to a page no slot shows targetId=${targetId} agentDriven=${String(entry.hasAgentInput)} asleep=${String(entry.asleep)}`,
          (line) => log.warn(line),
        );
        // The window's record of which page has the keyboard missed this
        // one taking it, so the window is asked to take it back.
        if (
          keysForWindow.passOn(targetId, windowKeyTarget(window.webContents))
        ) {
          publisher.publish("browser.restore-host-focus", {
            taken: true,
            targetId,
          });
        }
      }
      // A key typed after a chord that gave the window the keyboard, before
      // the window took it, or into a page off screen.
      if (keysForWindow.take(targetId, input)) {
        event.preventDefault();
      }
    });
    // While the pointer is on a link, the window hears where it goes, so the
    // bubble showing the link's address can stand clear of it. The page
    // reports the link under the pointer; its address goes to the window as
    // the `<webview>`'s own event.
    let onLink = false;
    let pointer: null | { x: number; y: number } = null;
    const tellPointer = throttle({ interval: 50, trailing: true }, () => {
      if (onLink && pointer) {
        publisher.publish("browser.link-pointer", { targetId, ...pointer });
      }
    });
    guest.on("update-target-url", (_event, url) => {
      onLink = url !== "";
      tellPointer();
    });
    guest.on("input-event", (_event, input) => {
      if (
        input.type === "mouseMove" &&
        "x" in input &&
        "y" in input &&
        typeof input.x === "number" &&
        typeof input.y === "number"
      ) {
        pointer = { x: input.x, y: input.y };
        tellPointer();
      }
      if (input.type.startsWith("touch") || input.type.startsWith("gesture")) {
        notePersonInput(input.type);
      }
      // The wheel reaches main here alone: `before-mouse-event` never
      // carries it.
      if (input.type === "mouseWheel") {
        notePersonInput("mouseWheel");
        const wheeled = entries.get(targetId);
        if (wheeled) {
          // A wheel's event says neither where it was nor which way it went.
          checkWheel(wheeled, guest, pointer);
          if (!wheeled.shown && !focusGuard.isGuarded(targetId)) {
            noteWheelOnHiddenPage(wheeled);
          }
        }
      }
      const byPerson = !isAgentInput(
        guest,
        input.type,
        focusGuard.isGuarded(targetId),
      );
      // A page on screen an agent drove that the person did not put the
      // keyboard in, which an agent's command kept it in: the person took
      // any page they meant to type into, which moves where they hold it.
      if (
        byPerson &&
        entry.shown &&
        entry.hasAgentInput &&
        focusGuard.personHoldsElsewhere(targetId) &&
        (input.type === "rawKeyDown" || input.type === "keyDown")
      ) {
        alarms.raise(
          "browser:key-in-agent-page",
          () =>
            `Keyboard taken: a key went to an agent's page the person did not put it in targetId=${targetId} asleep=${String(entry.asleep)}`,
          (line) => log.warn(line),
        );
      }
      // A person's press or key the page takes too long to answer puts up
      // the dialog that offers Wait and Reload. Reload ends the
      // renderer, as Chrome's own Exit page does: a renderer stuck in its
      // main thread takes no reload, and every page sharing the process is
      // stuck on that same thread.
      if (isWatchedInput(input.type) && byPerson) {
        pageHangs.pressed(guest.id, targetId, {
          counts: () =>
            entry.shown &&
            !entry.asleep &&
            !pageDialogs.oldestOf(guest.id) &&
            !guest.isDevToolsOpened(),
          // Runtime.evaluate waits its turn on the main thread rather than
          // interrupting the script running there, as most commands do.
          ping: async () => {
            await guest.debugger.sendCommand("Runtime.evaluate", {
              expression: "0",
            });
          },
          readStack: async () => {
            const read = await readPageStack(guest);
            log.info(
              "stack" in read
                ? `page not responding, stack targetId=${targetId} ${describeStack(read.stack)}`
                : `page not responding, no stack targetId=${targetId}: ${read.why}`,
            );
          },
          reload: () => {
            log.info(
              `page not responding, renderer ended targetId=${targetId}`,
            );
            guest.forcefullyCrashRenderer();
          },
        });
      }
      const record = guests.get(guest.id);
      if (
        record &&
        byPerson &&
        input.type === "mouseDown" &&
        "x" in input &&
        "y" in input &&
        typeof input.x === "number" &&
        typeof input.y === "number"
      ) {
        record.pressedAt = { at: Date.now(), x: input.x, y: input.y };
      }
    });

    guest.on(
      "did-fail-load",
      (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
        if (isMainFrame) {
          httpsFallback.failed(validatedURL, errorCode);
          if (errorCode === -3) {
            failedLoadRetry.stopped();
          } else {
            notePageForm(guest.id);
            failedLoadRetry.failed({
              errorCode,
              method: guests.get(guest.id)?.mainFrameRequest?.method ?? "GET",
              url: validatedURL,
            });
          }
        }
        if (isMainFrame && errorCode !== -3) {
          history.failed(validatedURL);
          lastLoads.set(entry, {
            errorCode,
            errorDescription,
            url: validatedURL,
          });
        }
        // Only the host goes in the log: a page's full address can carry
        // tokens and says what the user was looking at.
        if (errorCode !== -3) {
          const url = URL.parse(validatedURL);
          log.error(
            `did-fail-load targetId=${entry.targetId} host=${url?.host || url?.protocol || "unknown"} errorCode=${errorCode} errorDescription=${errorDescription}`,
          );
          if (isMainFrame && isConnectionFailure(errorCode)) {
            void logConnectionFailureDetail({
              errorCode,
              session: guest.session,
              startedAt: loadStarts.get(entry),
              targetId: entry.targetId,
              url: validatedURL,
            });
          }
        }
        // ERR_ABORTED (-3) is a normal interrupted navigation. Any other failure
        // of the initial load would leave `attach` pending until the 15s timeout;
        // settle it so createTarget resolves against the bound guest (CDP still
        // works) instead of hanging. A no-op once did-finish-load has resolved.
        if (errorCode !== -3 && advanceEntry(entry, "loadSettled")) {
          ensureDebuggerAttached(entry);
          entry.attach.resolve();
          notifyEntriesChanged();
        }
      },
    );

    // A closing guest's JS object, and with it its debugger's, goes as the
    // page closes, while the page lives on until the window removes its
    // `<webview>`. A debugger still attached then is told of that end after
    // a GC may have collected it, which crashes main. Detached here, its
    // "detach" runs `handleDetach`, which "destroyed" then finds done.
    // Electron's types leave the event out.
    const guestEvents: NodeJS.EventEmitter = guest;
    guestEvents.on("close", () => {
      if (entries.get(targetId) === entry) {
        focusGuard.forgetTarget(targetId);
      }
      if (guest.debugger.isAttached()) {
        guest.debugger.detach();
      }
    });
    guest.on("destroyed", () => {
      httpsFallback.forget();
      failedLoadRetry.forget();
      pageHangs.forget(guest.id);
      if (entries.get(targetId) !== entry) {
        return;
      }
      focusGuard.forgetTarget(targetId);
      keysForWindow.gone(targetId);
      handleDetach(entries, targetId);
      notifyEntriesChanged();
    });
    guest.on("render-process-gone", () => {
      pageHangs.forget(guest.id);
      if (entries.get(targetId) !== entry) {
        return;
      }
      // Its tab comes back to the page as Chromium last heard it stood.
      keepHistory(targetId);
      focusGuard.forgetTarget(targetId);
      keysForWindow.gone(targetId);
      destroyEntry(entries, targetId);
      notifyEntriesChanged();
    });

    const windowOfHost = () => {
      const host = hostOf(targetId);
      return host && !host.isDestroyed()
        ? BrowserWindow.fromWebContents(host)
        : null;
    };
    // A popup has no host page of its own to find its window by.
    const popupWindow = adopted ? windowOfHost() : null;
    // A spare is no tab until one takes it, which is when the extensions
    // hear of it (`claimSpare`).
    if (!entry.spare) {
      entry.disposers.add(
        popupWindow
          ? registerPopupTab(guest, popupWindow, targetId)
          : registerPageTab(entry, guest),
      );
    }
    // A tab shown before its guest came is the active one in its window, and
    // the one a person is looking at when that window is in front, or when
    // there is none yet: a tab in a window in the background never takes
    // over as the one an extension's new tab opens beside.
    if (entry.shown && !entry.spare) {
      const window = windowOfHost();
      if (window?.isFocused()) {
        selectExtensionTab(guest);
      } else {
        activateExtensionTab(guest);
      }
    }
    entry.disposers.add(() => {
      const wc = entry.webContents;
      if (wc && !wc.isDestroyed() && wc.debugger.isAttached()) {
        try {
          wc.debugger.detach();
        } catch {
          // Already detached
        }
      }
    });

    // Materialize the main RenderFrame; without an initial navigation CDP
    // commands like Page.enable hang and Page.navigate has no frame. The
    // element already loads about:blank, but driving it here gives us a
    // deterministic did-finish-load to resolve the handshake on.
    const settle = () => {
      advanceEntry(entry, "loadSettled");
      ensureDebuggerAttached(entry);
      entry.attach.resolve();
      // The guest is now attached; re-publish so subscribers (the UI's live
      // view) flip this target from pending to live.
      notifyEntriesChanged();
    };
    // A guest that comes back on a page (`returnTo`) takes its history before
    // it loads anything. That page can be slow to answer, and the guest is not
    // held up for it.
    const { returnTo } = entry;
    const settleLate = () => {
      setTimeout(() => {
        if (!entry.attach.settled && entries.get(entry.targetId) === entry) {
          guest.off("did-finish-load", settle);
          settle();
        }
      }, RESTORE_WAIT_MS);
    };
    guest.once("did-finish-load", settle);
    if (adopted) {
      settleLate();
    } else if (returnTo) {
      // The element loads about:blank of its own first, which is not the page.
      const arrive = (_event: unknown, url: string) => {
        if (url !== "about:blank") {
          entry.returnTo = null;
          guest.off("did-navigate", arrive);
        }
      };
      guest.on("did-navigate", arrive);
      const { entries: pages, index } = returnTo;
      const restore = () =>
        guest.navigationHistory.restore({ entries: pages, index });
      const storage = keptSessionStorage.get(targetId);
      if (storage) {
        ensureDebuggerAttached(entry);
        void restoreWithSessionStorage({
          restore,
          send: (method, params) => guest.debugger.sendCommand(method, params),
          storage,
        }).catch(noop);
      } else {
        void restore().catch(noop);
      }
      settleLate();
    } else {
      void guest.loadURL("about:blank");
    }
  }

  /**
   * A page an agent's click, or its page, opens as `tabId` belongs to the
   * session that page does (`sessionOfPage`), its downloads going where that
   * page's go, and is opening at `url` until it shows something
   * (`notePageOpening`).
   */
  function opensForAgent(
    opener: BrowserTargetId,
    { tabId, url }: { tabId: StoreId.Tab; url: string },
  ) {
    const targetId = BrowserTargetIdSchema.parse(tabId);
    const downloadsTo = agentDownloadsFolderNamed(opener);
    notePageSession(targetId, {
      ...sessionOfPage(opener),
      ...(downloadsTo === undefined ? {} : { downloadsTo }),
    });
    notePageOpening(targetId, { address: url });
  }

  /**
   * A page's popup as a tab of its own beside the page that opened it. The
   * popup's page is Chromium's own, handed over by `createWindow`, so the page
   * keeps its link to it (`window.opener`, `postMessage`, `window.close()`);
   * only where it is drawn is ours. It goes in a view in the opener's window,
   * hidden until a slot shows its tab (`placePopup`), and is bound as an entry
   * with no `<webview>` to attach, so an agent reaches it as any tab. An
   * agent's popup opens behind, or where `place` puts one that main places,
   * named in its next result; a person's opens in front, as a browser's does.
   */
  function adoptPopup(
    opener: BrowserEntry,
    options: BrowserWindowConstructorOptions,
    {
      byAgent,
      name,
      place,
      url,
    }: {
      byAgent: boolean;
      name: string;
      place: PopupPlace | undefined;
      url: string;
    },
  ): WebContents {
    // Electron puts the popup's page in the options it hands `createWindow`,
    // a key its typings leave out of the window options.
    const { webContents: page } = options as { webContents?: WebContents };
    const view = new WebContentsView({
      ...(page === undefined ? {} : { webContents: page }),
      ...(options.webPreferences === undefined
        ? {}
        : { webPreferences: options.webPreferences }),
    });
    const host = hostOf(opener.targetId);
    const window =
      host && !host.isDestroyed() ? BrowserWindow.fromWebContents(host) : null;
    view.setVisible(false);
    // Sized before any slot shows it, so an agent driving it from the start
    // has a viewport to click in, about the size a slot will give it.
    const { height = 768, width = 1024 } = window?.getContentBounds() ?? {};
    view.setBounds({ height, width, x: 0, y: 0 });
    window?.contentView.addChildView(view);
    const popup = view.webContents;
    const tabId = StoreId.newTabId();
    const targetId = BrowserTargetIdSchema.parse(tabId);
    const entry = createEntry({
      hostId: host?.id ?? null,
      partitionDir: opener.partitionDir,
      targetId,
    });
    entry.openedAs = { name, opener: opener.targetId };
    entry.popupView = view;
    entry.shown = !byAgent;
    if (byAgent) {
      opensForAgent(opener.targetId, { tabId, url });
      // The work of the command its opener last had, so what it does before
      // its agent reaches it is no person's.
      entry.lastAgentCommandAt = opener.lastAgentCommandAt;
    }
    entry.disposers.add(() => {
      // The window it is in now, which a move may have changed.
      const now = windowOfEntry(entry);
      try {
        now?.contentView.removeChildView(view);
      } finally {
        if (!popup.isDestroyed()) {
          popup.close();
        }
      }
      if (now) {
        takeKeyboardFromNothing(now);
      }
    });
    entries.set(targetId, entry);
    advanceEntry(entry, "willAttach");
    advanceEntry(entry, "didAttach");
    // Before its events are heard, since its page may already be on its way.
    noteSignInOpened(opener.targetId, targetId, url);
    pageIdentities.goingTo(popup, url);
    // A crash ends the popup's page with no word from it, and its tab stays,
    // as any tab whose page crashed does, to load its address again. Heard
    // ahead of `bindGuest`'s own listener, which closes the page.
    let hasCrashed = false;
    popup.once("render-process-gone", () => {
      hasCrashed = true;
    });
    bindGuest(entry, popup, { adopted: true });
    if (!byAgent) {
      allowSoundForPerson(popup);
    }
    // Attached before its page commits, so the page reads the identity its
    // request carried (`page-identity.ts`) rather than the default.
    ensureDebuggerAttached(entry);
    forwardPopupEvents(targetId, popup);
    popup.on("enter-html-full-screen", () => {
      settlePopup(entry);
    });
    popup.on("leave-html-full-screen", () => {
      settlePopup(entry);
    });
    popup.once("destroyed", () => {
      if (!hasCrashed) {
        tellClosedItself(entry, opener.targetId);
      }
    });
    notifyEntriesChanged();
    if (place) {
      place({ isLoaded: true, tabId, url });
      return popup;
    }
    publisher.publish("browser.open-in-new-tab", {
      background: byAgent,
      byAgent,
      isLoaded: true,
      tabId,
      targetId: opener.targetId,
      url,
    });
    notePageOpenedTab(opener.targetId, { tabId, url });
    return popup;
  }

  // A person's input, or an agent's: either leaves state a reload loses. Being sent
  // to an address does not, and a person's address bar goes the way an agent's
  // command does.
  const isUsed = (entry: BrowserEntry) => {
    const guestId = entry.webContents?.id;
    const record = guestId === undefined ? undefined : guests.get(guestId);
    return (
      entry.hasAgentInput ||
      (record !== undefined && (record.userInputAt > 0 || record.wasScrolled))
    );
  };

  function bindHost(
    host: WebContents,
    {
      isHidden = false,
      isSpare,
    }: { isHidden?: boolean; isSpare?: () => boolean } = {},
  ) {
    liveHosts.add(host);
    if (isSpare) {
      spareChecks.set(host.id, isSpare);
    }
    if (isHidden) {
      hiddenHosts.add(host.id);
    }
    if (!isSpareHost(host.id) && (!isHidden || frontHost === null)) {
      frontHost = host;
    }
    const hostWindow = BrowserWindow.fromWebContents(host);
    if (hostWindow) {
      resyncPagesAfterFullScreen(hostWindow);
      hostWindow.on("resize", () => {
        for (const entry of entries.values()) {
          if (
            entry.popupView &&
            entry.hostId === host.id &&
            isInFullScreen(entry)
          ) {
            settlePopup(entry);
          }
        }
      });
      hostWindow.on("focus", () => {
        frontHost = host;
      });
    }
    // A click in the window's own page (a link in a chat) is what lets the
    // tab it opens hand its launch link to another app.
    host.on("input-event", (_event, input) => {
      noteWindowInput(host.id, input.type);
    });
    host.once("destroyed", () => {
      forgetWindowInput(host.id);
      liveHosts.delete(host);
      closingHosts.delete(host.id);
      spareChecks.delete(host.id);
      hiddenHosts.delete(host.id);
      coveredPages.forget(host.id);
      forgetRasterBudget(host.id);
      spares.hostGone(host.id);
      if (frontHost === host) {
        const hosts = [...liveHosts].filter((each) => !isSpareHost(each.id));
        frontHost =
          hosts.filter((each) => !hiddenHosts.has(each.id)).at(-1) ??
          hosts.at(-1) ??
          null;
      }
      // A guest not yet mounted goes to a window that can mount it; one that
      // was is gone with its window, and comes back when its tab is shown.
      // A spare was its window's alone, and goes with it either way, as does
      // a popup, whose page no tab can load again.
      for (const entry of entries.values()) {
        if (entry.hostId === host.id && (entry.spare || entry.popupView)) {
          destroyEntry(entries, entry.targetId);
        } else if (entry.hostId === host.id && !hasGuest(entry)) {
          entry.hostId = null;
        }
      }
      notifyEntriesChanged();
    });
    // A FIFO of entries accepted in `will-attach-webview`, drained in
    // `did-attach-webview`: Electron pairs the two events in order, and the
    // guest it hands over carries nothing naming its target. The entry rather
    // than its id, so a target removed and created again in between is not
    // bound to the guest mounted for the one before it.
    // An extension's side panel takes its turn in the queue as null.
    const pendingAttachQueue: (BrowserEntry | null)[] = [];
    host.on("will-attach-webview", (event, webPreferences, params) => {
      const panelOf = targetIdFromSidePanelPartition(params.partition);
      if (panelOf) {
        const tab = entries.get(panelOf);
        if (!tab || !isExtensionSidePanelAt(panelOf, params.src)) {
          log.warn(`rejected extension side panel attach targetId=${panelOf}`);
          event.preventDefault();
          return;
        }
        // The tab's session, where the extension runs, hardened as a tab's
        // guest is below, with no preload but the extensions' own.
        webPreferences.session = configureGuestSession(tab.partitionDir);
        webPreferences.contextIsolation = true;
        webPreferences.nodeIntegration = false;
        webPreferences.sandbox = true;
        webPreferences.allowRunningInsecureContent = false;
        webPreferences.experimentalFeatures = false;
        webPreferences.webSecurity = true;
        webPreferences.transparent = false;
        webPreferences.zoomMode = "isolated";
        delete webPreferences.preload;
        pendingAttachQueue.push(null);
        return;
      }
      const targetId = targetIdFromPartition(params.partition);
      if (!targetId) {
        // Every `<webview>` the app mounts carries a target or side panel
        // partition, so one without either came from elsewhere and would
        // attach with whatever webPreferences its attributes asked for.
        // Reject it.
        log.warn(
          `rejected webview attach (foreign partition) partition=${params.partition ?? "none"}`,
        );
        event.preventDefault();
        return;
      }
      const entry = entries.get(targetId);
      if (!entry) {
        // No page state recorded for this id: reject the attachment.
        log.warn(
          `rejected browser webview attach (no entry) targetId=${targetId}`,
        );
        event.preventDefault();
        return;
      }
      if (closingHosts.has(host.id)) {
        // The window is closing or the app quitting, its pages already gone
        // the way a closed tab's go; one mounted now would go with the window
        // unasked.
        log.info(
          `rejected browser webview attach (window closing) targetId=${targetId}`,
        );
        event.preventDefault();
        return;
      }
      if (!advanceEntry(entry, "willAttach")) {
        // Already bound to a guest: a second attach for the same id would
        // rebind and orphan the first guest's debugger. Reject it.
        log.warn(
          `rejected browser webview attach (already bound) targetId=${targetId}`,
        );
        event.preventDefault();
        return;
      }

      // The partition carries the target id for this attach. The workspace
      // profile keeps cookies and storage shared across its tasks.
      webPreferences.session = configureGuestSession(entry.partitionDir);
      webPreferences.contextIsolation = true;
      webPreferences.nodeIntegration = false;
      webPreferences.sandbox = true;
      // Pinned explicitly to guard against a future Electron default flip
      // silently weakening this agent-controlled browsing context. This is the
      // hook whose job is to sanitize webPreferences a renderer-supplied
      // `webpreferences` attribute could have influenced.
      webPreferences.allowRunningInsecureContent = false;
      webPreferences.experimentalFeatures = false;
      webPreferences.webSecurity = true;
      // Electron defaults guest pages to a transparent backdrop, so a page that
      // sets no background of its own composites over the app chrome instead of
      // the white a browser would show. Opt out to match ordinary browser
      // behavior, which also covers the gap before a page paints its own
      // background (runtime-compiled CSS, slow loads, about:blank).
      webPreferences.transparent = false;
      // A zoom of its own from its first page, rather than the window's.
      webPreferences.zoomMode = "isolated";
      // Pages stretch past their edge and spring back on macOS, as they do in
      // Chrome and Safari.
      webPreferences.scrollBounce = true;
      // In an agent's instance a page keeps drawing while the window is off
      // screen or covered; the window's own setting does not reach its guests.
      if (isDrivenInstance()) {
        webPreferences.backgroundThrottling = false;
      }
      // Every guest's preload, in every frame of the page, frames from other
      // sites included: what it reports of a page (capture, a floating video,
      // entries) happens in an embedded player or call as often as in the
      // page itself. Each of its jobs says which frames it runs in.
      webPreferences.preload = GUEST_PRELOAD;
      webPreferences.nodeIntegrationInSubFrames = true;

      // Electron loads the element's address as it attaches, over whatever
      // history the guest is given then; without one it loads nothing.
      if (entry.returnTo) {
        delete params.src;
      }

      pendingAttachQueue.push(entry);
    });

    host.on("did-attach-webview", (_event, guest) => {
      const entry = pendingAttachQueue.shift();
      if (!entry) {
        startPageZoom(guest);
        return;
      }
      if (!advanceEntry(entry, "didAttach")) {
        // Removed since, or bound by a `<webview>` mounted alongside this one;
        // don't rebind and stack a second set of disposers on the entry.
        log.warn(
          `ignored did-attach-webview phase=${entry.phase} targetId=${entry.targetId}`,
        );
        return;
      }
      bindGuest(entry, guest);
    });
  }

  // Another window leaves a page alone while its window shows it, while an
  // agent is at work in it, and once a person or an agent has used it, since
  // coming over is a reload and would lose what they did there. Only asked
  // for, with Show Here, does a used page come over.
  const isInUse = (entry: BrowserEntry) =>
    entry.shown ||
    Date.now() - entry.lastAgentCommandAt < AGENT_KEEPS_GUEST_MS ||
    isUsed(entry);

  // Whether a window showing a page gets it for asking: not while another window
  // has a use for it, and not while it is a spare, whose drag says which pages it
  // has, until it is a window of its own.
  const canTakeParked = (entry: BrowserEntry, webContentsId: number) =>
    hostOf(entry.targetId) === null ||
    isOnHiddenHost(entry) ||
    (!isInUse(entry) && !isSpareHost(webContentsId));

  // Whether a page is mounted out of sight while no window was open, for
  // the first window that shows it to take.
  function isOnHiddenHost(entry: BrowserEntry) {
    const id = hostIdOf(entry);
    return id !== null && hiddenHosts.has(id);
  }

  function noteAgentCommand(entry: BrowserEntry) {
    const wasInUse = isInUse(entry);
    entry.lastAgentCommandAt = Date.now();
    if (!wasInUse) {
      notifyEntriesChanged();
    }
    clearTimeout(agentCommandTimers.get(entry));
    agentCommandTimers.set(
      entry,
      setTimeout(notifyEntriesChanged, AGENT_KEEPS_GUEST_MS),
    );
  }

  /** Resolves when a guest come up in a new window has loaded. */
  async function settlePage(guest: NonNullable<BrowserEntry["webContents"]>) {
    if (
      guest.isLoading() ||
      guest.getURL() === "" ||
      guest.getURL() === "about:blank"
    ) {
      await new Promise<void>((resolve) => {
        const done = () => {
          clearTimeout(limit);
          guest.off("did-stop-loading", done);
          resolve();
        };
        const limit = setTimeout(done, PAGE_LOAD_WAIT_MS);
        guest.once("did-stop-loading", done);
      });
    }
  }

  /** The address a live guest stands on in its history; null where it has been nowhere, as `historyOfGuest` is. */
  function pageOfGuest(targetId: BrowserTargetId) {
    const history = liveGuestOf(targetId)?.navigationHistory;
    // Null for a guest with no pages yet, whatever Electron's type says.
    const page = history?.getEntryAtIndex(history.getActiveIndex()) as
      | NavigationEntry
      | null
      | undefined;
    return !page || page.url === "about:blank" ? null : page.url;
  }

  /** A live guest's whole history. */
  function historyOfGuest(targetId: BrowserTargetId) {
    const guest = liveGuestOf(targetId);
    return guest
      ? wholeHistory(
          guest.navigationHistory.getAllEntries(),
          guest.navigationHistory.getActiveIndex(),
        )
      : null;
  }

  /** A target's whole history: its live guest's, or the one a guest on its way back has yet to come up on. */
  function historyOf(targetId: BrowserTargetId) {
    const returnTo = entries.get(targetId)?.returnTo;
    return (
      historyOfGuest(targetId) ??
      (returnTo ? wholeHistory(returnTo.entries, returnTo.index) : null)
    );
  }

  /** Keeps a target's history for the guest that comes back for it. */
  function keepHistory(targetId: BrowserTargetId) {
    const history = historyOf(targetId);
    if (history) {
      keptHistories.keep(targetId, history);
    }
  }

  /** Loads the page at `url` from where its file moved to, if it did. */
  function loadWhereMoved(guest: WebContents, url: string) {
    const moved = movedGuestUrl(guest, url);
    if (guest.isDestroyed() || moved === url) {
      return;
    }
    void guest
      .loadURL(moved)
      .catch(noop)
      .then(() => {
        if (!guest.isDestroyed()) {
          guest.navigationHistory.clear();
          publishGuestState(guest);
        }
      });
  }

  /**
   * Sends each load a guest starts where its page's file was, a reload say, to
   * where the file is, until it loads a page from anywhere else.
   */
  function sendLoadsWhereMoved(guest: WebContents) {
    const onStart = ({
      isMainFrame,
      isSameDocument,
      url,
    }: ElectronEvent<WebContentsDidStartNavigationEventParams>) => {
      if (isMainFrame && !isSameDocument) {
        // Once the event is over: a load started in it is lost.
        setImmediate(() => {
          loadWhereMoved(guest, url);
        });
      }
    };
    const onNavigate = (_event: unknown, url: string) => {
      if (movedGuestUrl(guest, url) === url) {
        forgetGuestMoved(guest);
        guest.off("did-start-navigation", onStart);
        guest.off("did-navigate", onNavigate);
      }
    };
    guest.on("did-start-navigation", onStart);
    guest.on("did-navigate", onNavigate);
  }

  function movePage(
    targetId: BrowserTargetId,
    where: (hostPath: string) => string,
  ) {
    const guest = liveGuestOf(targetId);
    const url = guest && movedGuestUrl(guest, guest.getURL());
    if (!guest || !url || movedHostAddress(url, where) === url) {
      return;
    }
    if (noteGuestMoved(guest, (address) => movedHostAddress(address, where))) {
      sendLoadsWhereMoved(guest);
    }
    void hasUnsavedInput(guest).then((isUnsaved) => {
      if (!isUnsaved && !guest.isDestroyed()) {
        loadWhereMoved(guest, guest.getURL());
      }
    });
  }

  /**
   * Keeps a guest's history, standing on its page at `url`, for the page that
   * comes back at that address as `as`: a guest about to close, or with
   * `leaving` one whose page went on to be another tab kind's, which is at the
   * start of its own history from there.
   */
  async function keepHistoryFor({
    as,
    leaving,
    targetId,
    url,
  }: {
    as: BrowserTargetId;
    leaving: boolean;
    targetId: BrowserTargetId;
    url: string;
  }) {
    const guest = liveGuestOf(targetId);
    if (leaving) {
      await new Promise((resolve) => {
        setTimeout(resolve, LEFT_PAGE_STATE_MS);
      });
    } else {
      await pageKeeps.read(targetId);
    }
    if (!guest || guest.isDestroyed()) {
      return;
    }
    const history = historyStandingOn(
      guest.navigationHistory.getAllEntries(),
      guest.navigationHistory.getActiveIndex(),
      url,
    );
    pageKeeps.copy(targetId, as);
    keptHistories.keep(as, history && { ...history, url });
    saveHistoriesLater();
    if (leaving) {
      guest.navigationHistory.clear();
      publishGuestState(guest);
    }
  }

  /**
   * Puts a popup's view over the slot showing its tab, or over its whole
   * window while its page is in HTML full screen: Electron stands a
   * `<webview>` over the window then, and leaves a view where it is.
   */
  function settlePopup(entry: BrowserEntry) {
    const { popupSlot: slot, popupView: view } = entry;
    // The entry's page, which is the view's while both are there: a
    // destroyed view's own can be gone.
    const page = entry.webContents;
    if (!view || !page || page.isDestroyed()) {
      return;
    }
    const window = windowOfEntry(entry);
    const hadKeyboard = page.isFocused();
    if (slot && window && isInFullScreen(entry)) {
      const [width = 0, height = 0] = window.getContentSize();
      placePopupView(view, { height, width, x: 0, y: 0 });
    } else {
      placePopupView(view, slot);
    }
    popupOverlays
      .get(entry.targetId)
      ?.place(view.getVisible() ? view.getBounds() : null);
    // A view gives the keyboard up as it hides. Behind something of the
    // window's its tab is still the one in use, and a hidden view takes keys.
    if (window && hadKeyboard && !page.isFocused()) {
      if (entry.shown) {
        movePopupKeyboard(page, window, true);
      } else {
        takeKeyboardFromNothing(window);
      }
    }
  }

  /** The window an entry's page is in. */
  function windowOfEntry({ targetId }: BrowserEntry) {
    const host = hostOf(targetId);
    return host && !host.isDestroyed()
      ? BrowserWindow.fromWebContents(host)
      : null;
  }

  function isInFullScreen(entry: BrowserEntry) {
    const page = entry.webContents;
    return page !== null && (guests.get(page.id)?.htmlFullScreen ?? false);
  }

  /**
   * A guest of another window's, brought to this one. A guest cannot change
   * the renderer it is attached to, so this is a fresh guest that reloads its
   * page, with its history, in place of the one that goes.
   */
  // A popup's tab going to another window: its view goes with it, keeping
  // the page and its link to the page that opened it, where a tab's guest is
  // loaded again there.
  function movePopup(entry: BrowserEntry, webContentsId: number) {
    const view = entry.popupView;
    const to = [...liveHosts].find((host) => host.id === webContentsId);
    const window =
      to && !to.isDestroyed() ? BrowserWindow.fromWebContents(to) : null;
    if (!view || !window) {
      return;
    }
    const from = hostOf(entry.targetId);
    const fromWindow =
      from && !from.isDestroyed() ? BrowserWindow.fromWebContents(from) : null;
    fromWindow?.contentView.removeChildView(view);
    // The overlay is the old window's; the new one lays its own.
    const overlay = popupOverlays.get(entry.targetId);
    popupOverlays.delete(entry.targetId);
    overlay?.close();
    view.setVisible(false);
    entry.popupSlot = null;
    window.contentView.addChildView(view);
    entry.hostId = webContentsId;
    if (entry.webContents && !entry.webContents.isDestroyed()) {
      movePopupTab(entry.webContents, window);
    }
    notifyEntriesChanged();
  }

  function moveTarget(
    existing: BrowserEntry,
    partitionDir: AbsolutePath,
    hostId: number,
  ) {
    const returnTo = historyOf(existing.targetId);
    keptHistories.forget(existing.targetId);
    if (existing.webContents && !existing.webContents.isDestroyed()) {
      carrySound(existing.webContents, existing.targetId);
    }
    // The page goes on: what waits for it to go waits on, and its reload is no visit.
    const { destructionListeners } = existing;
    existing.destructionListeners = new Set();
    existing.closing = true;
    tellDetached(existing);
    destroyEntry(entries, existing.targetId);
    if (returnTo) {
      noteRestored(existing.targetId, returnTo.url);
    }
    const entry = createEntry({
      hostId,
      partitionDir,
      returnTo,
      targetId: existing.targetId,
    });
    entry.destructionListeners = destructionListeners;
    // The window taking it is showing it, which it says itself only once the
    // guest has come up; until then another window showing this tab must not
    // take it straight back.
    entry.shown = true;
    entries.set(existing.targetId, entry);
    notifyEntriesChanged();
    return waitForAttach(entry);
  }

  /**
   * Moves a page to another window with all it keeps, once it has said what
   * that is. Settles as the guest there is asked for, which `attached` waits
   * on; undefined where nothing had to move.
   */
  async function bringOver(
    targetId: BrowserTargetId,
    webContentsId: number,
  ): Promise<undefined | { attached: Promise<void> }> {
    const existing = entries.get(targetId);
    if (!existing || hostIdOf(existing) === webContentsId) {
      return undefined;
    }
    if (existing.popupView) {
      movePopup(existing, webContentsId);
      return undefined;
    }
    await pageKeeps.read(targetId);
    // Handed on again, or closed, while the page answered.
    if (entries.get(targetId) !== existing) {
      return undefined;
    }
    const attached = moveTarget(existing, existing.partitionDir, webContentsId);
    attached.catch(noop);
    return { attached };
  }

  async function handOffGuest(
    targetId: BrowserTargetId,
    webContentsId: number,
  ) {
    const moved = await bringOver(targetId, webContentsId);
    if (!moved) {
      return;
    }
    await moved.attached.catch(noop);
    const guest = entries.get(targetId)?.webContents;
    if (guest && !guest.isDestroyed()) {
      await settlePage(guest);
    }
  }

  // The spare each window keeps started for its next page tab.
  const spares = createSpareGuests<number, BrowserTargetId, AbsolutePath>({
    close: (targetId) => {
      void browser.closeTarget(targetId);
    },
    isOn: keepsSparePage,
    mayHost: (hostId) =>
      [...liveHosts].some((host) => host.id === hostId) &&
      !isSpareHost(hostId) &&
      !hiddenHosts.has(hostId),
    memoryLevel: readMemoryLevel,
    start: startSpare,
  });

  /**
   * Starts a window's spare: a guest like any tab's, mounted by the window's
   * pool and left on its blank document, under an id minted here that the
   * window's next page tab opens under (`takeSpareId` in `browser-pool.ts`).
   * What its process costs is logged once it has stood a while.
   */
  function startSpare(hostId: number, partitionDir: AbsolutePath) {
    const targetId = BrowserTargetIdSchema.parse(StoreId.newTabId());
    const entry = createEntry({ hostId, partitionDir, spare: true, targetId });
    entries.set(targetId, entry);
    entry.destructionListeners.add(() => {
      spares.left(targetId);
    });
    log.info(`spare guest started targetId=${targetId} hostId=${hostId}`);
    notifyEntriesChanged();
    waitForAttach(entry).then(() => {
      setTimeout(() => {
        if (entries.get(targetId) !== entry || !entry.spare) {
          return;
        }
        const pid = entry.webContents?.getOSProcessId();
        const metric = app.getAppMetrics().find((each) => each.pid === pid);
        log.info(
          `spare guest idle targetId=${targetId} pid=${pid ?? "none"} memoryMB=${metric ? (metric.memory.workingSetSize / 1024).toFixed(1) : "unread"} cpuSeconds=${metric?.cpu.cumulativeCPUUsage?.toFixed(2) ?? "unread"}`,
        );
      }, SPARE_COST_AFTER_MS);
    }, noop);
    return targetId;
  }

  // A tab opened under a spare's id: the guest is that tab's from here, told
  // to the extensions as any tab's is as it attaches, and its window starts
  // another spare.
  function claimSpare(entry: BrowserEntry) {
    entry.spare = false;
    const guest = entry.webContents;
    if (guest && !guest.isDestroyed()) {
      entry.disposers.add(registerPageTab(entry, guest));
      if (entry.shown) {
        selectExtensionTab(guest);
      }
    }
    log.info(
      `spare guest claimed targetId=${entry.targetId} attached=${String(hasGuest(entry))}`,
    );
    spares.left(entry.targetId);
    notifyEntriesChanged();
  }

  function createTarget(
    targetId: BrowserTargetId,
    partitionDir: AbsolutePath,
    host?: { take?: "always" | "parked"; webContentsId: number },
    restoreUrl?: string,
  ): Promise<void> {
    const existing = entries.get(targetId);
    if (existing) {
      if (existing.spare) {
        claimSpare(existing);
      }
      const hostId = hostIdOf(existing);
      if (
        host?.take !== undefined &&
        hostId !== host.webContentsId &&
        (host.take === "always" || canTakeParked(existing, host.webContentsId))
      ) {
        if (existing.popupView) {
          movePopup(existing, host.webContentsId);
          return Promise.resolve();
        }
        // One taken while parked has had nobody use it, so it has said all
        // there is to keep.
        return host.take === "parked"
          ? moveTarget(existing, partitionDir, host.webContentsId)
          : bringOver(targetId, host.webContentsId).then(
              (moved) => moved?.attached,
            );
      }
      // Idempotent: a tab owns at most one guest. Already bound -> reuse it;
      // mount still in flight -> wait on it.
      if (hasGuest(existing)) {
        return Promise.resolve();
      }
      return waitForAttach(existing);
    }

    // A closing window still draws its tabs, whose pages have just gone, and
    // asks for each again. The history kept as they went is for the window
    // that brings the tab back.
    if (host && closingHosts.has(host.webContentsId)) {
      return Promise.reject(new TargetClosedError(targetId));
    }

    readSavedHistories();
    const returnTo = keptHistories.take(targetId, restoreUrl);
    // A tab that opens afresh starts with nothing in `sessionStorage`.
    if (!returnTo) {
      keptSessionStorage.forget(targetId);
    }
    const returnUrl = returnTo?.entries[returnTo.index]?.url;
    if (returnUrl !== undefined) {
      noteRestored(targetId, returnUrl);
    }
    const entry = createEntry({
      hostId: host?.webContentsId ?? null,
      partitionDir,
      returnTo,
      targetId,
    });
    entries.set(targetId, entry);
    const hostId = hostIdOf(entry);
    if (hostId === null) {
      openHost?.();
    } else {
      spares.keepReady(hostId, partitionDir);
    }
    // Publishing the new desired set makes the renderer pool mount a guest
    // `<webview>` for this target; it attaches via will/did-attach-webview,
    // which binds it and resolves entry.attach. Removal (destroyEntry/
    // handleDetach) rejects entry.attach and republishes, so the pool disposes
    // the guest -- no explicit unmount needed.
    notifyEntriesChanged();

    return waitForAttach(entry);
  }

  // Resolve when the guest attaches (entry.attach), reject if the entry is
  // removed first (attach rejects) or nothing mounts within the timeout. The
  // timeout drops the orphaned page-state entry so a retry starts clean.
  function waitForAttach(entry: BrowserEntry): Promise<void> {
    if (entry.attach.settled) {
      return entry.attach.promise;
    }
    const timeout = new Promise<never>((_resolve, reject) => {
      const timer = setTimeout(() => {
        if (nextEntryPhase(entry.phase, "attachTimedOut")) {
          destroyEntry(entries, entry.targetId);
          notifyEntriesChanged();
        }
        reject(new Error(`browser attach timed out: ${entry.targetId}`));
      }, ATTACH_TIMEOUT_MS);
      const clear = () => {
        clearTimeout(timer);
      };
      entry.attach.promise.then(clear, clear);
    });
    return Promise.race([entry.attach.promise, timeout]);
  }

  function listTargets(): Promise<BrowserTarget[]> {
    const targets: BrowserTarget[] = [];

    for (const [targetId, entry] of entries) {
      const wc = entry.webContents;
      // electron/electron#50249: webContents is undefined after destruction in Electron 41+
      // A spare is no one's page yet.
      if (!wc || wc.isDestroyed() || entry.spare) {
        continue;
      }

      targets.push({
        id: targetId,
        title: wc.getTitle() || "about:blank",
        type: "page",
        url: wc.getURL() || "about:blank",
      });
    }

    return Promise.resolve(targets);
  }

  /** Tells the workspace the person used the page `targetId`, unless it was told lately (`personUseToldAt`). */
  function notePersonUsedPage(targetId: BrowserTargetId) {
    const toldAt = personUseToldAt.get(targetId);
    if (toldAt !== undefined && Date.now() - toldAt < USE_MARK_RETRY_MS) {
      return;
    }
    personUseToldAt.set(targetId, Date.now());
    if (toldAt === undefined) {
      onTargetDestroyed(targetId, () => {
        personUseToldAt.delete(targetId);
      });
    }
    notePersonUsedTab(targetId, keptOpenerOfTab(targetId));
  }

  function onTargetDestroyed(
    targetId: BrowserTargetId,
    listener: () => void,
  ): () => void {
    const entry = entries.get(targetId);
    if (!entry) {
      // Already destroyed (or never existed): fire the listener immediately
      // so callers don't have to special-case races.
      listener();
      return noop;
    }
    entry.destructionListeners.add(listener);
    return () => {
      entry.destructionListeners.delete(listener);
    };
  }

  /**
   * The guest a command or a capture is for, once it can be sent one: not
   * being taken down, with the document `judged` names still loaded, and
   * woken, and drawing, when asleep, unless `asleep` says it may stay so.
   * Undefined for a target with no guest.
   */
  async function readyGuest(
    targetId: BrowserTargetId,
    judged: JudgedDocument | undefined,
    { asleep = false }: { asleep?: boolean } = {},
  ): Promise<BrowserEntry | undefined> {
    const entry = entries.get(targetId);
    if (entry?.closing) {
      throw new Error(`Browser target closing: ${targetId}`);
    }
    if (judged) {
      const loaded = loadedDocumentOf(targetId);
      if (judged.url !== loaded) {
        throw new DocumentChangedError(loaded);
      }
    }
    if (entry && !asleep) {
      await wakeGuest(entry, notifyEntriesChanged);
    }
    return entry;
  }

  /** The guest a capture is for, ready as a command's (`readyGuest`); throws for a target with none. */
  async function guestToCapture(
    targetId: BrowserTargetId,
    judged?: JudgedDocument,
  ): Promise<BrowserEntry> {
    const entry = await readyGuest(targetId, judged);
    if (!entry) {
      throw new Error(`Browser target not found: ${targetId}`);
    }
    return entry;
  }

  /**
   * Every command reaches the page through here, so a sleeping guest is
   * woken, and has drawn a frame, before any of them is sent, except one sent
   * `asleep`, which needs nothing drawn. Only an agent's commands keep the
   * page in its window (`isInUse`): the app's own load of a page opened or
   * brought back is no one's work in it. A guest being taken down is neither woken nor sent
   * anything: the commands that reach it then are what its watchers send as
   * they hear it go.
   */
  async function sendToGuest(
    targetId: BrowserTargetId,
    method: string,
    params: unknown,
    frameSession: string | undefined,
    {
      asleep = false,
      byAgent,
      judged,
    }: { asleep?: boolean; byAgent: boolean; judged?: JudgedDocument },
  ) {
    if (byAgent && entries.has(targetId) && isPageWork(method, params)) {
      noteAgentWork(targetId);
    }
    if (byAgent && method.startsWith("Input.")) {
      notePageShown(targetId);
    }
    if (method === "Page.navigate" && frameSession === undefined) {
      notePageSentTo(targetId, (params as { url: string }).url);
    }
    const sentTo = entries.get(targetId);
    if (byAgent && sentTo) {
      sentTo.lastSentByAgentAt = Date.now();
    }
    await readyGuest(targetId, judged, { asleep });
    const dispatch = () =>
      sendCommand({
        byAgent,
        describeHost,
        ensureDebuggerAttached,
        entries,
        frameSession,
        method,
        params,
        targetId,
      });
    if (!isAgentDrivenCommand(method)) {
      return dispatch();
    }
    const driven = entries.get(targetId);
    if (driven && byAgent) {
      noteAgentCommand(driven);
      if (driven.webContents && !driven.webContents.isDestroyed()) {
        agentArrives(driven.webContents);
      }
      driven.hasAgentInput ||= method.startsWith("Input.");
      await emulateFocus(driven);
      ensureDebuggerAttached(driven);
      await holdPickersForAgent(driven);
    }
    const settle = focusGuard.armCommand(
      targetId,
      hostOf(targetId)?.isFocused() ?? false,
      bouncesGuestFocus(method),
    );
    try {
      return await dispatch();
    } finally {
      settle();
    }
  }

  /**
   * Ends a target's guest. With `unload`, a live page first closes as a tab's
   * close does, running its leave handlers (`closePageAfterAsking`), for at
   * most PAGE_CLOSE_MS; the entry then goes either way. Resolves once it has.
   * What is kept of its page is forgotten, unless `keeps`.
   */
  function endTarget(
    targetId: BrowserTargetId,
    { keeps = false, unload }: { keeps?: boolean; unload: boolean },
  ): Promise<void> {
    if (!keeps) {
      keptHistories.forget(targetId);
    }
    saveHistoriesLater();
    const entry = entries.get(targetId);
    // Beside the sleep and wake lines, so a tab unloaded while hidden
    // (`page-clocks.ts`) is told apart in the log from one asleep.
    log.info(
      `guest closed targetId=${targetId} asleep=${String(entry?.asleep ?? false)}`,
    );
    // Resolve only after the destruction listener fires (which happens as
    // part of the disposer chain). If the entry is already gone,
    // onTargetDestroyed fires the listener synchronously.
    const gone = new Promise<void>((resolve) => {
      onTargetDestroyed(targetId, resolve);
    });
    const guest = entry?.webContents;
    const leaving =
      unload && entry && !entry.spare && guest && hasLivePage(guest)
        ? Promise.race([closePageAfterAsking(guest), sleep(PAGE_CLOSE_MS)])
        : Promise.resolve();
    void leaving.then(() => {
      // The page's own close took the entry with it, or the tab came back
      // under its id while the page left.
      if (entries.get(targetId) === entry) {
        destroyEntry(entries, targetId);
        notifyEntriesChanged();
      }
    });
    return gone;
  }

  const capture: NonNullable<BrowserConfig["capture"]> = {
    frame: async (targetId, judged) =>
      captureViewportFrame(await guestToCapture(targetId, judged)),
    hold: async (targetId, attachment) => {
      const entry = await guestToCapture(targetId);
      const held = await holdCapture(entry, attachment);
      putBackLeftPage(entry, attachment);
      return held;
    },
    printToPDF: async (targetId, params, judged) =>
      printPageToPDF(await guestToCapture(targetId, judged), params),
    release: (targetId, hold) => {
      const entry = entries.get(targetId);
      if (entry) {
        releaseCapture(entry, hold);
      }
    },
  };

  /**
   * Puts back what an agent left on a page once its `attachment` has ended,
   * the one place anything agents left on a page is undone: as it leaves,
   * however it does, and as a command or hold of its that was still under
   * way then is answered (one naming no attachment is put back as it is).
   * What an agent still attached has set too stays (`takeWhatIsLeft`), and a
   * frame that has gone took what was left on it along.
   * Nothing here is waited for, so a page that answers nothing keeps no agent
   * from attaching, and nothing wakes a page asleep.
   */
  function putBackLeftPage(
    entry: BrowserEntry,
    attachment: string | undefined,
  ) {
    const { agents, targetId } = entry;
    if (
      (attachment !== undefined && agents.attached.has(attachment)) ||
      entry.closing ||
      entries.get(targetId) !== entry
    ) {
      return;
    }
    if (attachment !== undefined) {
      entry.agentFileRoots.delete(attachment);
    }
    const held = [...entry.captureHolds].filter(([, by]) => by === attachment);
    if (held.length > 0) {
      for (const [hold] of held) {
        releaseCapture(entry, hold);
      }
      tellGuestsChanged();
    }
    const attachedFrames = new Set(entry.frameSessions.values());
    const left = takeWhatIsLeft(agents, attachment).filter(
      ({ frameSession }) =>
        frameSession === undefined || attachedFrames.has(frameSession),
    );
    for (const { frameSession, method, params } of left) {
      void sendToGuest(targetId, method, params, frameSession, {
        asleep: true,
        byAgent: false,
      }).catch(noop);
    }
    if (left.length > 0) {
      log.info(
        `page put back targetId=${targetId} sent=${left.map(({ method }) => method).join(",")}`,
      );
    }
  }

  /** Streams what a guest tells until `signal` aborts: to an agent attached to it as `attachment`, or to one only listening (`BrowserConfig.attach` and `events`). */
  function streamGuest(
    targetId: BrowserTargetId,
    signal: AbortSignal,
    attachment?: string,
  ): Promise<AsyncIterable<BrowserEvent>> {
    const { end, push, stream } = createEventStream<BrowserEvent>(signal);
    const stops: (() => void)[] = [];
    const stop = () => {
      for (const each of stops.splice(0)) {
        each();
      }
    };
    signal.addEventListener("abort", stop, { once: true });
    stops.push(
      subscribeEvents({
        ensureDebuggerAttached,
        entries,
        onDetach: () => {
          stop();
          push({ type: "detached" });
          end();
        },
        onEvent: (method, params, frameSession) => {
          push({
            ...(attachment !== undefined && {
              document: judgedDocumentOf(targetId),
            }),
            ...(frameSession !== undefined && { frameSession }),
            method,
            params,
            type: "cdp",
          });
        },
        targetId,
      }),
    );
    const entry = entries.get(targetId);
    if (attachment !== undefined && entry) {
      entry.agents.attached.add(attachment);
      stops.push(
        subscribeTitle(targetId, () => {
          push({ type: "title" });
        }),
        () => {
          entry.agents.attached.delete(attachment);
          putBackLeftPage(entry, attachment);
        },
      );
    }
    if (signal.aborted) {
      stop();
    }
    return Promise.resolve(stream);
  }

  const browser: BrowserViewManager["browser"] = {
    attach: (targetId, attachment, signal) =>
      streamGuest(targetId, signal, attachment),
    capture,
    hasNoWindow: false,
    closeTarget: (targetId) => {
      pageKeeps.forget(targetId);
      const entry = entries.get(targetId);
      if (entry) {
        entry.closeAsked = true;
      }
      return endTarget(targetId, { unload: true });
    },
    createTarget,
    discardTarget: async (targetId) => {
      // A popup unloaded could never be loaded again with its link to the
      // page that opened it, so it stays as it is.
      if (entries.get(targetId)?.popupView) {
        return;
      }
      // Whoever asks decided a moment ago, and the person may have brought
      // the page up since.
      const isShown = () => entries.get(targetId)?.shown === true;
      if (isShown()) {
        return;
      }
      const entry = entries.get(targetId);
      await pageKeeps.read(targetId);
      // Closed, discarded already, or shown while the page answered.
      if (entries.get(targetId) !== entry || isShown()) {
        return;
      }
      // A discard runs none of the page's leave handlers, as Chromium's does
      // not: the page is put away to load again, not left.
      await endTarget(targetId, { keeps: true, unload: false });
    },
    getTargetMeta: (targetId) => {
      const entry = entries.get(targetId);
      if (!entry) {
        return null;
      }
      return { partitionDir: entry.partitionDir };
    },
    isGuestAsleep: (targetId) => entries.get(targetId)?.asleep ?? false,
    memoryLevel: readMemoryLevel,
    pageTabCount,
    isGuestEdited: (targetId) => isEdited(liveGuestOf(targetId)),
    isGuestPopup: (targetId) => entries.get(targetId)?.popupView != null,
    personInputAt: (targetId) => {
      const guestId = entries.get(targetId)?.webContents?.id;
      const record = guestId === undefined ? undefined : guests.get(guestId);
      return record !== undefined && record.userInputAt > 0
        ? record.userInputAt
        : undefined;
    },
    pageLayout: async (targetId) => {
      const guest = entries.get(targetId)?.webContents;
      return guest && !guest.isDestroyed()
        ? await pageLayoutOf(guest)
        : undefined;
    },
    zoomOutForAgent: async (targetId) => {
      const guest = entries.get(targetId)?.webContents;
      // The window leaves a page at a size the agent asked for as it is, so
      // there is no zoom to wait for.
      if (!guest || hasDesiredGuestSurface(targetId)) {
        return undefined;
      }
      publisher.publish("browser.zoom-out-for-agent", { targetId });
      // Until the window has zoomed it and the page has laid out again.
      for (const deadline = Date.now() + ZOOM_OUT_WAIT_MS; ;) {
        await sleep(ZOOM_OUT_POLL_MS);
        const layout = guest.isDestroyed()
          ? undefined
          : await pageLayoutOf(guest);
        if (
          layout?.zoomedBy === "agent" &&
          layout.width >= AGENT_PAGE_LAYOUT_WIDTH
        ) {
          return layout.zoom;
        }
        if (Date.now() > deadline) {
          return undefined;
        }
      }
    },
    humanCheck: async (targetId) => {
      const guest = entries.get(targetId)?.webContents;
      return guest && !guest.isDestroyed()
        ? await humanCheckOf(guest)
        : undefined;
    },
    humanCheckPassed: async (targetId, check) => {
      const guest = entries.get(targetId)?.webContents;
      return (
        !!guest &&
        !guest.isDestroyed() &&
        (await humanCheckPassed(guest, check))
      );
    },
    isGuestBusy: (targetId) => {
      const entry = entries.get(targetId);
      const guest = entry?.webContents;
      return (
        entry !== undefined &&
        (entry.downloadsRunning > 0 ||
          entry.captureHolds.size > 0 ||
          (guest !== null &&
            guest !== undefined &&
            !guest.isDestroyed() &&
            // Sound a person can hear: a page an agent drives stays muted
            // unless a person or the agent lets it play, and its video
            // would hold it forever.
            ((guest.isCurrentlyAudible() && !guest.isAudioMuted()) ||
              isHeldForMedia(guests.get(guest.id)) ||
              guest.isDevToolsOpened() ||
              isCapturing(guest))))
      );
    },
    getTargetAddress: (targetId) => {
      const guest = entries.get(targetId)?.webContents;
      return guest && !guest.isDestroyed()
        ? guests.addressOf(guest.id, guest.mainFrame)
        : undefined;
    },
    getLoadedDocumentUrl: (targetId) =>
      Promise.resolve(loadedDocumentOf(targetId)),
    contentBlocking: (targets, blocking) => {
      const task = guests.setAdBlocking(targets, blocking);
      if (blocking !== undefined) {
        adBlockingChanged();
      }
      return Promise.resolve({ task, workspace: isBlocking() });
    },
    listTargets,
    tabSound: (targetId, muted) => {
      const guest = liveGuestOf(targetId);
      if (!guest) {
        return Promise.resolve(undefined);
      }
      return Promise.resolve(
        muted === undefined
          ? { state: soundState(guest) }
          : setMutedByAgent(guest, muted),
      );
    },
    tabsWithSoundNews: () =>
      [...entries].flatMap(([targetId, entry]) =>
        !entry.spare &&
        entry.webContents &&
        !entry.webContents.isDestroyed() &&
        hasSoundNews(entry.webContents)
          ? [targetId]
          : [],
      ),
    takeTabSoundNews: (targetId) => {
      const guest = liveGuestOf(targetId);
      return Promise.resolve(guest ? takeSoundNews(guest) : []);
    },
    whenTargetDestroyed: (targetId, signal) =>
      new Promise((resolve, reject) => {
        // Ended, so the call the host made of it and what wraps it end too.
        const end = () => {
          reject(
            new Error("The watch for the target's end was stopped", {
              cause: signal.reason,
            }),
          );
        };
        // Stopped before main got to the call, whose abort is over.
        if (signal.aborted) {
          end();
          return;
        }
        const stop = onTargetDestroyed(targetId, resolve);
        signal.addEventListener(
          "abort",
          () => {
            stop();
            end();
          },
          { once: true },
        );
      }),
    sendCommand: ((
      targetId: BrowserTargetId,
      method: string,
      params?: unknown,
      frameSession?: string,
      judged?: JudgedDocument,
      attachment?: string,
    ) => {
      const entry = entries.get(targetId);
      const send = () =>
        sendToGuest(targetId, method, params, frameSession, {
          byAgent: true,
          ...(judged === undefined ? {} : { judged }),
        });
      return entry
        ? sendNoting(
            entry.agents,
            attachment,
            { frameSession, method, params },
            {
              send,
              settled: () => {
                putBackLeftPage(entry, attachment);
              },
            },
          )
        : send();
    }) satisfies BrowserConfig["sendCommand"],
    sleepGuest: (targetId) => {
      const entry = entries.get(targetId);
      const guest = entry?.webContents;
      if (!entry || entry.asleep || !guest || guest.isDestroyed()) {
        return;
      }
      if (!mayGuestSleep(entry, doingOf(entry, guest))) {
        return;
      }
      sleepGuest(entry, guest);
      notifyEntriesChanged();
    },
    setAgentFileRoots: (targetId, attachment, roots) => {
      const entry = entries.get(targetId);
      if (entry?.agents.attached.has(attachment)) {
        entry.agentFileRoots.set(attachment, roots);
      }
      return Promise.resolve();
    },
    events: (targetId, signal) => streamGuest(targetId, signal),
  };

  function browserOverLink(closed: AbortSignal): AgentsBrowser {
    // Each answer goes back once the guests' reads that follow it are told
    // to whoever reads them again, so a read right after it sees them.
    const answered = <T>(answer: Promise<T>): Promise<T> =>
      answer.finally(tellGuestsChanged);
    return {
      ...browser,
      attach: (targetId, attachment, signal) =>
        browser.attach(targetId, attachment, AbortSignal.any([signal, closed])),
      // A held page reads as busy (`isGuestBusy`) until its last release,
      // so each hold and release is told as an answer is.
      capture: {
        ...capture,
        hold: (targetId, attachment) =>
          answered(capture.hold(targetId, attachment)),
        release: (targetId, hold) => {
          capture.release(targetId, hold);
          tellGuestsChanged();
        },
      },
      contentBlocking: (targets, blocking) =>
        answered(browser.contentBlocking(targets, blocking)),
      events: (targetId, signal) =>
        browser.events(targetId, AbortSignal.any([signal, closed])),
      sendCommand: ((
        targetId: BrowserTargetId,
        method: string,
        params?: unknown,
        frameSession?: string,
        judged?: JudgedDocument,
        attachment?: string,
      ) => {
        const answer = browser.sendCommand(
          targetId,
          method,
          params,
          frameSession,
          judged,
          attachment,
        );
        // Only a navigation changes what the guests' reads say without an
        // event main hears first: the rest are told as their events come.
        return NAVIGATIONS.has(method) ? answered(answer) : answer;
      }) satisfies BrowserConfig["sendCommand"],
      setAgentFileRoots: (targetId, attachment, roots) =>
        answered(browser.setAgentFileRoots(targetId, attachment, roots)),
      tabSound: (targetId, muted) =>
        answered(browser.tabSound(targetId, muted)),
      takeTabSoundNews: (targetId) =>
        answered(browser.takeTabSoundNews(targetId)),
      whenTargetDestroyed: (targetId, signal) =>
        browser.whenTargetDestroyed(
          targetId,
          AbortSignal.any([signal, closed]),
        ),
    };
  }

  /**
   * The address of the document in the guest's main frame, as main saw it
   * arrive; undefined for a target with no live guest.
   */
  function loadedDocumentOf(targetId: BrowserTargetId) {
    const guest = entries.get(targetId)?.webContents;
    return guest && !guest.isDestroyed()
      ? guests.documentOf(guest.id, guest.mainFrame)
      : undefined;
  }

  /** The document a command is judged against (`loadedDocumentOf`). */
  function judgedDocumentOf(targetId: BrowserTargetId): JudgedDocument {
    const url = loadedDocumentOf(targetId);
    return url === undefined ? {} : { url };
  }

  /**
   * Calls `onTitle` each time the guest's page sets its title, by a load or
   * from script, which no event of its debugger says. Answers what stops it.
   */
  function subscribeTitle(targetId: BrowserTargetId, onTitle: () => void) {
    const guest = entries.get(targetId)?.webContents;
    if (!guest || guest.isDestroyed()) {
      return noop;
    }
    guest.on("page-title-updated", onTitle);
    return () => {
      if (!guest.isDestroyed()) {
        guest.off("page-title-updated", onTitle);
      }
    };
  }

  // The panel calls this to reconcile a guest's device emulation to the
  // currently-desired state every time it shows the guest (and whenever the
  // selected device changes): `device: null` clears any override, which also
  // self-heals a guest left emulated by an older CDP session or a park (see
  // setDeviceEmulation's rationale).
  function setEmulatedDevice(
    targetId: BrowserTargetId,
    device: DeviceEmulation | null,
  ) {
    const entry = entries.get(targetId);
    if (!entry) {
      return;
    }
    setDeviceEmulation({ device, ensureDebuggerAttached, entry });
  }

  function setGuestFocus(
    targetId: BrowserTargetId,
    focused: boolean,
    { byPerson = false }: { byPerson?: boolean } = {},
  ) {
    const entry = entries.get(targetId);
    log.info(
      `page keyboard ${focused ? "taken" : "left"} targetId=${targetId} shown=${String(entry?.shown ?? false)} asleep=${String(entry?.asleep ?? false)}`,
    );
    if (!focused) {
      keysForWindow.letGo(targetId);
      return;
    }
    if (byPerson) {
      focusGuard.personTookGuest(targetId);
      return;
    }
    if (focusGuard.bounceGuestFocus(targetId)) {
      return;
    }
    // Only a user taking the guest hands the claim over. Focus that the
    // agent's own command caused (a CDP click, which the guest needs before
    // it can be typed into at all) leaves the keyboard the person's, so it
    // returns once the agent goes quiet.
    if (!focusGuard.isGuarded(targetId)) {
      focusGuard.personTookGuest(targetId);
    }
  }

  function setHostFocus() {
    focusGuard.claimHost();
  }

  function returnsKeyboard(targetId: BrowserTargetId) {
    return focusGuard.returnsKeyboard(targetId);
  }

  function continueDespiteCertificate(targetId: BrowserTargetId, url: string) {
    const guest = entries.get(targetId)?.webContents;
    if (
      !guest ||
      guest.isDestroyed() ||
      !certificateExceptions.allowRefused(guest.id, url)
    ) {
      return false;
    }
    void guest.loadURL(url).catch(noop);
    return true;
  }

  /**
   * Re-enable warnings on a site whose certificate a person let through:
   * the exception goes, and every tab on that site loads again to meet the
   * warning. False when the site had none.
   *
   * The connections already open go first: one made after the certificate
   * was let through is reused without being checked again, so a reload over
   * it would load the page with no warning.
   */
  async function reenableCertificateWarnings(host: string) {
    if (!certificateExceptions.forgetHost(host)) {
      return false;
    }
    const onHost = [...entries.values()]
      .map((entry) => entry.webContents)
      .filter(
        (guest) =>
          guest !== null &&
          !guest.isDestroyed() &&
          URL.parse(guest.getURL())?.host === host,
      );
    await onHost[0]?.session.closeAllConnections();
    for (const guest of onHost) {
      guest?.reloadIgnoringCache();
    }
    return true;
  }

  return {
    keepHistoryFor,
    closeForReopen: async (targetId) => {
      const entry = entries.get(targetId);
      // Kept before the page is asked anything, for a reopen that comes at once.
      keepHistory(targetId);
      if (entry) {
        entry.closeAsked = true;
      }
      await pageKeeps.read(targetId);
      if (entries.get(targetId) === entry) {
        await endTarget(targetId, { keeps: true, unload: true });
      }
    },
    isComingBack: (targetId) => Boolean(entries.get(targetId)?.returnTo),
    reopenPage: (from, to) => {
      readSavedHistories();
      // For one reopened before its page was closed.
      keepHistory(from);
      pageKeeps.move(from, to);
      saveHistoriesLater();
    },
    forgetKeptPage: (targetId) => {
      leavingPages.add(targetId);
      saveHistoriesLater();
      const timer = setTimeout(() => {
        leavingPages.delete(targetId);
        pageKeeps.forget(targetId);
      }, REOPEN_ASK_MS);
      timer.unref();
      return () => {
        clearTimeout(timer);
        leavingPages.delete(targetId);
        saveHistoriesLater();
      };
    },
    clearHistoryOf: (targetId) => {
      const guest = liveGuestOf(targetId);
      if (guest) {
        guest.navigationHistory.clear();
        publishGuestState(guest);
      }
    },
    movePages: (where) => {
      for (const { targetId } of entries.values()) {
        movePage(targetId, where);
      }
    },
    movePage,
    bindHost,
    whenNoHost: (open) => {
      openHost = open;
    },
    whenAgentPageOpens: (placeOf, screenPlaceOf) => {
      agentPopupPlace = placeOf;
      agentScreenPlace = screenPlaceOf;
    },
    whenHiddenPageChanges: (changed) => {
      hiddenPageChanged = changed;
    },
    browser,
    loadPage: async (targetId, url) => {
      await sendToGuest(targetId, "Page.navigate", { url }, undefined, {
        byAgent: false,
      });
    },
    browserOverLink,
    targetIds: () => [...entries.keys()],
    guestsUp: () =>
      [...entries.values()].flatMap((entry) =>
        entry.phase === "live" && !entry.spare ? [entry.targetId] : [],
      ),
    onGuestsChanged: (changed) => {
      guestsChanged.add(changed);
      return () => {
        guestsChanged.delete(changed);
      };
    },
    onTargetDestroyed,
    continueDespiteCertificate,
    reenableCertificateWarnings,
    lastLoadOf: (targetId) => {
      const entry = entries.get(targetId);
      return (entry && lastLoads.get(entry)) ?? null;
    },
    unreachedTargets: () =>
      [...entries.values()].flatMap((entry) => {
        const last = lastLoads.get(entry);
        const guest = entry.webContents;
        return last?.errorCode !== undefined &&
          guest &&
          !guest.isDestroyed() &&
          !guest.isLoading() &&
          guest.getURL() === last.url
          ? [entry.targetId]
          : [];
      }),
    getTargets: (webContentsId) =>
      [...entries.values()]
        .filter((entry) => hostIdOf(entry) === webContentsId)
        .map((entry) => ({
          asleep: entry.asleep,
          attached: hasGuest(entry),
          generation: entry.generation,
          id: entry.targetId,
          navigated: entry.navigated,
          popup: entry.popupView !== null,
          ...(entry.spare ? { spare: true as const } : {}),
        })),
    getTargetsElsewhere: (webContentsId) =>
      [...entries.values()]
        .filter((entry) => !entry.spare && hostIdOf(entry) !== webContentsId)
        .map((entry) => ({
          canTake: canTakeParked(entry, webContentsId),
          isInUse: !isOnHiddenHost(entry) && isInUse(entry),
          targetId: entry.targetId,
        })),
    isPageUsed: (targets) =>
      targets.some((target) => {
        const entry = entries.get(target);
        return entry !== undefined && isUsed(entry);
      }),
    isPageUsedByPerson: (target) => {
      const guestId = entries.get(target)?.webContents?.id;
      return (
        guestId !== undefined && guests.get(guestId)?.usedByPerson === true
      );
    },
    askBeforeClosingPages: async (closing) => {
      const asked = [...entries.values()].filter(
        (entry) =>
          !entry.spare &&
          (closing === "all"
            ? true
            : "hostId" in closing
              ? hostIdOf(entry) === closing.hostId
              : closing.targetIds.includes(entry.targetId)),
      );
      // Every page is read at once, since the close waits on the slowest
      // rather than on all of them in turn; only the questions go one by one.
      const mayAsk = await Promise.all(
        asked.map((entry) => {
          const guest = entry.webContents;
          // A page in the window out of sight has no one to ask, so it closes
          // as one that does not ask would.
          return !guest || guest.isDestroyed() || isOnHiddenHost(entry)
            ? Promise.resolve(false)
            : closingPageMayAskToLeave(guest, pageDialogs);
        }),
      );
      for (const [index, entry] of asked.entries()) {
        const guest = entry.webContents;
        if (!guest || guest.isDestroyed() || !mayAsk[index]) {
          continue;
        }
        if (
          !(await askBeforeClosingPage(guest, entry, {
            bringUp: () => {
              publisher.publish("browser.show-page", {
                targetId: entry.targetId,
              });
            },
            closing: closing === "all" ? "quit" : "close",
            dialogs: pageDialogs,
          }))
        ) {
          return false;
        }
      }
      return true;
    },
    wouldPagesAskToLeave: async () => {
      const asks = await Promise.all(
        [...entries.values()].map((entry) => {
          const guest = entry.webContents;
          return entry.spare ||
            !guest ||
            guest.isDestroyed() ||
            isOnHiddenHost(entry)
            ? Promise.resolve(false)
            : wouldPageAskToLeave(guest, pageDialogs);
        }),
      );
      return asks.includes(true);
    },
    pagesLastPutIn: () => {
      const times = [...entries.values()].flatMap((entry) =>
        entry.spare || isOnHiddenHost(entry)
          ? []
          : (lastPutIn(liveGuestOf(entry.targetId)) ?? []),
      );
      return times.length > 0 ? Math.max(...times) : undefined;
    },
    keptPages: () => keptHistories.all().map(([targetId]) => targetId),
    isHostOf: (webContentsId, targetId) => {
      const entry = entries.get(targetId);
      return entry !== undefined && hostIdOf(entry) === webContentsId;
    },
    handOffGuest,
    popupOf: (targetId) => {
      const entry = entries.get(targetId);
      const page = entry?.popupView ? entry.webContents : null;
      return page && !page.isDestroyed()
        ? { page, state: popupState(page) }
        : null;
    },
    placePopup: (targetId, bounds) => {
      const entry = entries.get(targetId);
      if (entry?.popupView) {
        entry.popupSlot = bounds;
        settlePopup(entry);
      }
    },
    movePopupKeyboard: (targetId, intoPage) => {
      const entry = entries.get(targetId);
      const page = entry?.webContents;
      const window = entry && windowOfEntry(entry);
      if (!entry?.popupView || !page || page.isDestroyed() || !window) {
        return;
      }
      if (entry.shown || !intoPage) {
        movePopupKeyboard(page, window, intoPage);
      }
    },
    overlayPopup: (targetId, look, onDismiss) => {
      const entry = entries.get(targetId);
      const popupView = entry?.popupView;
      const host = hostOf(targetId);
      const window =
        host && !host.isDestroyed()
          ? BrowserWindow.fromWebContents(host)
          : null;
      if (!entry || !popupView || !window) {
        return null;
      }
      popupOverlays.get(targetId)?.close();
      const overlay = openPopupAgentOverlay({
        look,
        onDismiss,
        popupView,
        window,
      });
      popupOverlays.set(targetId, overlay);
      const close = () => {
        entry.disposers.delete(close);
        if (popupOverlays.get(targetId) === overlay) {
          popupOverlays.delete(targetId);
        }
        overlay.close();
      };
      entry.disposers.add(close);
      return close;
    },
    handOffGuestsOf: async (fromWebContentsId, toWebContentsId, staying) => {
      await Promise.all(
        Array.from(entries).flatMap(([targetId, entry]) =>
          hostIdOf(entry) === fromWebContentsId &&
          hasGuest(entry) &&
          // A spare is its window's alone, and goes with it.
          !entry.spare &&
          !staying.includes(targetId)
            ? [bringOver(targetId, toWebContentsId)]
            : [],
        ),
      );
    },
    setEmulatedDevice,
    setGuestFocus,
    zoomGuest: (targetId, factor) => {
      const guest = entries.get(targetId)?.webContents;
      if (!guest || guest.isDestroyed()) {
        return;
      }
      zoomPageForPerson(guest, factor);
      tellZoomMoved(targetId);
    },
    zoomsItself: (targetId) => {
      const guest = entries.get(targetId)?.webContents;
      return (
        !!guest && !guest.isDestroyed() && guest.getZoomMode() === "manual"
      );
    },
    pageKeepsSwipe: async (targetId, { x, y }) => {
      const guest = entries.get(targetId)?.webContents;
      if (!guest || guest.isDestroyed()) {
        return false;
      }
      const zoom = guest.getZoomFactor();
      // Cast: Electron types the script's answer as `any`.
      const answer = (await guest.executeJavaScriptInIsolatedWorld(
        SWIPE_WORLD,
        [
          {
            code: `(${keepsSwipe.toString()})(${String(x / zoom)}, ${String(y / zoom)})`,
          },
        ],
      )) as unknown;
      return answer === true;
    },
    readPageSpot: async (targetId, press) => {
      const guest = entries.get(targetId)?.webContents;
      return guest && !guest.isDestroyed() && isFileUrl(guest.getURL())
        ? readPageSpot(guest, press)
        : null;
    },
    rejoinSiteZoom: (targetId) => {
      const guest = entries.get(targetId)?.webContents;
      if (guest && !guest.isDestroyed()) {
        rejoinSiteZoom(guest);
        tellZoomMoved(targetId);
      }
    },
    zoomGuestAlone: (targetId, factor) => {
      const guest = entries.get(targetId)?.webContents;
      if (!guest || guest.isDestroyed()) {
        return;
      }
      zoomPageAlone(guest, factor);
      publishGuestState(guest);
    },
    setWindowInView: (webContentsId, inView) => {
      coveredPages.setInView(webContentsId, inView);
    },
    setGuestShown: (targetId, shown) => {
      const entry = entries.get(targetId);
      if (entry) {
        const changed = entry.shown !== shown;
        entry.shown = shown;
        if (changed) {
          if (shown) {
            keysForWindow.returned(targetId);
          } else {
            entry.parkedAt = Date.now();
            keysForWindow.letGo(targetId);
            // As the pool does for a `<webview>` it parks.
            if (entry.popupView && entry.webContents && isInFullScreen(entry)) {
              leavePopupFullScreen(entry.webContents);
            }
          }
          log.info(
            `guest ${shown ? "shown" : "parked"} targetId=${targetId} page=${pageKindOf(entry.webContents)} pid=${entry.webContents && !entry.webContents.isDestroyed() ? entry.webContents.getOSProcessId() : "none"}`,
          );
        }
        if (shown) {
          void wakeGuest(entry, notifyEntriesChanged);
          // A spare a window shows ahead of its tab's open reaching main is
          // told to the extensions as that open claims it.
          if (entry.webContents && !entry.spare) {
            selectExtensionTab(entry.webContents);
          }
          if (entry.webContents && !entry.webContents.isDestroyed()) {
            soundShown(entry.webContents);
          }
        }
        if (changed && entry.webContents) {
          pageShownChanged(entry.webContents, shown);
        }
        // Another window showing this tab says so only while this one shows it.
        if (changed) {
          notifyEntriesChanged();
        }
      }
    },
    setFailureShown: (targetId, shown) => {
      const entry = entries.get(targetId);
      if (!entry || failuresShown.has(entry) === shown) {
        return;
      }
      if (shown) {
        failuresShown.add(entry);
        failedLoadRetries.get(entry)?.shown();
      } else {
        failuresShown.delete(entry);
        failedLoadRetries.get(entry)?.hidden();
      }
    },
    spareTaken: (targetId) => {
      const entry = entries.get(targetId);
      if (!entry?.spare) {
        return;
      }
      setTimeout(() => {
        if (entries.get(targetId) === entry && entry.spare) {
          log.info(
            `spare guest closed, its tab never came targetId=${targetId}`,
          );
          void browser.closeTarget(targetId);
        }
      }, SPARE_TAKEN_WAIT_MS);
    },
    allowSound: (targetId) => {
      const guest = liveGuestOf(targetId);
      if (guest) {
        allowSoundOnceShown(guest, entries.get(targetId)?.shown === true);
      }
    },
    setSoundMutedByPerson: (targetIds, muted) => {
      for (const targetId of targetIds) {
        const guest = liveGuestOf(targetId);
        if (guest) {
          setMutedByPerson(guest, muted);
        }
      }
    },
    pageLoaded: async (targetId, waitMs) => {
      const guest = liveGuestOf(targetId);
      if (guest) {
        await loadSettled(guest, waitMs);
      }
    },
    readPageText: async (targetId) => {
      const guest = liveGuestOf(targetId);
      if (!guest) {
        return undefined;
      }
      try {
        return pageTextOfFrames(await readEveryFrame(guest, READ_PAGE_TEXT));
      } catch {
        return undefined;
      }
    },
    readPageWords: async (targetId) => {
      const guest = liveGuestOf(targetId);
      if (!guest) {
        return undefined;
      }
      try {
        return pageWordsOfFrames(await readEveryFrame(guest, READ_PAGE_WORDS));
      } catch {
        return undefined;
      }
    },
    setGuestsPutAway: (targetIds) => {
      const putAway = new Set(targetIds);
      for (const entry of entries.values()) {
        entry.putAway = putAway.has(entry.targetId);
        closeIfPlaying(entry.targetId);
      }
    },
    returnsKeyboard,
    saveHistoriesForQuit: () => {
      if (!isSavedRead || isQuitting) {
        return;
      }
      writeHistoriesNow();
      void keptSessionStorage.writeNow(sessionStorageToSave());
      isQuitting = true;
    },
    setHostFocus,
    forgetSessionStorage: async (isForgotten = () => true) => {
      // The live pages first, which the next periodic read would keep again.
      await Promise.all(
        [...entries.values()].flatMap((entry) => {
          const guest = entry.spare ? undefined : liveGuestOf(entry.targetId);
          return guest ? [clearSessionStorage(guest, isForgotten)] : [];
        }),
      );
      keptSessionStorage.forgetOrigins(isForgotten);
      const kept = sessionStorageToSave();
      await (kept
        ? keptSessionStorage.writeNow(kept)
        : keptSessionStorage.rewriteSaved());
    },
    closePagesForQuit: async () => {
      // A window still up asks for its page again as it goes.
      for (const { id } of liveHosts) {
        closingHosts.add(id);
      }
      // A popup left in a window of its own has no entry, and closes too.
      const popupWindows = [...guests.records()].flatMap((record) =>
        record.role === "popup" &&
        record.entry === null &&
        hasLivePage(record.contents)
          ? [record.contents]
          : [],
      );
      const live = [...entries.values()].flatMap((entry) => {
        const guest = entry.webContents;
        return entry.spare || !guest || !hasLivePage(guest)
          ? []
          : [{ guest, targetId: entry.targetId }];
      });
      // What each page has now, over what it last said, for its tab after the
      // relaunch: read before its unload runs.
      await Promise.all(live.map(({ targetId }) => pageKeeps.read(targetId)));
      if (isSavedRead) {
        writeHistoriesNow();
      }
      await keptSessionStorage.writeNow(sessionStorageToSave());
      await Promise.all([
        ...live.map(({ guest }) => closePageAfterAsking(guest)),
        ...popupWindows.map((contents) => closePageAfterAsking(contents)),
      ]);
    },
    closePagesOfWindow: async (hostId) => {
      closingHosts.add(hostId);
      const live = [...entries.values()].flatMap((entry) => {
        const guest = entry.webContents;
        return entry.hostId !== hostId ||
          entry.spare ||
          !guest ||
          !hasLivePage(guest)
          ? []
          : [{ guest, targetId: entry.targetId }];
      });
      await Promise.all(live.map(({ targetId }) => pageKeeps.read(targetId)));
      const closing = live.flatMap(({ guest, targetId }) => {
        // Closed, or moved to another window, while it was read.
        if (
          liveGuestOf(targetId) !== guest ||
          entries.get(targetId)?.hostId !== hostId
        ) {
          return [];
        }
        return [closePageAfterAsking(guest)];
      });
      saveHistoriesLater();
      await Promise.race([Promise.all(closing), sleep(PAGE_CLOSE_MS)]);
    },
    teardown: () => {
      // A copy: a tab destroyed and made again under its id while the loop
      // runs would otherwise come round again, and again. Each line names the
      // tab, so a quit that never finishes says which one it stopped on.
      for (const targetId of Array.from(entries.keys())) {
        log.info(`quit: closing targetId=${targetId}`);
        destroyEntry(entries, targetId);
      }
      keptHistories.clear();
      notifyEntriesChanged();
    },
  };
}

/**
 * The app's one browser manager, made by whichever asks first: the window
 * binding itself as the guests' host, or the workspace taking the browser
 * its agents drive. Neither waits on the other, so a window that opens before
 * any workspace (a first launch's setup) still hosts the workspace's guests.
 */
export function getBrowserViewManager(): BrowserViewManager {
  return (managerInstance ??= createBrowserViewManager());
}

/**
 * A guest's history recorder, every call guarded: history is never worth a
 * navigation event handler throwing, so a store that cannot be written
 * (a full disk, a locked file) is logged once and recording goes quiet.
 *
 * A tab's navigation is the person's unless an agent's command for that tab
 * came shortly before it started.
 */
function recordHistory(entry: BrowserEntry, guest: WebContents): TabRecorder {
  const { targetId } = entry;
  let recorder: TabRecorder | undefined;
  let failed = false;
  const run = (call: (tab: TabRecorder) => void) => {
    if (failed) {
      return;
    }
    try {
      recorder ??= createTabRecorder({
        actorSince: (startedAt) =>
          (lastAgentWork(targetId) ?? Number.NEGATIVE_INFINITY) >=
          startedAt - AGENT_NAVIGATION_TAIL_MS
            ? "agent"
            : "user",
        keeping: keepsHistory,
        now: Date.now,
        signInAt,
        signInPending,
        sink: getHistoryStore(),
        takeAppHome,
        takeRestored: (urls) => takeRestored(targetId, urls),
        takeTyped,
      });
      call(recorder);
    } catch (error) {
      failed = true;
      log.error(
        `history recording stopped targetId=${targetId} error=${error instanceof Error ? error.message : String(error)}`,
      );
    }
  };
  const history: TabRecorder = {
    commit: (commit) => {
      run((tab) => {
        tab.commit(commit);
      });
    },
    commitSameDocument: (commit) => {
      run((tab) => {
        tab.commitSameDocument(commit);
      });
    },
    failed: (url) => {
      run((tab) => {
        tab.failed(url);
      });
    },
    favicon: (favicon) => {
      run((tab) => {
        tab.favicon(favicon);
      });
    },
    redirect: (url) => {
      run((tab) => {
        tab.redirect(url);
      });
    },
    settle: (after) => {
      run((tab) => {
        tab.settle(after);
      });
    },
    start: (url) => {
      run((tab) => {
        tab.start(url);
      });
    },
    stoppedLoading: () => {
      run((tab) => {
        tab.stoppedLoading();
      });
    },
    title: (title, explicit) => {
      run((tab) => {
        tab.title(title, explicit);
      });
    },
  };
  if (!guest.isDestroyed()) {
    history.settle(navigationSnapshot(guest));
  }
  return history;
}

/** Where a guest stands in its navigation list, for history to compare commits against. */
function navigationSnapshot(wc: WebContents): NavigationSnapshot {
  const history = wc.navigationHistory;
  return {
    index: history.getActiveIndex(),
    length: history.length(),
    urls: history.getAllEntries().map((entry) => entry.url),
  };
}

/** Removes the blank entries behind where a guest stands in its history. */
function dropBlankStart(wc: WebContents) {
  if (wc.isDestroyed()) {
    return;
  }
  const history = wc.navigationHistory;
  const entries = history.getAllEntries();
  for (let index = history.getActiveIndex() - 1; index >= 0; index -= 1) {
    if (entries[index]?.url === "about:blank") {
      history.removeEntryAtIndex(index);
    }
  }
}

// Record that a guest has started loading a real page, and republish so the UI
// can surface it. `about:blank` doesn't count: bindGuest loads it to materialize
// the RenderFrame, and agent-browser's own page bootstrap lands there too, so
// treating it as a navigation would mark every target navigated at birth.
function markNavigated(entry: BrowserEntry, url: string) {
  if (entry.navigated || url === "about:blank") {
    return;
  }
  entry.navigated = true;
  notifyEntriesChanged();
}

// Single notify for any change to the entry set: publish the new
// desired-targets set so the renderer pool reconciles its guests. Called at
// every add (createTarget) and removal (destroyEntry / handleDetach) site.
function notifyEntriesChanged() {
  publisher.publish("browser.targets-changed", null);
  noteLoad();
  tellGuestsChanged();
}

/**
 * The commands an agent sends that change what the guests' reads say
 * (`browserStateOf`) before any event main hears says so.
 */
const NAVIGATIONS: ReadonlySet<string> = new Set([
  "Page.navigate",
  "Page.navigateToHistoryEntry",
  "Page.reload",
]);

/** What `onGuestsChanged` calls. */
const guestsChanged = new Set<() => void>();

/** Tells each `onGuestsChanged` listener that what the guests answer may have changed. */
function tellGuestsChanged() {
  for (const changed of guestsChanged) {
    changed();
  }
}

/**
 * What a page is, for the log, without its address: the scheme, the host,
 * and the extension of the file it names, when it names one.
 */
function pageKindOf(guest: WebContents | null): string {
  if (!guest || guest.isDestroyed()) {
    return "none";
  }
  try {
    const url = new URL(guest.getURL());
    return `${url.protocol}//${url.host}${path.posix.extname(url.pathname)}`;
  } catch {
    return "unknown";
  }
}
