import type { HostFiles } from "./lib/host-files";
import type { HostedFeatures } from "./lib/hosted-features";
import type { ModelAccess } from "./lib/model-access/model-access";
import type { PersonData } from "./lib/person-data";
import type { WorkspacePrinting } from "./lib/printing/workspace-printing";
import type { PreferenceReads } from "./lib/settings/preference-reads";
import type { TabHost } from "./lib/tab-host";
import type { WorkspaceTrash } from "./lib/workspace-trash";
import type { ProtocolMapping } from "devtools-protocol/types/protocol-mapping";

import { type HostedLane } from "@instrument-org/ai-gateway";
import {
  type CaptureContext,
  type CaptureExceptionFunction,
} from "@instrument-org/shared";

import { type AppConnectionStore } from "./lib/apps/connection-record";
import { type McpOAuthStore } from "./lib/apps/mcp/oauth-provider";
import { type SignInPages } from "./lib/apps/sign-in-pages";
import { type StoredAppKey } from "./lib/apps/origin-bound";
import { type WindowPixels } from "./lib/pictures/masked-window";
import { type Bitmap } from "./lib/pictures/png";
import { type MemoryLevel } from "./lib/page-lifetime";
import { type WorkspacePlaces } from "./lib/workspace-places";
import { type Refused } from "./schemas/refused";
import { type ChatId } from "./schemas/chat-id";
import {
  type BrowserTargetId,
  BrowserTargetIdSchema,
  type VisitId,
} from "./schemas/browser-target-id";
import { StoreId } from "./schemas/store-id";
import { type WindowBox } from "./schemas/window-look";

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
   * Whether the guest is the window a page opened, shown as a tab. Loaded
   * again it would have no link to the page that opened it, so it keeps its
   * guest out of sight, asleep.
   */
  isGuestPopup: (targetId: BrowserTargetId) => boolean;
  /**
   * Whether the guest is in the middle of something its page cannot get
   * back after a reload: playing sound, downloading, in a call on the
   * microphone or camera, or open in DevTools.
   */
  isGuestBusy: (targetId: BrowserTargetId) => boolean;
  listTargets: () => Promise<BrowserTarget[]>;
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
import { type AbsolutePath } from "./schemas/paths";

/**
 * What is kept about apps on this computer, outside every mount: the
 * credentials, the OAuth tokens, and the connection records. The workspace
 * reads and writes them through this, never through a file the agent can
 * reach. A write settles once it is on disk, and fails where it isn't; a
 * read fails where the file can't be read.
 */
export interface WorkspaceAppsConfig {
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

/** Someone a ChatGPT or Grok account kept here names, as main is told of them. */
export interface AccountPerson {
  email: string;
  name?: string;
  providerConfigId: string;
  /** Whether the account still has a session, so it isn't one signed out elsewhere. */
  signedIn: boolean;
  type: "chatgpt-account" | "grok-account";
}

/**
 * What the person chose for something they turn on or off, or that main
 * could not read it. Only `true` is a yes, and only `false` is their no.
 */
export type PersonChoice = "not read" | boolean;

/**
 * What the workspace runs on: its places (`WorkspacePlaces`), and here what
 * acts or can change while it runs.
 */
export interface WorkspaceConfig
  extends
    HostFiles,
    HostedFeatures,
    ModelAccess,
    PersonData,
    PreferenceReads,
    TabHost,
    WorkspacePlaces,
    WorkspaceTrash,
    Pick<WorkspaceAppsConfig, "appUse" | "macIconStyle"> {
  apps: Omit<WorkspaceAppsConfig, "appUse" | "macIconStyle">;
  browser: BrowserConfig;
  captureException: CaptureExceptionFunction;
  /** Absent where no app is behind the workspace. */
  printing?: WorkspacePrinting;
  /**
   * Whether the person chose to let native commands run with no sandbox on
   * this computer, where none can be made or none starts. Without it such a
   * command does not run. Asked for each command, since they may change it at
   * any time; the bash worker is sent the answer with the command.
   */
  programsWithoutSandbox?: () => PersonChoice;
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

/** A session of a chat whose agent does something: the chat's own conversation, or one of its tasks. */
export interface AgentSession {
  chatId: ChatId;
  sessionId: StoreId.Session;
}

/** A page a session asks for to work in, with no tab in the window. */
export interface PageToOpen {
  /** Where it goes; a blank page without one. */
  address?: string;
  by: AgentSession;
  /** The chat's downloads folder, where what the page downloads goes: its address can be a download. */
  downloadsTo?: string;
  /** The id agents name it by, which it keeps as it gets a tab. */
  tabId: StoreId.Tab;
}

/**
 * The pages an agent works in with no tab in the window, as the app makes,
 * loads and keeps them. Until `open` has answered, a call that aborts and a
 * run of the workspace that ends each leave no page.
 */
export interface AgentPages {
  /** Closes a blank page that has not gone anywhere. One that has is the chat's, a tab like any other (`tabs`), and stays. */
  close: (tabId: StoreId.Tab) => Promise<void>;
  /**
   * Opens a page at an address, kept as the chat's once it has loaded
   * (`tablessPages`), or a blank one, which becomes the chat's as it first
   * goes to an address, and is closed with the run that asked for it until
   * then. An address that is a file to download keeps no page: the file is
   * the chat's, and its session is told of it as of any its pages download.
   */
  open: (
    page: PageToOpen,
    signal?: AbortSignal,
  ) => Promise<Refused | { address: string } | { download: true }>;
}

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
