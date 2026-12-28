import type { Protocol } from "devtools-protocol";

/**
 * What an agent's DevTools commands do to a page: which of them are the
 * agent's work in it, read by the bridges that carry them and by the browser
 * that has the page, and what they leave on it, noted by that browser alone
 * and put back as the last agent leaves the page.
 */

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

/** The `1` agent-browser evaluates in a tab to see whether its page answers. */
export function isLivenessCheck(method: string, params: unknown): boolean {
  if (method !== "Runtime.evaluate") {
    return false;
  }
  const expression = (params as undefined | { expression?: unknown })
    ?.expression;
  return typeof expression === "string" && expression.trim() === "1";
}

/** Domains whose every command acts on or reads the page, their switches aside. */
const PAGE_DOMAINS = ["Accessibility.", "DOM.", "DOMSnapshot.", "Input."];

/** Page and Runtime commands that act on or read the page. */
const PAGE_COMMANDS = new Set([
  "Page.captureScreenshot",
  "Page.navigate",
  "Page.navigateToHistoryEntry",
  "Page.printToPDF",
  "Page.reload",
  "Runtime.callFunctionOn",
  "Runtime.evaluate",
]);

/**
 * Whether a command is a session's work in a page (a navigation, input, a
 * script, a snapshot or a read), which another session's next result names,
 * rather than agent-browser's bookkeeping: switching domains on or off,
 * attaching, and the `1` it evaluates to see whether a page answers.
 */
export function isPageWork(method: string, params: unknown): boolean {
  if (method.endsWith(".enable") || method.endsWith(".disable")) {
    return false;
  }
  if (method === "Runtime.evaluate") {
    return !isLivenessCheck(method, params);
  }
  return (
    PAGE_COMMANDS.has(method) ||
    PAGE_DOMAINS.some((domain) => method.startsWith(domain))
  );
}

/**
 * Settings an agent can change on its page that would go on acting for the
 * person after it leaves, each with the command that puts it back: an
 * interception or a debugger that would hold the page with nobody left to
 * release it, blocked addresses, a slowed network or CPU, scripts or a check
 * switched off, an emulated place, time, language or browser, a trace left
 * running, the accessibility tree a snapshot has the page keep, which slows
 * every change to the page and outlives its navigations, the sessions the
 * page's frames are attached under.
 */
const UNDONE_ON_LEAVING: Record<string, [string, object]> = {
  "Accessibility.enable": ["Accessibility.disable", {}],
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
  "Target.setAutoAttach": ["Target.setAutoAttach", frameAutoAttach(false)],
  "Tracing.start": ["Tracing.end", {}],
};

/**
 * What agents' commands left on a page, or on one of its frames, that would
 * go on acting there for the person: a script run in every new document (one
 * that reads a password field as it is typed, say), a binding the page can
 * call, a setting in `UNDONE_ON_LEAVING`.
 */
interface LeftOnPage {
  bindings: Set<string>;
  changed: Set<string>;
  scripts: Set<string>;
}

/** The agents at a page, and what their commands left on it. */
export interface AgentsAtPage {
  /** How many are attached (`BrowserConfig.attach`). */
  attached: number;
  /** What is left on the page, under `undefined`, and on each of its frames, under the frame's session. */
  left: Map<string | undefined, LeftOnPage>;
}

export function noAgentsAtPage(): AgentsAtPage {
  return { attached: 0, left: new Map() };
}

function leftOn(
  { left }: AgentsAtPage,
  frameSession: string | undefined,
): LeftOnPage {
  const found = left.get(frameSession) ?? {
    bindings: new Set(),
    changed: new Set(),
    scripts: new Set(),
  };
  left.set(frameSession, found);
  return found;
}

/** Notes what an answered command left that only its answer or arguments name, or took away again. */
function noteAnswer(
  agents: AgentsAtPage,
  { frameSession, method, params }: SentCommand,
  result: unknown,
): void {
  switch (method) {
    case "Page.addScriptToEvaluateOnNewDocument": {
      // The debugger's answer, typed by the protocol rather than checked.
      const { identifier } = (result ??
        {}) as Partial<Protocol.Page.AddScriptToEvaluateOnNewDocumentResponse>;
      if (identifier) {
        leftOn(agents, frameSession).scripts.add(identifier);
      }
      return;
    }
    case "Page.removeScriptToEvaluateOnNewDocument": {
      const { identifier } =
        params as Protocol.Page.RemoveScriptToEvaluateOnNewDocumentRequest;
      leftOn(agents, frameSession).scripts.delete(identifier);
      return;
    }
    case "Runtime.addBinding": {
      leftOn(agents, frameSession).bindings.add(
        (params as Protocol.Runtime.AddBindingRequest).name,
      );
      return;
    }
    case "Runtime.removeBinding": {
      leftOn(agents, frameSession).bindings.delete(
        (params as Protocol.Runtime.RemoveBindingRequest).name,
      );
      return;
    }
    case "Tracing.end": {
      leftOn(agents, frameSession).changed.delete("Tracing.start");
      return;
    }
    default: {
      return;
    }
  }
}

/** A command for a page, or for the frame of it `frameSession` names. */
interface SentCommand {
  frameSession: string | undefined;
  method: string;
  params: unknown;
}

/**
 * Sends an agent's command through `send`, noting what it leaves on the
 * page, and calls `settled` once it is answered or fails, when what one left
 * after its agent went has to be put back. A setting is noted as its command
 * goes out, since one the page never answers may have taken effect, and again
 * as it settles, since it may have done so after what undid it.
 */
export async function sendNoting<T>(
  agents: AgentsAtPage,
  command: SentCommand,
  { send, settled }: { send: () => Promise<T>; settled: () => void },
): Promise<T> {
  const { frameSession, method } = command;
  const noteSetting = () => {
    if (method in UNDONE_ON_LEAVING) {
      leftOn(agents, frameSession).changed.add(method);
    }
  };
  noteSetting();
  try {
    const result = await send();
    noteAnswer(agents, command, result);
    return result;
  } finally {
    noteSetting();
    settled();
  }
}

/**
 * The commands that put back everything left on a page, which is forgotten
 * as they are taken; none while an agent is still there. A frame's come
 * before those of what it is inside, whose end to the frames' sessions would
 * leave its own with nowhere to go.
 */
export function takeWhatIsLeft(agents: AgentsAtPage): SentCommand[] {
  if (agents.attached > 0) {
    return [];
  }
  const all = [...agents.left].toReversed();
  agents.left.clear();
  return all.flatMap(([frameSession, { bindings, changed, scripts }]) => [
    ...[...scripts].map((identifier) => ({
      frameSession,
      method: "Page.removeScriptToEvaluateOnNewDocument",
      params: { identifier },
    })),
    ...[...bindings].map((name) => ({
      frameSession,
      method: "Runtime.removeBinding",
      params: { name },
    })),
    ...[...changed].flatMap((method) => {
      const undo = UNDONE_ON_LEAVING[method];
      return undo ? [{ frameSession, method: undo[0], params: undo[1] }] : [];
    }),
  ]);
}
