import type { Stats } from "node:fs";
import { type ApproximateLocation } from "./schemas/approximate-location";
import type { ProtocolMapping } from "devtools-protocol/types/protocol-mapping";

import {
  type AIGatewayEnv,
  type AIGatewayModelURI,
  type AIGatewayProviderConfig,
  type ClaudeAccountUsage,
  type GetProviderConfigs,
  type HostedLane,
  type ImageModelCache,
  type ModelCache,
  type ModelRoutes,
  type ModelRouteTable,
  type PlatformRefusal,
  type ReportPlatformRefusal,
  type ReasoningEffort,
  type VideoModelCache,
} from "@instrument-org/ai-gateway";
import {
  type CaptureContext,
  type CaptureExceptionFunction,
  type PlanSignInOpensIn,
} from "@instrument-org/shared";

import { type HistoryAction } from "./lib/actions/schema";
import { type AppSettings } from "./lib/app-settings";
import { type AppConnectionStore } from "./lib/apps/connection-record";
import { type McpOAuthStore } from "./lib/apps/mcp/oauth-provider";
import { type SignInPages } from "./lib/apps/sign-in-pages";
import { type StoredAppKey } from "./lib/apps/origin-bound";
import { type FinderEntry } from "./lib/chat/finder-entries";
import { type SentFromDraft } from "./lib/drafts/send-from-folder";
import { type DeviceId } from "./lib/records/device-id";
import { type WindowPixels } from "./lib/pictures/masked-window";
import { type Bitmap } from "./lib/pictures/png";
import { type SkillFeature } from "./lib/skill-features";
import { type MemoryLevel } from "./machines/page-lifetime";
import { type BrowserSiteRead } from "./schemas/browser-site";
import { type CloudService } from "./schemas/cloud-service";
import { type ChatId } from "./schemas/chat-id";
import { type SessionMessageDataPart } from "./schemas/session/message-data-part";
import { type AbsolutePath, type WorkspaceDir } from "./schemas/paths";
import {
  type BrowserTargetId,
  BrowserTargetIdSchema,
  type VisitId,
} from "./schemas/browser-target-id";
import { StoreId } from "./schemas/store-id";
import {
  type PlatformSearchRequest,
  type WebSearchClient,
} from "./schemas/web-search";
import { type WindowBox } from "./schemas/window-look";
import {
  type WindowTabAnswer,
  type WindowTabRequest,
} from "./schemas/window-tab";

/**
 * How wide a page lays out, in CSS pixels, at what zoom, and whose zoom it
 * is: the agent's side zooms a page on its own, any other zoom is the
 * person's. 100% is no one's.
 */
export type PageLayout = {
  width: number;
  zoom: number;
  zoomedBy?: "agent" | "person";
};

/** What a page asks of a person that an agent must not try to get past. */
export type HumanCheckReason = "challenge" | "rate-limit";

/** A page that asks for what only a person can do. */
export type HumanCheck = {
  /**
   * The document that is the check from edge to edge, which another takes the
   * place of once it is passed. Left out for a check laid over a page, whose
   * going away may mean only that it was closed.
   */
  documentId?: number;
  reason: HumanCheckReason;
  url: string;
};

/** A tab's sound as the agent is told it. */
export interface TabSound {
  /** Set when an agent's unmute was refused: the person muted the tab. */
  refused?: true;
  /** Heard, muted by the app or an agent, muted by the person, or making no sound. */
  state: "muted" | "mutedByPerson" | "playing" | "silent";
}

/** A change to a tab's sound the agent driving it has not been told yet. */
export type TabSoundNews = "mutedByPerson" | "startedMuted" | "unmutedByPerson";

export interface BrowserConfig {
  /**
   * What only the app can do toward a picture or a PDF of a guest, which
   * the CDP bridge turns into the answers to `Page.captureScreenshot` and
   * `Page.printToPDF` (`answerCapture`): the app takes the picture or prints
   * the PDF, and the workspace encodes, joins and writes them. Unset where
   * no app is behind the browser (tests, the eval harness), where those
   * commands go to `sendCommand` as any other does.
   */
  capture?: {
    /**
     * What the guest shows now, as its pixels, taken from its surface with
     * the agent's pointer hidden; a guest the window does not show is made
     * to draw. `judged` is as `sendCommand` takes it.
     */
    frame: (
      targetId: BrowserTargetId,
      judged?: JudgedDocument,
    ) => Promise<Bitmap>;
    /**
     * Keeps the guest awake and the agent's pointer hidden while a capture
     * is taken a piece at a time, until as many `release`s; answers the
     * page's zoom, which the pieces are measured under.
     */
    hold: (targetId: BrowserTargetId) => Promise<{ pageZoom: number }>;
    /**
     * The page as a PDF, printed as `Page.printToPDF`'s params ask, with
     * the agent's pointer hidden. `judged` is as `sendCommand` takes it.
     */
    printToPDF: (
      targetId: BrowserTargetId,
      params: unknown,
      judged?: JudgedDocument,
    ) => Promise<Uint8Array>;
    release: (targetId: BrowserTargetId) => void;
  };
  closeTarget: (targetId: BrowserTargetId) => Promise<void>;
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
    /**
     * The downloads folder of the chat a page is made for, where a download
     * its first address starts goes: that can start before the host has said
     * who drives the page.
     */
    downloadsFolder?: string,
  ) => Promise<void>;
  /** Closes a tab's guest while its tab stays, to come back as it is next shown. A page a window shows is kept. */
  discardTarget: (targetId: BrowserTargetId) => Promise<void>;
  /**
   * The address the page in the target is at, moves a web page made without
   * loading another document included; undefined for a target with no live
   * guest. What the agent and the records are told. Never judge access by it:
   * that is `getLoadedDocumentUrl`.
   */
  getTargetAddress: (targetId: BrowserTargetId) => string | undefined;
  getTargetMeta: (
    targetId: BrowserTargetId,
  ) => null | { partitionDir: AbsolutePath };
  /**
   * The address of the document in the guest's main frame, as the main process
   * saw it arrive; undefined for a target with no live guest. What the CDP
   * bridge judges a command against (`sendCommand`'s `judged`), rather than
   * the last navigation event it happened to see, and never an address a
   * page gave itself with `history.pushState`.
   */
  getLoadedDocumentUrl: (
    targetId: BrowserTargetId,
  ) => Promise<string | undefined>;
  /**
   * True where there is no window behind this config, so a task should be left
   * to start a browser of its own rather than pointed at the CDP bridge.
   *
   * Only the eval harness sets it. Without it a run stubs `sendCommand` to an
   * empty object, the bridge answers `Page.navigate` with no `frameId`, and
   * every attempt a task makes to look at what it wrote dies on a protocol
   * error it can do nothing about (docs/findings/a-task-cannot-look-at-what-it-drew.md).
   */
  hasNoWindow: boolean;
  /**
   * What the guest's renderer process costs, from the main process's process
   * metrics: its memory, and its CPU averaged since the previous reading
   * (taken at most every few seconds). Null for a guest with no process.
   * `sharedWith` names the other guests the same process draws, whose cost
   * this is too.
   */
  guestCost: (targetId: BrowserTargetId) => null | {
    cpuPercent: number;
    memoryBytes: number;
    sharedWith: BrowserTargetId[];
  };
  /**
   * When a person last clicked, tapped or typed in the guest, in ms since the
   * epoch, by the guest's own record of input: an agent's dispatched input is
   * not counted. Undefined when nobody has since it was made.
   */
  personInputAt: (targetId: BrowserTargetId) => number | undefined;
  /**
   * Whether the page in the target asks for what only a person can do (a
   * human-verification check, a rate limit), from the main frame's response
   * and a script in an isolated world that answers a word of its own, never
   * page text. Unset where there is no window to read, as in the eval harness.
   */
  humanCheck?: (targetId: BrowserTargetId) => Promise<HumanCheck | undefined>;
  /**
   * Whether a page `humanCheck` named by its document has given way to
   * another of the site's that is loaded, readable and no check.
   */
  humanCheckPassed?: (
    targetId: BrowserTargetId,
    check: { documentId: number; url: string },
  ) => Promise<boolean>;
  /**
   * How the page in a target lays out (`PageLayout`), read from the page
   * when asked. Undefined for a target with no live page or one that zooms
   * itself (a PDF), and unset where there is no window.
   */
  pageLayout?: (targetId: BrowserTargetId) => Promise<PageLayout | undefined>;
  /**
   * Zooms a page out to lay out at the desktop width an agent's pages get
   * (`AGENT_PAGE_LAYOUT_WIDTH`), as the address field's chip shows, on screen
   * or out of sight, until it has been seen and then out of sight a while,
   * when it goes back to its site's zoom. Resolves with the zoom once the page
   * has laid out at it, or undefined when it did not.
   */
  zoomOutForAgent?: (targetId: BrowserTargetId) => Promise<number | undefined>;
  /**
   * How short the system is of memory, by its own account, read when asked.
   * Unset where there is no system to read, as in tests, and pages then
   * close on their clocks alone.
   */
  memoryLevel?: () => Promise<MemoryLevel>;
  /**
   * How many page tabs are kept across every group and window, a discarded
   * page's included, for the lines logged as pages are discarded and come
   * back. Unset where there are no tabs, as in tests.
   */
  pageTabCount?: () => number;
  /** Whether the guest is asleep (`sleepGuest`), until a command or the window showing it wakes it. */
  isGuestAsleep: (targetId: BrowserTargetId) => boolean;
  /**
   * Whether a person entered something into the guest's page since it
   * loaded: typed, pasted, dictated or picked. Unloading the page would lose
   * it, so such a page keeps its guest out of sight, asleep.
   */
  isGuestEdited: (targetId: BrowserTargetId) => boolean;
  /**
   * Whether the guest is in the middle of something its page cannot get
   * back after a reload: playing sound, downloading, in a call on the
   * microphone or camera, or open in DevTools.
   */
  isGuestBusy: (targetId: BrowserTargetId) => boolean;
  listTargets: () => Promise<BrowserTarget[]>;
  /**
   * Sends a guest to an address on the app's own behalf: a page the person
   * opened, or one brought back to where its tab was. Unlike `sendCommand`,
   * it does not count as an agent working in the page, so another window may
   * still take it.
   */
  loadPage: (targetId: BrowserTargetId, url: string) => Promise<void>;
  /**
   * Told just before a blank guest is navigated back to the page its tab was
   * last on (`restoreLastPage`), so the browser's history can tell reopening
   * a page from visiting it.
   */
  noteRestore?: (targetId: BrowserTargetId, url: string) => void;
  /**
   * Whether ads and trackers are blocked in the tabs an agent drives: off
   * when the person turned blocking off for the workspace, or when the agent
   * set `blocking: false` for those tabs. The agent's setting lasts until the
   * app quits and never touches the person's.
   */
  contentBlocking: (
    targets: readonly BrowserTargetId[],
    blocking?: boolean,
  ) => Promise<{ task: boolean; workspace: boolean }>;
  /**
   * A tab's sound, and with `muted` the agent muting or unmuting it
   * (`agent-browser mute`/`unmute`). Undefined for a tab with no page up.
   */
  tabSound: (
    targetId: BrowserTargetId,
    muted?: boolean,
  ) => Promise<TabSound | undefined>;
  /** The tabs whose sound changed in a way the agent has not been told, without taking it. */
  tabsWithSoundNews: () => BrowserTargetId[];
  /** What changed in a tab's sound that the agent has not been told, once. */
  takeTabSoundNews: (targetId: BrowserTargetId) => Promise<TabSoundNews[]>;
  /**
   * Resolves once the target's guest is destroyed, and at once for a target
   * with none. Never resolves once `signal` aborts first: main's rejects,
   * so the call it serves ends, and the host's never settles.
   */
  whenTargetDestroyed: (
    targetId: BrowserTargetId,
    signal: AbortSignal,
  ) => Promise<void>;
  sendCommand<M extends CdpMethod>(
    targetId: BrowserTargetId,
    method: M,
    ...args: CdpSendArgs<M>
  ): Promise<CdpReturn<M>>;
  /**
   * `frameSession` sends the command to a frame of the page that runs in a
   * process of its own, by the session id the guest's debugger attached it
   * under (`Target.attachedToTarget`), rather than to the page. `judged` is
   * the document of the guest's main frame the command was judged against
   * (`getLoadedDocumentUrl`): where main has another loaded, the command is
   * refused with a `DocumentChangedError` naming it.
   */
  sendCommand(
    targetId: BrowserTargetId,
    method: string,
    params: unknown,
    frameSession?: string,
    judged?: JudgedDocument,
  ): Promise<unknown>;
  /**
   * Stops a guest drawing while no slot shows it: no frames, no animation
   * frames, throttled timers, its page kept as it is. The next command sent to
   * it, or the window showing it, wakes it. Ignored for a guest the window
   * shows, in HTML full screen, being recorded, or busy (`isGuestBusy`).
   */
  sleepGuest: (targetId: BrowserTargetId) => void;
  /**
   * The folders on this computer the agent driving a guest can read, or null
   * once no agent is connected. While they are set, a page the agent can read
   * may not take the tab to a file outside them (a link, a script setting
   * `location`), so the agent cannot use a page of its own to open a file it
   * could not open itself. Resolves once they are set.
   */
  setAgentFileRoots: (
    targetId: BrowserTargetId,
    roots: null | readonly string[],
  ) => Promise<void>;
  /**
   * What the guest tells, in the order it happened, until `signal` aborts
   * (`BrowserEvent`): every event of its debugger, the page setting its
   * title where `titles` asks for that, and last its debugger letting go of
   * it. Hearing starts as this is called, so a command sent after it is
   * heard; a target with no guest is let go of at once.
   */
  events: (
    targetId: BrowserTargetId,
    signal: AbortSignal,
    options?: { documents?: boolean; titles?: boolean },
  ) => Promise<AsyncIterable<BrowserEvent>>;
}

/** The document of a guest's main frame a command was judged against; `url` absent for none. */
export interface JudgedDocument {
  url?: string;
}

/** What a guest tells an agent's connection (`BrowserConfig.events`). */
export type BrowserEvent =
  /**
   * An event of the guest's debugger. `frameSession` is set on an event from
   * a frame attached under a session of its own (see `sendCommand`), and
   * absent on the page's own. `document` is the document of the guest's main
   * frame as main had it when it heard the event (`getLoadedDocumentUrl`),
   * set where `documents` asks for it.
   */
  | {
      document?: JudgedDocument;
      frameSession?: string;
      method: string;
      params: unknown;
      type: "cdp";
    }
  /**
   * The debugger let go of the guest: its tab closed, or another window
   * took its page. Nothing follows it.
   */
  | { type: "detached" }
  /** The page set its title, by a load or from script, which no event of its debugger says. */
  | { type: "title" };

export interface BrowserTarget {
  id: BrowserTargetId;
  title: string;
  type: "page";
  url: string;
}

export {
  type BrowserTargetId,
  BrowserTargetIdSchema,
  type VisitId,
  VisitIdSchema,
} from "./schemas/browser-target-id";

/**
 * What is kept about apps on this computer, outside every mount: the
 * credentials, the OAuth tokens, and the connection records. The workspace
 * reads and writes them through this, never through a file the agent can
 * reach. A write settles once it is on disk, and fails where it isn't; a
 * read fails where the file can't be read.
 */
export interface WorkspaceAppsConfig {
  connections: AppConnectionStore;
  /** Take away an app's keys, tokens and connection on this computer; `disconnectApp` says so. */
  forget: (slug: string) => Promise<void>;
  /**
   * The app's stored keys, each with the origin it was saved for. The
   * workspace sends a key only to the addresses `keyOrigins` gives for it.
   */
  getCredentials: (slug: string) => Promise<StoredAppKey[]>;
  /** Keeps the keys `change` makes of the app's stored ones as it saves, beside the others the app has. */
  saveCredentials: (
    slug: string,
    change: (stored: StoredAppKey[]) => StoredAppKey[],
  ) => Promise<void>;
  /** The slug of every app a key, tokens or a connection is stored for on this computer. */
  storedFor: () => Promise<string[]>;
  /**
   * Present in the desktop app: backs OAuth MCP apps with the sealed key file
   * of their sign-ins. Optional so headless and test contexts run without sign-in.
   * The relay redirect is where a vendor sends back a sign-in made with
   * Instrument's own client for `service`, on its way to the callback server. The
   * relay token URL is where such a sign-in's code is redeemed and its token
   * refreshed when our API holds the client's secret.
   */
  oauth?: {
    pages: SignInPages;
    relayRedirectUrl: (service: string) => string;
    relayTokenUrl: (service: string) => string;
    store: McpOAuthStore;
  };
}

/** A frame of a window, kept where it was taken until it is given (`WindowCamera.frame`). */
interface WindowFrame {
  /** Names the frame to `WindowCamera.frame`. */
  frameId: string;
  /** Where the mouse pointer is, as fractions of the window's width and height; undefined when it is outside the window. */
  pointer?: { x: number; y: number };
}

export interface WindowCamera {
  /**
   * A frame of a window as it is drawn now; undefined for a window that is
   * gone, hidden or minimized, or has no frame to give.
   */
  capture: (window: number) => Promise<undefined | WindowFrame>;
  /**
   * The frame `capture` named `frameId`, as its pixels, which the workspace
   * blanks, draws the pointer on and encodes (`maskedWindow`). Each frame
   * is given once; undefined for one given already or let go of.
   */
  frame: (frameId: string) => Promise<undefined | WindowPixels>;
  /**
   * What a page's guest shows: the document of every frame in it, as the
   * main process saw each load, where its main frame's password, one-time
   * code and typing fields are (as fractions of the guest), and whether a
   * frame in it has one. Undefined where any of that cannot be told.
   */
  pageShows: (
    tabId: string,
  ) => Promise<
    | undefined
    | { documents: string[]; fields: WindowBox[]; hasFrameField: boolean }
  >;
}

/**
 * The hosted limiter (`HostedLimiter`) as the workspace reaches it: a request
 * acquires a lease, which it releases when it ends.
 */
export interface HostedLeases {
  /**
   * Resolves once the request may go out, with the lease it holds. Rejects
   * with the signal's reason if `signal` aborts first, which takes it out of
   * the queue, as releasing its lease does.
   */
  acquire(
    request: {
      /** Goes ahead of the requests in its queue that are not `ahead`. */
      ahead?: boolean;
      /** The queue it waits in: the chat's session, or "" for none. */
      key: string;
      /** `agent` (the default) is paced under the per-minute limit. */
      lane?: HostedLane;
      /**
       * The lease it holds once granted, named by the caller so it can
       * release a grant it never read; one is picked when this is left out.
       */
      lease?: string;
    },
    options?: { signal?: AbortSignal },
  ): Promise<{ lease: string }>;
  /**
   * Frees the lease's slot; `refusal` is the code our platform refused the
   * request with, if it did (`HostedRelease`).
   */
  release(ended: { lease: string; refusal?: string }): void;
}

/**
 * The files a page on disk may load: the deepest folder of either list that
 * holds a file decides, and one in neither is refused. Each is a folder, or a
 * file by itself, where it really is (`openedHostPath`).
 */
export interface PageFiles {
  mayNotRead: readonly string[];
  mayRead: readonly string[];
}

/** A key file main seals, by its name in the machine folder's `keys/`. */
export type KeyFileName =
  | "app-credentials"
  | "app-oauth"
  | "chatgpt-account"
  | "grok-account"
  | "providers";

/** A key file as main read it: its JSON text, no file, or one it couldn't read or unseal. */
export type KeyFileRead =
  | { json: string; kind: "read" }
  | { kind: "none" }
  | { kind: "unreadable" };

/** A connection as main is told of it: everything but its key. */
type KeylessConnection = Omit<AIGatewayProviderConfig.Type, "apiKey">;

/** Someone a ChatGPT or Grok account kept here names, as main is told of them. */
export interface AccountPerson {
  email: string;
  name?: string;
  providerConfigId: string;
  /** Whether the account still has a session, so it isn't one signed out elsewhere. */
  signedIn: boolean;
  type: "chatgpt-account" | "grok-account";
}

/** Claude Code's sign-ins as main read them, as far as an account check reads them. */
interface ClaudeAccountsRead {
  accounts: { id: string; kind: string; plan?: string }[];
  /** `not-installed` while there is no Claude Code here. */
  kind: string;
}

export interface WorkspaceConfig {
  apps: WorkspaceAppsConfig;
  appVersion: string;
  browser: BrowserConfig;
  captureException: CaptureExceptionFunction;
  /**
   * This install of the app on this machine, which every chat record this
   * process writes is filed under: the only writer of each log and marks
   * file whose name carries it. Chosen before the workspace starts, from
   * what the machine's state holds and the hardware it runs on.
   */
  deviceId: DeviceId;
  /**
   * How much each app is used, by slug, an AI's by its service's: the order
   * the person's lists of apps are in. Absent where nothing measures it.
   */
  appUse?: () => Record<string, number>;
  /**
   * How macOS styles its apps' icons now, as one string to compare, which the
   * address a Mac app's icon is drawn from names. Undefined off macOS, and
   * absent where no window draws one.
   */
  macIconStyle?: () => string | undefined;
  /**
   * The window that answers what a chat asks of its tabs, and mounts the pages
   * it makes, where a host has several: exactly one must, or a tab an agent
   * opens would open once per window. Every window answers where this is not
   * given or names none.
   */
  windowForChat?: (chatId: string | undefined) => number | undefined;
  /**
   * The tab a chat's agent works from, by its id, as the host reads it from
   * the tabs it keeps, sent with each ask a window answers so the window
   * places what the chat opens where the host would; none for a chat with
   * no tab.
   */
  chatTabOf?: (chatId: ChatId) => string | undefined;
  /**
   * The pages agents opened to work in with no tab in the window (`tabless`),
   * which the host keeps as page tabs in no group, each its chat's: `keep`
   * keeps one whose page is made already, until its page goes or it is given
   * a group (`adopt`); `list` reads them, oldest first; `backToNoGroup`
   * takes the group off one given it for a show the window refused. None
   * outlives a relaunch. Absent where the host keeps no tabs.
   */
  tablessPages?: {
    backToNoGroup: (tabId: StoreId.Tab) => void;
    keep: (page: { chatId: ChatId; tabId: StoreId.Tab; url: string }) => void;
    list: () => readonly TablessPage[];
  };
  /**
   * Answers what an agent asks of the tabs that the host answers itself,
   * from the tabs it keeps, with or without a window; undefined for an ask
   * a window answers (`askWindow`).
   */
  answerTabAsk?: (
    request: Omit<WindowTabRequest, "requestId">,
  ) => Promise<Omit<WindowTabAnswer, "requestId"> | undefined>;
  /** Takes the picture of a window `instrument window look` shows the agent. Absent where there is no window to take one of. */
  windowCamera?: WindowCamera;
  /**
   * What the system's file manager calls each drive at `roots` (`C:\`), by
   * its root, for the Files sidebar's Locations: "Local Disk (C:)" on
   * Windows. Answers within a moment with what it knows, so the sidebar never
   * waits on the system; a root it does not name yet goes by its letter.
   * Absent off Windows, where a disk is named by the folder it is mounted at.
   */
  driveNames?: (roots: string[]) => Promise<Record<string, string>>;
  /** Desktop decoration after the default output folder exists. */
  ensureOutputFolderIcon?: (folderPath: string) => Promise<void>;
  /**
   * What the Finder knows about a folder's entries beyond what `stat` says
   * (packages, hidden extensions, hidden entries), for the file browser's
   * listing. Absent off macOS and in builds without the Mac module.
   */
  finderEntries?: (folder: string) => Promise<FinderEntry[]>;
  /**
   * Where a Finder alias leads, for the file browser to follow one as it
   * follows a symbolic link; undefined for a path that is not an alias.
   * Absent off macOS and in builds without the Mac module.
   */
  resolveAlias?: (path: string) => Promise<string | undefined>;
  /**
   * Whether the person's own views of this computer keep a file or folder
   * closed: the app's own data (each workspace's keys, sign-ins and browser
   * profiles, its records), which the channel the viewers read files
   * through refuses too. Files leaves such an entry out of a listing, and
   * answers such a folder as refused by the app. Absent, nothing is.
   */
  isRefusedFile?: (hostPath: string) => Promise<boolean>;
  /**
   * Where macOS stands on the app reaching a Mac app: Calendar, Reminders,
   * Contacts and Photos by their own privacy settings, any other app by
   * whether it may be controlled. `request` raises the system's prompt when nobody has
   * answered it, and waits for the answer. `automation` asks whether an app
   * whose data has a setting of its own may be controlled (Photos' search).
   * `unknown` where macOS can't say now (an app it only answers for while it
   * runs); absent off macOS.
   */
  macAppAccess?: (
    app: { bundleId: string; name: string },
    options: { automation?: true; request: boolean },
  ) => Promise<"allowed" | "denied" | "not-asked" | "unknown">;
  /**
   * Whether one of macOS's own permission prompts is on screen now, as the
   * window list says: what a look the system holds is waiting on. Absent off
   * macOS.
   */
  macosPromptOnScreen?: () => Promise<boolean>;
  getAIProviderConfigs: GetProviderConfigs;
  /**
   * The connections main signs in to (Instrument's, with the sign-in's
   * token, and Claude Code's accounts) and the accounts signed out without
   * the person asking, read now. The host keeps them in its copy of main's
   * state; it asks for them where it must have what main changed just
   * before, as the default model calls main makes after a sign-in, and
   * takes the answer into that copy.
   */
  mainConnections?: () => Promise<{
    providerConfigs: AIGatewayProviderConfig.Type[];
    unavailableProviders: string[];
  }>;
  /**
   * Every connection there is, the ones turned off in Settings too, for
   * what turns one off or on. Absent, `getAIProviderConfigs` stands in.
   */
  allAIProviderConfigs?: () => AIGatewayProviderConfig.Type[];
  /**
   * The model a new chat starts on, as Settings › Default model has it: what
   * a turn another computer asks of this one runs on when the ask names no
   * model. Absent, such a turn has none.
   */
  defaultModelURI?: () => Promise<AIGatewayModelURI.Type | undefined>;
  /**
   * The default model Settings stores, whoever chose it, and the Instrument
   * model it stands in for until a plan starts, if it does. A save without
   * `standsInFor` clears what it stood in for, and settles once it is
   * stored. Absent, nothing is stored, and the app chooses no default of
   * its own.
   */
  storedDefaultModel?: {
    read(): {
      modelURI?: AIGatewayModelURI.Type;
      standsInFor?: AIGatewayModelURI.Type;
    };
    save(
      modelURI: AIGatewayModelURI.Type,
      options: { standsInFor?: AIGatewayModelURI.Type },
    ): Promise<void>;
  };
  /**
   * The Instrument account's `state`, as the platform's billing status gives
   * it: `read` asks the platform now (`signed-out` with no account, undefined
   * with no answer in time), and `lastRead` answers what the last status
   * read for this sign-in said, undefined before one. Absent, the account's
   * state is never known.
   */
  accountState?: {
    lastRead(): string | undefined;
    read(): Promise<string | undefined>;
  };
  /**
   * The connections turned off in Settings, by id, which
   * `getAIProviderConfigs` leaves out. Absent, none is.
   */
  disabledProviderConfigIds?: () => ReadonlySet<string>;
  /**
   * This computer's key files, which main seals with the system's keyring
   * and the host reads and writes whole as JSON text, each by its name in
   * the machine folder's `keys/`. `read` answers `none` for no file and
   * `unreadable` for one that can't be unsealed, and fails for one it
   * couldn't read, which the host then asks for again; `write` answers
   * whether the file was written, which it isn't without a keyring, the
   * file then left as it was. `canSave` says whether there is a keyring to
   * seal with. Absent, nothing is kept across launches.
   */
  keyFiles?: {
    canSave(): Promise<boolean>;
    read(name: KeyFileName): Promise<KeyFileRead>;
    write(name: KeyFileName, json: string): Promise<{ saved: boolean }>;
  };
  /**
   * Tells main the saved keys' connections, without their keys, and the
   * connections turned off, for what main shows of them: setup, the image
   * and video model settings, and the model list a window shows first.
   */
  noteConnections?: (connections: {
    /** The ChatGPT and Grok accounts with a session, without their tokens. */
    accounts: KeylessConnection[];
    disabled: string[];
    keys: KeylessConnection[];
    /** In the order the accounts were first signed in to, ChatGPT's first. */
    people: AccountPerson[];
  }) => void;
  /**
   * Tells main which of an account type's accounts are signed out without
   * the person asking, for its notices: all of them, each time.
   */
  noteSignedOut?: (
    type: "chatgpt-account" | "grok-account",
    accounts: { id: string; label?: string }[],
  ) => void;
  /**
   * What a ChatGPT or Grok sign-in needs of main: the page opened where
   * `opensIn` says, the app's window brought to the front after a sign-in
   * in the person's own browser, the address ChatGPT's sign-in comes back
   * to on main's sign-in callback server (started if it isn't), and the
   * sign-in setup our platform serves now, as it answered (undefined when
   * it can't be reached in time).
   */
  planSignIns?: {
    chatGPTRedirectURI(): Promise<string>;
    focusApp(): void;
    openPage(page: {
      opensIn: PlanSignInOpensIn;
      provider: "chatgpt" | "grok";
      url: string;
    }): Promise<void>;
    setup(provider: "chatgpt" | "grok"): Promise<unknown>;
  };
  /**
   * Claude Code's sign-ins, which main reads by running it: `status` reads
   * them again (`force` even when read moments ago), `statusKnown` settles
   * once main's first read of them this launch has, whatever it found, and
   * `usage` reads an account's usage windows, null when it can't.
   */
  claudeAccount?: {
    status(options: { force?: boolean }): Promise<ClaudeAccountsRead>;
    statusKnown(): Promise<void>;
    usage(accountId: string): Promise<ClaudeAccountUsage | null>;
  };
  /**
   * Clears Settings' image and video models where they are on a connection
   * just removed, saying so with the ones that take their place.
   */
  forgetMediaModelsOf?: (
    removed: Pick<AIGatewayProviderConfig.Type, "displayName" | "id" | "type">,
  ) => void;
  /**
   * The image model every chat makes images with, as Settings › Image model
   * has it: a model on one connection. With none stored, the host stores the
   * one `firstImageModelURI` picks from the connections that make images,
   * and answers undefined only when none does. Absent, that pick is used
   * and stored nowhere.
   */
  imageModelURI?: () => Promise<AIGatewayModelURI.Type | undefined>;
  /**
   * Each connection's image models as last listed, for a list that can't be
   * read now (OpenRouter's catalog offline). Absent, such a model is tried
   * with no settings.
   */
  imageModelCache?: ImageModelCache;
  /**
   * The video model every chat makes videos with, as Settings › Video model
   * has it, stored and picked as `imageModelURI` is.
   */
  videoModelURI?: () => Promise<AIGatewayModelURI.Type | undefined>;
  /** Each connection's video models as last listed, as `imageModelCache`. */
  videoModelCache?: VideoModelCache;
  /**
   * Whether the Instrument account's plan would run one of its hosted
   * features now, as the platform last said: false while the free
   * allowance is spent or the plan leaves it out, so the workspace asks
   * nothing of the platform that it would refuse. Absent, or undefined for
   * a feature not yet heard about, the feature is taken as available.
   */
  isHostedFeatureAvailable?: (feature: "decisions") => boolean | undefined;
  /**
   * Whether a search from a model on the person's own provider goes through
   * the platform's search first: true only while signed in, the platform's
   * switch for it is on, and its plan would run search, as it last said.
   * Absent or false, such a model searches through its provider.
   */
  isPlatformSearchForEveryModel?: () => boolean;
  /**
   * Whether one of the app's Developer flags is on now, read when a session
   * writes its skill catalog and when a skill loads (`skill-features.ts`),
   * and for tasks on the person's other computers (`computers.ts`). Absent,
   * every flag is off.
   */
  isFeatureOn?: (feature: SkillFeature | "other_computers") => boolean;
  /** The app's own settings, which `instrument settings` reads and sets. Absent where no app is behind the workspace. */
  appSettings?: AppSettings;
  /**
   * Whether the person lets the agent offer to send the team a problem it
   * found in the app (`offer_feedback`). Absent means it may.
   */
  mayOfferFeedback?: () => boolean;
  /**
   * Whether the person lets a chat that settles ask its model for their
   * likely next message (`next-message.ts`). Absent means it may.
   */
  maySuggestNextMessage?: () => boolean;
  /**
   * Whether the person lets the chat's agent hear what they did in the app
   * (`lib/actions/`): the note on each message they type and
   * `instrument activity`. Absent means it may.
   */
  mayShareActions?: () => boolean;
  /**
   * Whether the person keeps a history in the app: off, nothing they do
   * goes into the action log and no AI request into the activity log, as
   * the app's own history stops taking their pages and files. Absent means
   * it does.
   */
  mayKeepHistory?: () => boolean;
  /**
   * What the person did that the app's history and download list keep
   * rather than the action log (`lib/actions/`): the pages they visited in
   * their own tabs, the files they opened, in the app or in another app from
   * it, and the files they downloaded. Those from
   * `since` to `until`, both included, newest first and with one opened again
   * within a minute kept once, the latest: `limit` of them, or all where there
   * are fewer. Absent, there are none.
   */
  readPersonHistory?: (range: {
    limit: number;
    since: number;
    until: number;
  }) => Promise<HistoryAction[]>;
  /**
   * Every site the in-app browser has cookies, site data or visits for,
   * read from its profile and history, which only the app can open: `window
   * sites` lists them. Absent where no app is behind the workspace.
   */
  readBrowserSites?: () => Promise<BrowserSiteRead[]>;
  /**
   * The person's approximate location, from the platform's lookup of this
   * computer's internet address, kept by the app for an hour and forgotten
   * when the computer wakes from sleep: `instrument location` reads it, and
   * only the agent of a chat allowed it hears it. Undefined when the lookup
   * found nothing or failed; absent where no app is behind the workspace.
   */
  approximateLocation?: () => Promise<ApproximateLocation | undefined>;
  /**
   * Whether the in-app browser keeps anything for the sites of these
   * addresses (a cookie, session ones included, Local Storage or IndexedDB),
   * where any sign-in to them would be. Absent where no app is behind the
   * workspace.
   */
  browserHasSiteData?: (addresses: readonly string[]) => Promise<boolean>;
  /**
   * What the `printers` commands need of the app: Chromium to turn a page
   * into the PDF it prints, and on Windows to print a page. Absent where no
   * app is behind the workspace.
   */
  printing?: {
    /**
     * A page as the PDF Chromium prints from it: its CSS page size, no
     * margins of Chromium's own. `leftOut` names the files it asked for that
     * are not among `files`.
     */
    pdfOfPage: (
      hostPath: string,
      files: PageFiles,
    ) => Promise<{ leftOut: string[]; pdf: Uint8Array }>;
    /**
     * Prints an HTML page on Windows with no dialog, through Chromium, each
     * page laid on the paper at its size (`paper` in points), resolving once
     * Windows has the job. With any file it asked for in `leftOut`, nothing
     * went to the printer.
     */
    printSilently: (job: {
      copies: number;
      file: string;
      files: PageFiles;
      /** Which pages, as 1, 1-3 or 1,3-4; all when absent. */
      pages?: string;
      paper?: { height: number; width: number };
      printer: string;
      sides?: "long" | "one" | "short";
    }) => Promise<{ leftOut: string[] }>;
  };
  /**
   * Who is signed in, for the agents to know whose work it is: the account's
   * email and, when the account gives one, name, or undefined while nobody is. Read when a session's
   * context is built rather than at boot, since a sign-in comes and goes;
   * absent altogether where there is no account to read (scripts, evals).
   */
  getUser?: () => Promise<undefined | { email: string; name?: string }>;
  /**
   * `workspace.db`, the database this computer keeps for the workspace
   * (`workspace-db.ts`): the index of its chats and tasks, rebuilt from the
   * workspace whenever it is missing or out of date, and the activity log of
   * the model requests it made. Outside the workspace, in its machine folder,
   * so a workspace in a synced folder never carries a live database, and a
   * moved workspace keeps it. Absent where nothing should persist (tests,
   * scripts), and then every read derives from the stores and no activity is
   * recorded.
   */
  workspaceDbFile?: AbsolutePath;
  /**
   * This computer's folder, Electron's userData: the runtime folder, each
   * workspace's machine folder, the registry of workspaces, the app's own
   * Chromium profile and machine preferences. Closed to every command the
   * agent runs, but for what the rules open in it.
   */
  userDataDir: AbsolutePath;
  /**
   * Where finished work goes when nobody said where (`outputFolderPath`):
   * the workspace's own folder once the person picked where it is kept,
   * whose top level is theirs. Absent while the workspace is kept in the
   * app's own data, and wherever there is no person's folder (tests,
   * scripts, evals), and then it is `Instrument` in their Documents.
   */
  outputDir?: AbsolutePath;
  /**
   * This computer's own folder for the workspace, outside it: the folder
   * rules (`permissions.json`), the in-app browser's profile, the apps'
   * installed servers, and the app's keys and window state, none of which
   * travels with the workspace. The agent reaches none of it.
   */
  workspaceMachineDir: AbsolutePath;
  /**
   * Where every chat's work folder is, the workspace's own folder in
   * `~/.instrument/work/`: `workDir(id)` is the folder named by the chat's
   * id in it.
   */
  workFoldersDir: AbsolutePath;
  /**
   * Replace a provider config's credential if it has already expired,
   * resolving once the replacement is in or the wait gave up. The model proxy
   * awaits it for the config a request names before reading the configs, so
   * a request made before a refresh timer fires (just after launch or a wake)
   * carries a credential the provider accepts. Absent where no credential
   * expires.
   */
  refreshExpiredCredentials?: AIGatewayEnv["Variables"]["refreshExpiredCredentials"];
  /**
   * Replace a provider config's credential the provider refused with a 401;
   * the model proxy sends the request once more when it answers true. Absent
   * where no credential can be replaced.
   */
  replaceRefusedCredential?: AIGatewayEnv["Variables"]["replaceRefusedCredential"];
  modelCache: ModelCache;
  /**
   * The connection this computer settled on for each model a chat names
   * through another computer's connection (`routeModel`). Absent, a model
   * is still routed, just worked out afresh each time.
   */
  modelRoutes?: ModelRoutes;
  /**
   * Where `modelRoutes` are kept between runs: the workspace's
   * `state.json` in its machine folder, which main writes with the rest of
   * that file. `read` answers them all, read once a run; `remember` keeps
   * one more.
   */
  storedModelRoutes?: {
    read(): Promise<ModelRouteTable>;
    remember(key: string, providerConfigId: string): void;
  };
  nodeExecEnv: Record<string, string>;
  /**
   * How hard every model request this process makes is asked to think, for
   * a run that pins it (an eval's `--effort`). Absent, each request takes its
   * model's own catalog default; nothing in the app sets it.
   */
  reasoningEffort?: ReasoningEffort;
  /**
   * Whether native commands (node, python, uv, pnpm, ffmpeg, git) are held
   * to Settings › Permissions with Seatbelt on macOS. A plain flag, because
   * native commands run in the bash worker, which is sent a snapshot of the
   * config with each command. Off, native commands run unwrapped, as they do
   * off macOS.
   */
  nativeSandbox?: boolean;
  /**
   * Whether the person chose to let native commands run with no sandbox on
   * this computer, where none can be made or none starts. Without it such a
   * command does not run. Asked for each command, since they may change it at
   * any time; the bash worker is sent the answer with the command.
   */
  programsWithoutSandbox?: () => boolean;
  pnpmBinPath: AbsolutePath;
  /**
   * Told the words of each message a person sends, for the app to look up the
   * titles of the pages it links to by their bare addresses.
   */
  lookUpSentLinkTitles?: (text: string) => void;
  /**
   * Told the moment a message from a draft is written, before the turn it
   * starts: the draft, the message, and what of the draft's folder the
   * message carried. The host, which keeps the drafts, marks the draft sent,
   * and answers once it has: a turn that ended first would leave the draft.
   */
  draftSent?: (sent: {
    carried: SentFromDraft;
    draftId: string;
    messageId: StoreId.Message;
  }) => Promise<void>;
  /**
   * Told when a draft claimed for a message that was to send once the
   * agent's turn ended will not be sent: a stop let it go unwritten. The
   * host makes the draft the person's again, waiting in its chat.
   */
  draftReleased?: (draftId: string) => void;
  /**
   * The guide step a draft's request was written by, read as a message
   * from that draft is written, for the note on it (`data-guideStep`).
   * Undefined for a draft no guide wrote into, and for one whose words no
   * longer open with the guide's quote.
   */
  guideStepOf?: (sent: {
    draftId: string;
    prompt: string;
  }) => Promise<SessionMessageDataPart.GuideStepDataPart | undefined>;
  /**
   * Paces the model proxy's requests to our own platform under what it
   * admits at once and a minute, shared with the app's other hosted calls
   * (`HostedLimiter`), by lease.
   */
  hostedLimiter?: HostedLeases;
  /**
   * Told of a web search our platform refused for the account's plan, so
   * the plan's status is read again (`platformWebSearch`).
   */
  noteHostedRefusal?: (refusal: PlatformRefusal) => void;
  /**
   * What a web search through the platform is sent with, asked for each
   * search (`platformWebSearch`); undefined while no one is signed in to
   * Instrument.
   */
  platformSearchRequest?: () => Promise<PlatformSearchRequest | undefined>;
  /** Told about each hosted request our platform refused (no plan, a spent window). */
  reportPlatformRefusal?: ReportPlatformRefusal;
  /**
   * Told of an error as bad as a crash that the person has no sign of.
   * `shown` is what the app says of it to them, which can name a chat and is
   * never sent; without it they are told nothing. It says nothing of a
   * report, which the app adds. `evenIfSent` is for what helps them where
   * the report goes on its own; the rest is then left unsaid.
   */
  reportUnseenError?: (
    error: unknown,
    about: {
      context?: CaptureContext;
      shown?: {
        body: string;
        chatId?: ChatId;
        chatTitle?: string;
        evenIfSent?: boolean;
        title: string;
      };
    },
  ) => void;
  registryDir: AbsolutePath;
  rootDir: WorkspaceDir;
  /**
   * The one folder on this computer for what the app can always rebuild,
   * shared by every workspace on it and never inside one: the `bin` links,
   * the managed Python, the caches and config of the app's own uv, pnpm and
   * npm, and the skills the app ships, prepared there since nothing may
   * write into the signed bundle the updater replaces. `runtimeLayout` names
   * its folders.
   */
  runtimeDir: AbsolutePath;
  /**
   * Where every chat's folder is read and written: the local copy in the
   * workspace's machine folder (`records/chats/`) where the app's copier
   * runs, which copies it to and from `.instrument/chats/`; that folder
   * itself where there is no copier (tests, scripts).
   */
  chatsDir: AbsolutePath;
  systemSkillsDir: AbsolutePath;
  /**
   * Where 1.x kept its tasks, `tasks/` under the root: what the 1.x
   * migration reads, and names a new chat stays clear of while a folder
   * there waits to move. Absent for a workspace in a folder the person
   * picked, which no 1.x build kept and whose top level is theirs, and
   * wherever nothing 1.x made is opened (evals, scripts).
   */
  legacyTasksDir?: AbsolutePath;
  /**
   * The system's temp folders, which the agent writes with no card. Absent,
   * they are the system's own (`/tmp`, `/var/tmp` and `os.tmpdir()`). A test
   * names none: its fixtures live in the system's temp folder and stand for
   * folders outside every one the agent reaches.
   */
  tempFolders?: readonly AbsolutePath[];
  /**
   * Asks the service syncing a folder to download a file it keeps by name
   * only, without reading it, and answers once asked. Absent, nothing asks.
   */
  requestDownload?: (file: string) => Promise<void>;
  /**
   * The cloud service syncing the folder a path is in (`cloudServiceOf` on
   * this computer), which `filePresence` asks to tell a file not delivered
   * yet from one that is gone. Absent, no folder is taken for a synced one.
   */
  cloudServiceOf?: (file: string) => CloudService | undefined;
  /**
   * Whether a file is on this computer by name only, read from its own flag
   * (macOS's `SF_DATALESS`) without downloading it, given the stats a look
   * just read. Absent, its block count alone tells (`keptByNameOnly`).
   */
  isDataless?: (file: string, stats: Stats) => boolean;
  trashItem: (path: AbsolutePath) => Promise<void>;
  /**
   * Moves a thing to the Trash where Undo can put it back, answering the id
   * `putBackFromTrash` takes, or null when it can't come back. Absent,
   * things go by `trashItem`, with no way back.
   */
  trashItemUndoably?: (path: AbsolutePath) => Promise<null | string>;
  /** Puts back what `trashItemUndoably` moved, by its id; throws with why it can't. */
  putBackFromTrash?: (id: string) => Promise<void>;
  // Path to the bundled `uv` binary (escape hatch for python/pip/uv commands).
  uvBinPath: AbsolutePath;
  // The bundled uutils binaries (`coreutils`, `find`, `xargs`, `diffutils`,
  // `grep`) that answer the shell's GNU text commands natively; absent, those
  // commands stay the shell's own.
  uutilsDir?: AbsolutePath;
  // Whether a uutils or sed call the reviewed rules allow runs outside the native
  // sandbox (`shell-commands/unsandboxed-uutils.ts`). Off, every call runs
  // sandboxed, which is what a test gets unless it asks.
  uutilsOutsideSandbox?: boolean;
  // The directory's icons the app ships, one file for each service that has
  // one (`readDirectoryIcons`); absent, a service is drawn with its site's.
  directoryIconsDir?: AbsolutePath;
  // The bundled Mac helper behind the Calendar, Reminders and Contacts apps'
  // server and iCloud Drive's app folders; absent off macOS and in builds that
  // do not carry it.
  macHelperBinPath?: AbsolutePath;
  // How the Mac apps' MCP server the app ships starts (`lib/mac-apps/main.ts`):
  // a program and the arguments ahead of the server's name, run with
  // `nodeExecEnv`. Absent off macOS, where no app is `runtime: bundled`.
  macAppsServer?: { args: string[]; command: string };
  // The Seatbelt launcher (`instrument-seatbelt`) native commands start
  // through on macOS, applying a profile compiled once per set of rules;
  // absent, they start through sandbox-exec.
  seatbeltHelperPath?: AbsolutePath;
  // MXC's launcher (`wxc-exec.exe`) native commands start through on Windows
  // once its canary passed; absent off Windows and where it is not shipped.
  mxcExecPath?: AbsolutePath;
  // Where the system keeps the person's own folders, which is not always under
  // the home folder by its English name: Windows moves Desktop and Documents
  // into OneDrive, and Linux names them in the desktop's language.
  knownFolders?: Record<KnownFolder, string>;
  webSearch: WebSearchClient;
}
export type KnownFolder =
  | "desktop"
  | "documents"
  | "downloads"
  | "music"
  | "pictures"
  | "videos";
type CdpMethod = keyof ProtocolMapping.Commands;
type CdpParams<M extends CdpMethod> = ProtocolMapping.Commands[M]["paramsType"];

type CdpReturn<M extends CdpMethod> = ProtocolMapping.Commands[M]["returnType"];

// CDP commands declare paramsType as a (possibly empty) tuple where the only
// element may be optional. Map that to overloaded call signatures so callers
// either omit params (no-arg or all-optional commands) or pass a typed object.
type CdpSendArgs<M extends CdpMethod> =
  CdpParams<M> extends []
    ? []
    : CdpParams<M> extends [infer P]
      ? [params: P]
      : CdpParams<M> extends [(infer P)?]
        ? [params?: P]
        : never;

/**
 * A page a chat's agent opened to work in that has no tab in the window
 * (`WorkspaceConfig.tablessPages`): its guest is up, mounted out of sight,
 * and every session of the chat drives it as a tab of the chat's, by the id
 * agents name it by (`tabId`), which it keeps as it is given a group.
 */
export interface TablessPage {
  chatId: ChatId;
  tabId: StoreId.Tab;
  targetId: BrowserTargetId;
}

/**
 * The browser view showing a page: one of a window tab's visits (`VisitId`),
 * or a page given an id of its own as it is made.
 */
export function browserTargetOf(page: StoreId.Tab | VisitId): BrowserTargetId {
  return BrowserTargetIdSchema.parse(page);
}

/**
 * {@link browserTargetOf}, or null for an id that names no browser view, as a
 * visit kept by a build whose ids were of another shape does.
 */
export function browserTargetOrNull(
  page: StoreId.Tab | VisitId,
): BrowserTargetId | null {
  return parseBrowserTargetId(page);
}

/** A browser view's id from a string that may not be one, or null. */
export function parseBrowserTargetId(value: string): BrowserTargetId | null {
  const result = BrowserTargetIdSchema.safeParse(value);
  return result.success ? result.data : null;
}
