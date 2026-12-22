import type { Protocol } from "devtools-protocol";
import type { ProtocolMapping } from "devtools-protocol/types/protocol-mapping";

import { z } from "zod";

import { noteBrowserAgentActivity } from "../../../lib/browser-agent-activity";
import { watchBrowserEvents } from "../../../lib/browser-events";
import { DocumentChangedError } from "../../../lib/document-changed-error";
import {
  answerCapture,
  isAnsweredCapture,
} from "../../../lib/pictures/answer-capture";
import {
  agentPathOfFileUrl,
  isLocalAddress,
} from "../../../lib/local-page-address";
import { shellPath } from "../../../lib/shell-path";
import {
  otherFolders,
  unsandboxedOperandRefusal,
  type WorkspaceFsLayout,
} from "../../../lib/workspace-fs-layout";
import {
  type BrowserTargetId,
  type JudgedDocument,
  type WorkspaceConfig,
} from "../../../types";
import { type WorkspaceServerParentRef } from "../types";

// CDP wire envelopes. Inbound is from agent-browser (untrusted JSON), outbound
// either has `result` (typed by command) or `error`, plus async event frames.
export interface CdpEventFrame<E extends CdpEventName = CdpEventName> {
  method: E;
  params: CdpEventParams<E>;
  sessionId: string;
}
/**
 * A command from the agent. `sessionId` names the tab it is for, and is
 * absent on a command for the browser as a whole; `params` is absent on a
 * command that takes none.
 */
const CdpRequestSchema = z.object({
  id: z.number().int(),
  method: z.string(),
  params: z.unknown().optional(),
  sessionId: z.string().optional(),
});
export type CdpRequest = z.output<typeof CdpRequestSchema>;
export type CdpResponse =
  | { error: { code: number; message: string }; id: number }
  | { id: number; result: unknown };
type CdpEventName = keyof ProtocolMapping.Events;
type CdpEventParams<E extends CdpEventName> = ProtocolMapping.Events[E][0];

// How long a `Page.navigate` answer is held for the main frame's load before
// it is released anyway. Under agent-browser's 30s per-command timeout with
// margin; a page slower than this is better returned (the agent can `wait` or
// re-read) than left to trip that timeout.
export const NAVIGATE_HOLD_CAP_MS = 20_000;

/** A wait for the main frame's load, resolvable early by `cancel`. */
interface HeldNavigate {
  cancel: () => void;
  promise: Promise<void>;
}

/**
 * Tracks which frame is the main one and lets a navigate wait for its load.
 *
 * Electron answers `Page.navigate` the moment the load commits, before the
 * document has parsed, and agent-browser's `open` returns on that answer. So
 * the bridge holds the answer until the main frame's load, which this gate
 * reports from `Page.frameStoppedLoading`. Only the main frame counts: a
 * listing carries a dozen ad iframes, some still finishing the page being left
 * when the navigate is issued, and any one of them stopping would release the
 * hold onto a page whose `<title>` had not parsed. The main frame is the one
 * whose `Page.frameNavigated` carries no `parentId`; its id holds across
 * navigations.
 */
export function createMainFrameLoadGate() {
  let mainFrameId: string | undefined;
  let releasePending: (() => void) | undefined;

  return {
    observe(method: string, params: unknown): void {
      if (method === "Page.frameNavigated") {
        const { frame } = params as Protocol.Page.FrameNavigatedEvent;
        if (frame.parentId === undefined) {
          mainFrameId = frame.id;
        }
        return;
      }
      if (method === "Page.frameStoppedLoading") {
        const { frameId } = params as Protocol.Page.FrameStoppedLoadingEvent;
        if (frameId === mainFrameId) {
          releasePending?.();
        }
      }
    },
    /**
     * A `promise` that resolves on the main frame's next load, or after
     * `capMs`, whichever comes first. Create it before forwarding the navigate
     * so a load racing the answer is not missed; `cancel` resolves it at once
     * (a same-document navigation that will never fire a load).
     */
    nextMainFrameLoad(capMs: number): HeldNavigate {
      let resolveLoad!: () => void;
      const promise = new Promise<void>((resolve) => {
        resolveLoad = resolve;
      });
      const cap: { timer?: ReturnType<typeof setTimeout> } = {};
      const done = () => {
        clearTimeout(cap.timer);
        if (releasePending === done) {
          releasePending = undefined;
        }
        resolveLoad();
      };
      cap.timer = setTimeout(done, capMs);
      releasePending = done;
      return { cancel: done, promise };
    },
  };
}

/** The most document requests kept open per session; a page that never finishes its frames' loads cannot grow it past this. */
const OPEN_DOCUMENTS_CAP = 64;

/**
 * Hands a frame's document load back to the session that started it.
 *
 * A navigation of a frame that runs in a process of its own starts on the
 * session of the frame it is in (the page's, or an outer frame's), which
 * reports `Network.requestWillBeSent` and `Network.responseReceived`, and
 * finishes on the frame's own session once its document commits there, which
 * alone reports `Network.loadingFinished`. agent-browser counts requests per
 * session (`--observe`'s network settle, `wait --load networkidle`), so the
 * request stays in flight for it until the wait gives up. `observe` sees every
 * event and says when a frame's finish closes a document request its outer
 * session still has open, so the finish goes out on that session too.
 */
function createDocumentHandoff() {
  const open = new Map<string, Set<string>>();
  const PAGE = "";
  return {
    /** Drops what a detached frame's session had open. */
    forget(frameSession: string): void {
      open.delete(frameSession);
    },
    /**
     * Notes an event on `session` (undefined for the page's own) and, for a
     * frame's finish of a document request its outer session (`parent`,
     * undefined for the page) started, returns that session.
     */
    observe(
      method: string,
      params: unknown,
      session: string | undefined,
      parent: string | undefined,
    ): undefined | { parent: string | undefined } {
      // CDP's JSON, typed by the protocol rather than checked.
      const { requestId, type } = (params ?? {}) as {
        requestId?: unknown;
        type?: unknown;
      };
      if (typeof requestId !== "string") {
        return undefined;
      }
      const key = session ?? PAGE;
      if (method === "Network.requestWillBeSent") {
        if (type !== "Document") {
          return undefined;
        }
        const ids = open.get(key) ?? new Set<string>();
        open.set(key, ids);
        ids.add(requestId);
        if (ids.size > OPEN_DOCUMENTS_CAP) {
          const [oldest] = ids;
          if (oldest !== undefined) {
            ids.delete(oldest);
          }
        }
        return undefined;
      }
      if (
        method !== "Network.loadingFinished" &&
        method !== "Network.loadingFailed"
      ) {
        return undefined;
      }
      open.get(key)?.delete(requestId);
      if (session === undefined) {
        return undefined;
      }
      return open.get(parent ?? PAGE)?.delete(requestId) === true
        ? { parent }
        : undefined;
    },
  };
}

export function hasLoaderId(result: unknown): boolean {
  return (
    typeof result === "object" &&
    result !== null &&
    typeof (result as { loaderId?: unknown }).loaderId === "string"
  );
}

// Agent traffic that is not the agent doing anything: a recording session acks
// every frame it is handed, so counting those would report the browser as busy
// for as long as the recording runs rather than while something is happening in
// it. Everything else -- clicking, typing, navigating, reading the page --
// counts, because from outside the pane they are all the same news.
const SILENT_COMMANDS = new Set(["Page.screencastFrameAck"]);

/** Why the agent's command is refused while its tab shows a file it may not read. */
const PAGE_SHOWS_FILE_OUTSIDE =
  "This tab is showing a file outside the folders you can read, so it cannot be read or used from here. Open one of your own pages, or ask the user.";

/** Why the agent's command is refused while a frame shows a file it may not read. */
const FRAME_SHOWS_FILE_OUTSIDE =
  "This frame is showing a file outside the folders you can read, so it cannot be read or used from here.";

/**
 * Commands the agent may still send while its tab shows a file it could not
 * read: leaving or reloading the page, switching on the event domains
 * agent-browser opens a connection with (the page's frames among them, which
 * are announced only once the gate opens), and undoing a pause it set up
 * before the tab got there. Anything that reads the page, acts in it, or
 * could hold or change it for the person (a request interception, a
 * debugger, blocked addresses, emulation) is refused, and so is any
 * `Target.*` command the bridge does not answer itself.
 */
const PASSES_CLOSED_FILE_GATE =
  /^(?:(?:Page|Runtime|Network|DOM|CSS|Log|Accessibility|Inspector|Security|Performance)\.enable|Page\.(?:navigate|navigateToHistoryEntry|reload|stopLoading|stopScreencast|screencastFrameAck|setLifecycleEventsEnabled)|Fetch\.(?:disable|continueRequest|continueWithAuth|failRequest)|Debugger\.(?:disable|resume)|Target\.setAutoAttach)$/;

/**
 * How a page's frames are attached when the agent asks for it: only a frame
 * that runs in a process of its own (a cross-site iframe), never a worker or
 * anything else the page starts, and never paused at its start, so a frame
 * the person is looking at never waits on an agent that went away before
 * letting it run. Turning it off carries no filter, which the browser refuses
 * ("Target filter should be empty when disabling auto-attach").
 */
export function frameAutoAttach(
  autoAttach: boolean,
): Protocol.Target.SetAutoAttachRequest {
  const base = { autoAttach, flatten: true, waitForDebuggerOnStart: false };
  return autoAttach
    ? { ...base, filter: [{ type: "iframe" }, { exclude: true }] }
    : base;
}

/**
 * Events that carry a page's content or its addresses, held back while the
 * gate is closed.
 */
const WITHHELD_EVENTS =
  /^(?:Page\.screencastFrame|Runtime\.(?:consoleAPICalled|exceptionThrown|bindingCalled)|Log\..*|DOM\..*|CSS\..*|Accessibility\..*|Debugger\..*|Console\..*|Network\..*|Fetch\..*)$/;

/**
 * Events that name an address, held back whenever the address is a file the
 * agent could not read: a navigation's own events arrive before the document
 * it loads, so the gate has not closed yet.
 */
const ADDRESSED_EVENTS = /^(?:Network|Fetch|Page)\./;

/**
 * Connections to each target, so the main process forgets an agent's folders
 * only once no agent is connected to the tab.
 */
const connectionsByTarget = new Map<BrowserTargetId, number>();

/** The targets an agent asked for the frames of, which the last connection to leave each stops. */
const watchedForFrames = new Set<BrowserTargetId>();

/**
 * Settings an agent can change on its page that would go on acting for the
 * person after it leaves, each with the command that puts it back: an
 * interception or a debugger that would hold the page with nobody left to
 * release it, blocked addresses, a slowed network or CPU, scripts or a check
 * switched off, an emulated place, time, language or browser, a trace left
 * running.
 */
const UNDONE_ON_LEAVING: Record<string, [string, Record<string, unknown>]> = {
  "Debugger.enable": ["Debugger.disable", {}],
  "Emulation.setCPUThrottlingRate": [
    "Emulation.setCPUThrottlingRate",
    { rate: 1 },
  ],
  "Emulation.setEmulatedMedia": [
    "Emulation.setEmulatedMedia",
    { features: [], media: "" },
  ],
  "Emulation.setGeolocationOverride": [
    "Emulation.clearGeolocationOverride",
    {},
  ],
  "Emulation.setLocaleOverride": ["Emulation.setLocaleOverride", {}],
  "Emulation.setScriptExecutionDisabled": [
    "Emulation.setScriptExecutionDisabled",
    { value: false },
  ],
  "Emulation.setTimezoneOverride": [
    "Emulation.setTimezoneOverride",
    { timezoneId: "" },
  ],
  "Emulation.setTouchEmulationEnabled": [
    "Emulation.setTouchEmulationEnabled",
    { enabled: false },
  ],
  "Emulation.setUserAgentOverride": [
    "Emulation.setUserAgentOverride",
    { userAgent: "" },
  ],
  "Fetch.enable": ["Fetch.disable", {}],
  "Network.emulateNetworkConditions": [
    "Network.emulateNetworkConditions",
    {
      downloadThroughput: -1,
      latency: 0,
      offline: false,
      uploadThroughput: -1,
    },
  ],
  "Network.setBlockedURLs": ["Network.setBlockedURLs", { urls: [] }],
  "Network.setCacheDisabled": [
    "Network.setCacheDisabled",
    { cacheDisabled: false },
  ],
  "Network.setExtraHTTPHeaders": [
    "Network.setExtraHTTPHeaders",
    { headers: {} },
  ],
  "Page.setBypassCSP": ["Page.setBypassCSP", { enabled: false }],
  "Security.setIgnoreCertificateErrors": [
    "Security.setIgnoreCertificateErrors",
    { ignore: false },
  ],
  "Tracing.start": ["Tracing.end", {}],
};

/**
 * What a connection left on its page that would go on acting there for the
 * person after the agent leaves: a script run in every new document (one
 * that reads a password field as it is typed, say), a binding the page can
 * call, a setting in `UNDONE_ON_LEAVING`.
 */
export interface LeftOnPage {
  bindings: Set<string>;
  changed: Set<string>;
  scripts: Set<string>;
}

export function emptyLeftOnPage(): LeftOnPage {
  return { bindings: new Set(), changed: new Set(), scripts: new Set() };
}

/**
 * Notes a setting as the agent's command for it is sent, so one the page
 * never answered, which may have taken effect, is put back too.
 */
export function noteSetting(left: LeftOnPage, method: string) {
  if (method in UNDONE_ON_LEAVING) {
    left.changed.add(method);
  }
}

export function noteLeftOnPage(
  left: LeftOnPage,
  method: string,
  params: unknown,
  result: unknown,
) {
  switch (method) {
    case "Page.addScriptToEvaluateOnNewDocument": {
      // The debugger's answer, typed by the protocol rather than checked.
      const { identifier } = (result ??
        {}) as Partial<Protocol.Page.AddScriptToEvaluateOnNewDocumentResponse>;
      if (identifier) {
        left.scripts.add(identifier);
      }
      return;
    }
    case "Page.removeScriptToEvaluateOnNewDocument": {
      const { identifier } =
        params as Protocol.Page.RemoveScriptToEvaluateOnNewDocumentRequest;
      left.scripts.delete(identifier);
      return;
    }
    case "Runtime.addBinding": {
      left.bindings.add((params as Protocol.Runtime.AddBindingRequest).name);
      return;
    }
    case "Runtime.removeBinding": {
      left.bindings.delete(
        (params as Protocol.Runtime.RemoveBindingRequest).name,
      );
      return;
    }
    case "Tracing.end": {
      left.changed.delete("Tracing.start");
      return;
    }
    default: {
      noteSetting(left, method);
    }
  }
}

/** The commands that take back what a connection left on its page. */
export function undoLeftOnPage(
  left: LeftOnPage,
): [string, Record<string, unknown>][] {
  return [
    ...[...left.scripts].map(
      (identifier): [string, Record<string, unknown>] => [
        "Page.removeScriptToEvaluateOnNewDocument",
        { identifier },
      ],
    ),
    ...[...left.bindings].map((name): [string, Record<string, unknown>] => [
      "Runtime.removeBinding",
      { name },
    ]),
    ...[...left.changed].flatMap((method) => {
      const undo = UNDONE_ON_LEAVING[method];
      return undo ? [undo] : [];
    }),
  ];
}

/** One page an agent's connection drives, under the session id its frames carry. */
export interface TargetSession {
  /** Stops listening to the page and puts back what the agent changed on it and its frames. */
  end: () => void;
  /** Whether a session id is this page's own or one of its frames'. */
  owns: (sessionId: string) => boolean;
  /** Handles one of the agent's commands for this page or one of its frames, in arrival order. */
  run: (message: CdpRequest) => void;
  sessionId: string;
  targetId: BrowserTargetId;
}

/**
 * A frame of the page that runs in a process of its own, which the guest's
 * debugger attaches under a session of its own once the agent asks for the
 * page's frames (`Target.setAutoAttach`). The agent addresses it by that
 * session id, as Chromium gave it.
 */
interface Frame {
  /** Whether the agent was told of it; a frame it never heard of takes no commands. */
  announced: boolean;
  /** Its frame id, which Chromium uses as its target id. */
  frameId: string;
  left: LeftOnPage;
  /** The session it was announced on: the page's, or the frame it is inside. */
  parent: string | undefined;
  /** The address of its document, as its attachment and its own navigations name it. */
  url: string | undefined;
}

/**
 * Whether the page in a tab is a local file the agent could not have read.
 *
 * Judged against `currentUrl`, the document of the guest's main frame as the
 * main process has it (`getLoadedDocumentUrl`); never against the last
 * navigation event the bridge happened to hear, which a page can outrun and
 * the agent can switch off. Closed until the task's layout has been read, so
 * a command racing that first read is refused rather than answered. Every
 * read of the layout is handed to `onLayout`, which is how the main process
 * learns the folders a page in this tab may not take it out of.
 */
export function createLocalFileGate({
  currentUrl,
  onLayout,
  readLayout,
}: {
  currentUrl: () => string | undefined;
  onLayout?: (layout: WorkspaceFsLayout) => Promise<void>;
  readLayout: (() => Promise<WorkspaceFsLayout>) | undefined;
}) {
  let layout: undefined | WorkspaceFsLayout;
  let loaded = false;

  const read = async () => {
    const next = await readLayout?.();
    if (next) {
      layout = next;
      await onLayout?.(next);
    }
    loaded = true;
  };

  return {
    /** Whether an address is a file on this computer the agent could not read. */
    hides(url: string | undefined) {
      return (
        url !== undefined &&
        isLocalAddress(url) &&
        (layout === undefined || agentPathOfFileUrl(layout, url) === null)
      );
    },
    isClosed() {
      if (!loaded) {
        return true;
      }
      const url = currentUrl();
      return (
        url !== undefined &&
        isLocalAddress(url) &&
        (layout === undefined || agentPathOfFileUrl(layout, url) === null)
      );
    },
    load: read,
    /** Rereads the layout, since a folder may have been attached since. */
    async mayOpen(url: string) {
      await read();
      return layout !== undefined && agentPathOfFileUrl(layout, url) !== null;
    },
    /**
     * Whether the agent's own tools could `op` every one of `paths`, files
     * named as this computer names them; rereads the layout as `mayOpen` does.
     */
    async mayUseFiles(paths: readonly string[], op: "read" | "write") {
      await read();
      const known = layout;
      return (
        known !== undefined &&
        paths.every(
          (each) =>
            unsandboxedOperandRefusal(known, shellPath(each), op) === undefined,
        )
      );
    },
  };
}

/** Whether an address is one of a browser extension's own pages, read as the browser reads it. */
export function isExtensionPage(url: string): boolean {
  try {
    return new URL(url).protocol === "chrome-extension:";
  } catch {
    return false;
  }
}

/** The refusal of a browser extension's own page, which only the person opens. */
export function notYourPage(url: string) {
  return {
    code: -32_000,
    message: `${url} is an extension's own page, which only the user opens. Use what the extension puts in a site's page instead.`,
  };
}

/** The refusal of a local file the agent's own tools could not read. */
export function notYourFile(url: string) {
  return {
    code: -32_000,
    message: `${url} is not a file you can open. Open a file by the path you reach it at (agent-browser open site/page.html).`,
  };
}

/**
 * The files a command has the browser read or write as the app, outside
 * every sandbox: the folder its downloads are saved in, the files an upload
 * picks. agent-browser's own command checks them against the chat's rules
 * before they get here, but a program the agent runs can reach this bridge
 * directly, so the bridge checks them again (`mayUseFiles`).
 */
export function filesOfCommand(
  method: string,
  params: unknown,
): undefined | { op: "read" | "write"; paths: string[] } {
  // Page's is the deprecated spelling of Browser's, which Chromium still
  // takes from a page's debugger.
  if (
    method === "Browser.setDownloadBehavior" ||
    method === "Page.setDownloadBehavior"
  ) {
    const folder = (params as undefined | { downloadPath?: unknown })
      ?.downloadPath;
    return {
      op: "write",
      // Chromium refuses a folder that is not a string, so only one is checked.
      paths: typeof folder === "string" ? [folder] : [],
    };
  }
  if (method === "DOM.setFileInputFiles") {
    const files = (params as undefined | { files?: unknown })?.files;
    return {
      op: "read",
      // Chromium refuses files that are not an array, so only those are checked.
      paths: Array.isArray(files) ? files.map(String) : [],
    };
  }
  return undefined;
}

/** Why a command naming files outside what the chat may reach is refused. */
export function notYourFiles(paths: readonly string[]) {
  return {
    code: -32_000,
    message: `${paths.join(", ")}: not a file or folder you can use here. Name one in the folders you can reach.`,
  };
}

/**
 * Wires one page to an agent's connection: its events go out tagged with
 * `sessionId`, its commands go to the page's debugger behind the local-file
 * gate, a navigation's answer waits for the main frame's load, and ending the
 * session undoes what the agent set up on the page. `send` writes a frame to
 * the connection; `onDetach` hears the page going away. `readLayout` reads
 * the folders of the agent's chat, which are the local files the gate lets
 * the page show. `refuseAnswer` turns a guest's answer into an error for the
 * agent, when the command is not to have it.
 */
export function openTargetSession({
  onDetach,
  readLayout,
  refuseAnswer,
  send,
  sessionId,
  targetId,
  workspaceConfig,
  workspaceRef,
}: {
  onDetach: () => void;
  readLayout: () => Promise<WorkspaceFsLayout>;
  refuseAnswer?: (
    method: string,
    result: unknown,
  ) => { code: number; message: string } | undefined;
  send: (payload: CdpEventFrame | CdpResponse) => void;
  sessionId: string;
  targetId: BrowserTargetId;
  workspaceConfig: WorkspaceConfig;
  workspaceRef: WorkspaceServerParentRef;
}): TargetSession {
  let unsubscribe: (() => void) | null = null;

  // Make the page known to the browser's lifetime as the agent connects.
  // Missing meta means the target was already destroyed; skip.
  const hasTarget = workspaceConfig.browser.getTargetMeta(targetId) !== null;
  if (hasTarget) {
    workspaceRef.send({
      type: "workspaceServer.updateCdpHeartbeat",
      value: { targetId },
    });
  }

  // Gates a held `Page.navigate` response on the main frame's load (see the
  // command handler).
  const loadGate = createMainFrameLoadGate();

  // Which local files this agent may look at: the ones its own tools reach.
  // Commands are handled in arrival order behind `queue`, and the first one
  // waits for the layout and the page's current address, so nothing is
  // answered against a page the bridge has not yet judged.
  // Set once the session has ended, after which a layout read still in
  // flight must not hand the main process folders nobody is connected for.
  let ended = false;
  // Set once the page has gone: its tab closed, or another window took it,
  // where nothing this connection set up comes along.
  let pageGone = false;
  const leftOnPage = emptyLeftOnPage();
  // The document of the page's main frame as main had it when it last told
  // the bridge: as the connection opens, with each event, and when it
  // refuses a command judged against another (`DocumentChangedError`).
  let documentUrl: string | undefined;
  const readDocument = async () => {
    documentUrl = await workspaceConfig.browser.getLoadedDocumentUrl(targetId);
  };
  const fileGate = createLocalFileGate({
    currentUrl: () => documentUrl,
    onLayout: async (layout) => {
      if (!ended) {
        await workspaceConfig.browser.setAgentFileRoots(
          targetId,
          hostRootsOf(layout),
        );
      }
    },
    readLayout: hasTarget ? readLayout : undefined,
  });
  let queue = Promise.all([readDocument(), fileGate.load()])
    .then(noop)
    .catch(workspaceConfig.captureException);

  connectionsByTarget.set(
    targetId,
    (connectionsByTarget.get(targetId) ?? 0) + 1,
  );

  /** Sends a command to the guest's debugger, as `toGuest` does one it does not answer itself. */
  const sendCommand = (
    method: string,
    params: unknown,
    frameSession: string | undefined,
    judged?: JudgedDocument,
  ) =>
    judged !== undefined
      ? workspaceConfig.browser.sendCommand(
          targetId,
          method,
          params,
          frameSession,
          judged,
        )
      : frameSession === undefined
        ? workspaceConfig.browser.sendCommand(targetId, method, params)
        : workspaceConfig.browser.sendCommand(
            targetId,
            method,
            params,
            frameSession,
          );

  /**
   * Sends a command to the page, or to one of its frames by its session;
   * with `judged`, only while the page's main frame has that document. A
   * capture or print of the page is answered here from what main gives
   * (`answerCapture`), where main gives it.
   */
  const toGuest = (
    method: string,
    params: unknown,
    frameSession: string | undefined,
    judged?: JudgedDocument,
  ) => {
    const { capture } = workspaceConfig.browser;
    return capture && isAnsweredCapture(method)
      ? answerCapture({
          capture,
          frameSession,
          judged,
          method,
          params,
          send: (sent, sentParams) =>
            sendCommand(sent, sentParams, undefined, judged),
          targetId,
        })
      : sendCommand(method, params, frameSession, judged);
  };

  /**
   * Lets go of a pause the agent set up before the page or frame got
   * somewhere it may not see, which would otherwise hold it for the person;
   * the bridge does it rather than the agent, who never hears of the pause.
   */
  const releaseWithheld = (
    method: string,
    params: unknown,
    frameSession: string | undefined,
  ) => {
    if (method === "Fetch.requestPaused") {
      const { requestId } = params as Protocol.Fetch.RequestPausedEvent;
      void toGuest("Fetch.continueRequest", { requestId }, frameSession).catch(
        noop,
      );
    }
    if (method === "Network.requestIntercepted") {
      const { interceptionId } =
        params as Protocol.Network.RequestInterceptedEvent;
      void toGuest(
        "Network.continueInterceptedRequest",
        { interceptionId },
        frameSession,
      ).catch(noop);
    }
    if (method === "Debugger.paused") {
      void toGuest("Debugger.resume", {}, frameSession).catch(noop);
    }
  };

  // The page's frames that run in processes of their own, by the session id
  // each is attached under. A frame is closed to the agent whenever its page
  // is, and whenever it shows a file the agent could not read itself.
  const frames = new Map<string, Frame>();
  const documentHandoff = createDocumentHandoff();
  const frameIsClosed = (frame: Frame) =>
    fileGate.isClosed() || fileGate.hides(frame.url);

  /** Forgets a frame and every frame inside it, telling the agent of each it knew. */
  const dropFrame = (frameSession: string) => {
    const frame = frames.get(frameSession);
    if (!frame) {
      return;
    }
    frames.delete(frameSession);
    documentHandoff.forget(frameSession);
    for (const [inner, { parent }] of frames) {
      if (parent === frameSession) {
        dropFrame(inner);
      }
    }
    if (frame.announced) {
      send({
        method: "Target.detachedFromTarget",
        params: { sessionId: frameSession, targetId: frame.frameId },
        sessionId: frame.parent ?? sessionId,
      });
    }
  };

  /**
   * A frame attached or detached, as the page (`parent` undefined) or a
   * frame inside it reports. Anything attached that is not a frame is let
   * go of at once; a frame is announced to the agent on the session it came
   * on unless it is closed to the agent as it attaches.
   */
  const onAttachment = (
    method: string,
    params: unknown,
    parent: string | undefined,
  ) => {
    if (method === "Target.detachedFromTarget") {
      const { sessionId: detached } =
        params as Protocol.Target.DetachedFromTargetEvent;
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- params is CDP's JSON, cast unchecked
      if (detached !== undefined) {
        dropFrame(detached);
      }
      return;
    }
    const { sessionId: attached, targetInfo } =
      params as Protocol.Target.AttachedToTargetEvent;
    if (targetInfo.type !== "iframe") {
      void toGuest(
        "Target.detachFromTarget",
        { sessionId: attached },
        parent,
      ).catch(noop);
      return;
    }
    const frame: Frame = {
      announced: false,
      frameId: targetInfo.targetId,
      left: emptyLeftOnPage(),
      parent,
      url: targetInfo.url,
    };
    frames.set(attached, frame);
    if (frameIsClosed(frame)) {
      return;
    }
    frame.announced = true;
    send({
      method: "Target.attachedToTarget",
      params: {
        ...(params as Protocol.Target.AttachedToTargetEvent),
        waitingForDebugger: false,
      },
      sessionId: parent ?? sessionId,
    });
  };

  /** An event from one of the page's frames, sent on under its own session. */
  const onFrameEvent = (
    method: string,
    params: unknown,
    frameSession: string,
  ) => {
    const frame = frames.get(frameSession);
    if (!frame) {
      return;
    }
    if (
      method === "Target.attachedToTarget" ||
      method === "Target.detachedFromTarget"
    ) {
      onAttachment(method, params, frameSession);
      return;
    }
    if (method === "Page.frameNavigated") {
      const navigated = (params as Protocol.Page.FrameNavigatedEvent).frame;
      if (navigated.id === frame.frameId) {
        frame.url = navigated.url;
      }
    }
    if (
      !frame.announced ||
      (WITHHELD_EVENTS.test(method) && frameIsClosed(frame)) ||
      (ADDRESSED_EVENTS.test(method) && fileGate.hides(addressOfEvent(params)))
    ) {
      releaseWithheld(method, params, frameSession);
      return;
    }
    send({
      method: method as CdpEventName,
      params: params as CdpEventParams<CdpEventName>,
      sessionId: frameSession,
    });
  };

  const onEvent = (method: string, params: unknown, frameSession?: string) => {
    const handedOff = documentHandoff.observe(
      method,
      params,
      frameSession,
      frameSession === undefined ? undefined : frames.get(frameSession)?.parent,
    );
    if (frameSession === undefined) {
      onPageEvent(method, params);
      return;
    }
    onFrameEvent(method, params, frameSession);
    if (handedOff) {
      if (handedOff.parent === undefined) {
        onPageEvent(method, params);
      } else {
        onFrameEvent(method, params, handedOff.parent);
      }
    }
  };

  const onPageEvent = (method: string, params: unknown) => {
    if (
      method === "Target.attachedToTarget" ||
      method === "Target.detachedFromTarget"
    ) {
      onAttachment(method, params, undefined);
      return;
    }
    // A request's events come before the document it loads, so one taking the
    // tab to a file the agent may not see is held back on its address alone.
    // Every event still counts toward a held navigation's load, whether or not
    // the agent hears it.
    loadGate.observe(method, params);
    if (
      (WITHHELD_EVENTS.test(method) && fileGate.isClosed()) ||
      (ADDRESSED_EVENTS.test(method) && fileGate.hides(addressOfEvent(params)))
    ) {
      releaseWithheld(method, params, undefined);
      return;
    }

    // Tag the event with the session the agent attached under, so it can
    // match events to the page they came from. Electron emits events without
    // a sessionId since the debugger is browser-level, but agent-browser
    // filters events by sessionId when waiting for Page.loadEventFired etc.
    send({
      method: method as CdpEventName,
      params: params as CdpEventParams<CdpEventName>,
      sessionId,
    });
    // Synthesize Page.loadEventFired from Page.frameStoppedLoading.
    // Electron's debugger does not emit Page.loadEventFired natively; agent-
    // browser's poll_network_idle uses it as the idle-timer trigger when the
    // Network pending set is already empty (e.g. cached page loads). Without
    // this, poll_network_idle falls back to a 600ms recv-timeout cycle before
    // setting idle_start, adding unnecessary latency after every navigation.
    if (method === "Page.frameStoppedLoading") {
      const { frameId } = params as Protocol.Page.FrameStoppedLoadingEvent;
      if (frameId) {
        send({
          method: "Page.loadEventFired",
          params: {
            timestamp: Date.now() / 1000,
          } satisfies Protocol.Page.LoadEventFiredEvent,
          sessionId,
        });
      }
    }
  };

  unsubscribe = watchBrowserEvents(workspaceConfig.browser, targetId, {
    onDetach: () => {
      pageGone = true;
      onDetach();
    },
    onDocument: (url) => {
      documentUrl = url;
    },
    onEvent,
  });

  /**
   * Why a command that does not pass a closed gate is refused, judged
   * against the document the bridge knows the page to have; undefined where
   * it is not.
   */
  const closedTo = (frame: Frame | undefined) => {
    if (fileGate.isClosed()) {
      return PAGE_SHOWS_FILE_OUTSIDE;
    }
    if (frame && frameIsClosed(frame)) {
      return FRAME_SHOWS_FILE_OUTSIDE;
    }
    return undefined;
  };

  /**
   * Sends the agent's command judged against the document the bridge knows
   * the page to have. Where main has another (`DocumentChangedError`), the
   * command is judged again against that one, and refused or sent once more.
   */
  const toGuestJudged = async (
    method: string,
    params: unknown,
    frame: Frame | undefined,
    frameSession: string | undefined,
  ) => {
    try {
      return await toGuest(method, params, frameSession, judgedNow());
    } catch (error) {
      if (!(error instanceof DocumentChangedError)) {
        throw error;
      }
      documentUrl = error.documentUrl;
      const refusal = closedTo(frame);
      if (refusal !== undefined) {
        throw new Error(refusal);
      }
      return await toGuest(method, params, frameSession, judgedNow());
    }
  };
  const judgedNow = (): JudgedDocument =>
    documentUrl === undefined ? {} : { url: documentUrl };

  const handleCommand = async (message: CdpRequest) => {
    const { id, method } = message;
    // A command on a frame's session goes to that frame, behind the same
    // gate as its page and its own address besides; one on the page's own
    // session id goes straight to the page's debugger without it.
    const frameSession =
      message.sessionId !== undefined && message.sessionId !== sessionId
        ? message.sessionId
        : undefined;
    const frame =
      frameSession === undefined ? undefined : frames.get(frameSession);
    if (frameSession !== undefined && !frame?.announced) {
      send({
        error: { code: -32_000, message: `No session ${frameSession}` },
        id,
      });
      return;
    }
    // Asked for the page's frames, the guest attaches only frames, never
    // paused (see frameAutoAttach).
    const params =
      method === "Target.setAutoAttach"
        ? frameAutoAttach(
            (message.params as undefined | { autoAttach?: unknown })
              ?.autoAttach === true,
          )
        : message.params;

    // A local file opens at its `file://` address for the agent exactly as it
    // does for the person, and only when the agent's own tools could read it:
    // that address space is the whole computer.
    const navigatedTo = navigationTargetOf(method, params);
    if (
      navigatedTo !== undefined &&
      isLocalAddress(navigatedTo) &&
      !(await fileGate.mayOpen(navigatedTo))
    ) {
      send({ error: notYourFile(navigatedTo), id });
      return;
    }

    const files = filesOfCommand(method, params);
    if (files && !(await fileGate.mayUseFiles(files.paths, files.op))) {
      send({ error: notYourFiles(files.paths), id });
      return;
    }

    // An extension's own pages (a password manager's vault, its settings)
    // are the person's, the way Chrome keeps them from its own agent
    // extension. What an extension draws inside a site's page (a fill menu
    // under a sign-in field) is part of that page and stays reachable.
    if (navigatedTo !== undefined && isExtensionPage(navigatedTo)) {
      send({ error: notYourPage(navigatedTo), id });
      return;
    }

    // A page can still take its tab to a file the agent could not have
    // opened (a link, a script setting `location`), and the person can open
    // one in a tab the agent drives. Until the tab leaves it, the agent may
    // navigate away and nothing else. A refusal is judged against main's
    // document read again, since the one the bridge last heard can be older,
    // and against that one where main could not answer (its link to this
    // process gone), so the agent hears the refusal rather than waiting.
    const judged = !PASSES_CLOSED_FILE_GATE.test(method);
    if (judged && closedTo(frame) !== undefined) {
      await readDocument().catch(workspaceConfig.captureException);
    }
    const gateRefusal = judged ? closedTo(frame) : undefined;
    if (gateRefusal !== undefined) {
      send({ error: { code: -32_000, message: gateRefusal }, id });
      return;
    }

    // A command still waiting its turn when the connection ended goes
    // nowhere: the teardown has already put the page back, and nothing would
    // put back what this one changed.
    if (ended) {
      return;
    }

    // agent-browser checks every tab it attached to this way as it connects,
    // to start in one whose page answers. A page asleep would, and asking it
    // would wake every sleeping page of the chat at once.
    if (
      frame === undefined &&
      isLivenessCheck(method, params) &&
      workspaceConfig.browser.isGuestAsleep(targetId)
    ) {
      send({ id, result: ALIVE });
      return;
    }

    // Real inbound command from agent-browser: count it as agent activity and
    // make the page known to the browser's lifetime. The agent is the only
    // writer on this page so this matches real agent command rate without
    // throttling.
    if (workspaceConfig.browser.getTargetMeta(targetId)) {
      workspaceRef.send({
        type: "workspaceServer.updateCdpHeartbeat",
        value: { targetId },
      });
      if (!SILENT_COMMANDS.has(method)) {
        noteBrowserAgentActivity(targetId);
      }
    }

    // Arm the main-frame-load wait before forwarding the navigate, so a load
    // that lands between the command resolving and the await cannot be missed.
    // A frame's own navigate is answered as the guest answers it.
    const heldNavigate =
      method === "Page.navigate" && !frame
        ? loadGate.nextMainFrameLoad(NAVIGATE_HOLD_CAP_MS)
        : undefined;

    noteSetting(frame?.left ?? leftOnPage, method);
    if (method === "Target.setAutoAttach") {
      watchedForFrames.add(targetId);
    }
    (judged
      ? toGuestJudged(method, params ?? {}, frame, frameSession)
      : toGuest(method, params ?? {}, frameSession)
    )
      .then(async (result) => {
        if (ended) {
          // The teardown put back only what had been answered by then, so
          // what this answer would have left on the page is taken back here.
          const late = emptyLeftOnPage();
          noteLeftOnPage(late, method, params, result);
          if (
            !pageGone &&
            workspaceConfig.browser.getTargetMeta(targetId) !== null
          ) {
            for (const [undo, undoParams] of undoLeftOnPage(late)) {
              void toGuest(undo, undoParams, frameSession).catch(noop);
            }
          }
        } else {
          noteLeftOnPage(frame?.left ?? leftOnPage, method, params, result);
        }
        // Electron answers `Page.navigate` as soon as the load is committed,
        // and agent-browser's `open` returns on that answer rather than
        // blocking for the load event -- so a read one step later saw an empty
        // page. Hold the answer until the main frame's load (`heldNavigate`),
        // capped so a page that never fires it still returns well inside
        // agent-browser's own 30s command timeout. A same-document navigation
        // carries no `loaderId` and fires no load, so it is not held.
        if (heldNavigate) {
          if (hasLoaderId(result)) {
            await heldNavigate.promise;
          } else {
            heldNavigate.cancel();
          }
        }
        const refusal = refuseAnswer?.(method, result);
        send(refusal === undefined ? { id, result } : { error: refusal, id });
      })
      .catch((error: unknown) => {
        heldNavigate?.cancel();
        send({
          error: {
            code: -32_000,
            message: error instanceof Error ? error.message : "Command failed",
          },
          id,
        });
      });
  };

  const end = () => {
    unsubscribe?.();
    unsubscribe = null;
    // Stop any in-progress screencast so the capturePage interval doesn't
    // keep firing into the void (or bleed into the next connection for the
    // same target before it sends its own Page.startScreencast).
    workspaceConfig.browser.stopScreencast(targetId);
    if (ended) {
      return;
    }
    ended = true;
    // What this connection set up must not outlive it on the page or on any
    // frame it drove: an interception or a debugger holding them, blocked
    // addresses, disabled scripts, a throttled CPU or network, anything it
    // left to run on every later load, or a check it switched off. A page
    // that has gone, or is going, keeps none of it, and a command sent to it
    // would only wake a guest on its way out. Nothing is sent for what the
    // agent never changed, since that would wake a page asleep for nothing.
    const isGone =
      pageGone || workspaceConfig.browser.getTargetMeta(targetId) === null;
    if (!isGone) {
      for (const [method, params] of undoLeftOnPage(leftOnPage)) {
        void workspaceConfig.browser
          .sendCommand(targetId, method, params)
          .catch(noop);
      }
      for (const [frameSession, frame] of frames) {
        for (const [method, params] of undoLeftOnPage(frame.left)) {
          void toGuest(method, params, frameSession).catch(noop);
        }
      }
    }
    for (const frameSession of frames.keys()) {
      if (frames.get(frameSession)?.parent === undefined) {
        dropFrame(frameSession);
      }
    }
    const remaining = (connectionsByTarget.get(targetId) ?? 1) - 1;
    if (remaining > 0) {
      connectionsByTarget.set(targetId, remaining);
    } else {
      connectionsByTarget.delete(targetId);
      void workspaceConfig.browser
        .setAgentFileRoots(targetId, null)
        .catch(workspaceConfig.captureException);
      // With no agent left, nothing is watching the page's frames.
      if (watchedForFrames.delete(targetId) && !isGone) {
        void workspaceConfig.browser
          .sendCommand(targetId, "Target.setAutoAttach", frameAutoAttach(false))
          .catch(noop);
      }
    }
  };

  return {
    end,
    owns: (id) => id === sessionId || frames.get(id)?.announced === true,
    run: (message) => {
      queue = queue
        .then(() => handleCommand(message))
        .catch(workspaceConfig.captureException);
    },
    sessionId,
    targetId,
  };
}

/** What a page answers the `1` of a liveness check with. */
const ALIVE = {
  result: { description: "1", type: "number", value: 1 },
} satisfies Protocol.Runtime.EvaluateResponse;

/** The `1` agent-browser evaluates in a tab to see whether its page answers. */
export function isLivenessCheck(method: string, params: unknown): boolean {
  if (method !== "Runtime.evaluate") {
    return false;
  }
  const expression = (params as undefined | { expression?: unknown })
    ?.expression;
  return typeof expression === "string" && expression.trim() === "1";
}

/** A command from the agent, or undefined for a frame that is not one: not JSON, or with no id or method. */
export function parseCdpMessage(
  data: ArrayBuffer | Buffer | Buffer[],
): CdpRequest | undefined {
  const raw = Buffer.isBuffer(data)
    ? data.toString("utf8")
    : Array.isArray(data)
      ? Buffer.concat(data).toString("utf8")
      : Buffer.from(data).toString("utf8");
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return undefined;
  }
  const request = CdpRequestSchema.safeParse(parsed);
  return request.success ? request.data : undefined;
}

/** The address an event is about, when it names one. */
function addressOfEvent(params: unknown) {
  const event = params as
    | undefined
    | {
        documentURL?: unknown;
        frame?: { url?: unknown };
        request?: { url?: unknown };
        response?: { url?: unknown };
        url?: unknown;
      };
  const url =
    event?.request?.url ??
    event?.response?.url ??
    event?.documentURL ??
    event?.frame?.url ??
    event?.url;
  return typeof url === "string" ? url : undefined;
}

/** The host path of every folder in a layout. */
function hostRootsOf(layout: WorkspaceFsLayout) {
  return [layout.chat, ...otherFolders(layout)].map(
    (folder) => folder.hostRoot,
  );
}

/** The address a command asks the guest to load, for the commands that carry one. */
function navigationTargetOf(method: string, params: unknown) {
  if (method !== "Page.navigate" && method !== "Target.createTarget") {
    return;
  }
  const url = (params as undefined | { url?: unknown })?.url;
  return typeof url === "string" ? url : undefined;
}

function noop() {
  // A best-effort command on a guest that may already be gone.
}
