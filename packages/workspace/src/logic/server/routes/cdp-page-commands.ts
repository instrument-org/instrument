import type { Protocol } from "devtools-protocol";

import { isEqual } from "radashi";

/**
 * What an agent's DevTools commands do to a page: which of them are the
 * agent's work in it, read by the bridges that carry them and by the browser
 * that has the page, and what they leave on it, noted by that browser alone
 * and put back as the agent that left it leaves the page.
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
 * What an agent's commands left on a page, or on one of its frames, that
 * would go on acting there for the person: a script run in every new document
 * (one that reads a password field as it is typed, say), a binding the page
 * can call, a setting in `UNDONE_ON_LEAVING`.
 */
interface LeftOnPage {
  bindings: Set<string>;
  changed: Set<string>;
  scripts: Set<string>;
}

/** What one agent left on the page, under `undefined`, and on each of its frames, under the frame's session. */
type LeftByAgent = Map<string | undefined, LeftOnPage>;

/** The agents at a page, each by its attachment (`BrowserConfig.attach`), and what each one's commands left on it. */
export interface AgentsAtPage {
  attached: Set<string>;
  /** By attachment, one that has ended included until what it left is taken; `undefined` for commands that name none. */
  left: Map<string | undefined, LeftByAgent>;
}

export function noAgentsAtPage(): AgentsAtPage {
  return { attached: new Set(), left: new Map() };
}

function leftOn(
  { left }: AgentsAtPage,
  attachment: string | undefined,
  frameSession: string | undefined,
): LeftOnPage {
  const byAgent: LeftByAgent = left.get(attachment) ?? new Map();
  left.set(attachment, byAgent);
  const found = byAgent.get(frameSession) ?? {
    bindings: new Set(),
    changed: new Set(),
    scripts: new Set(),
  };
  byAgent.set(frameSession, found);
  return found;
}

/** What the agents attached besides `attachment` have left on the page, or on the frame of it `frameSession` names. */
function leftByOthers(
  { attached, left }: AgentsAtPage,
  attachment: string | undefined,
  frameSession: string | undefined,
): LeftOnPage[] {
  return [...attached].flatMap((other) => {
    const found =
      other === attachment ? undefined : left.get(other)?.get(frameSession);
    return found ? [found] : [];
  });
}

/** The setting a command puts back as it was, sent by an agent itself (`Fetch.disable`, a network no longer offline). */
function settingPutBackBy(method: string, params: unknown): string | undefined {
  return Object.entries(UNDONE_ON_LEAVING).find(
    ([setting, [undo, undoParams]]) =>
      undo === method && (undo !== setting || isEqual(params, undoParams)),
  )?.[0];
}

/**
 * Notes a script an answered command added, or what it took away, whichever
 * agent had left that: the page has one of each script, binding and setting.
 */
function noteAnswer(
  agents: AgentsAtPage,
  attachment: string | undefined,
  { frameSession, method, params }: SentCommand,
  result: unknown,
): void {
  const everyones = [...agents.left.values()].flatMap(
    (byAgent) => byAgent.get(frameSession) ?? [],
  );
  if (method === "Page.addScriptToEvaluateOnNewDocument") {
    // The debugger's answer, typed by the protocol rather than checked.
    const { identifier } = (result ??
      {}) as Partial<Protocol.Page.AddScriptToEvaluateOnNewDocumentResponse>;
    if (identifier) {
      leftOn(agents, attachment, frameSession).scripts.add(identifier);
    }
  } else if (method === "Page.removeScriptToEvaluateOnNewDocument") {
    const { identifier } =
      params as Protocol.Page.RemoveScriptToEvaluateOnNewDocumentRequest;
    for (const { scripts } of everyones) {
      scripts.delete(identifier);
    }
  } else if (method === "Runtime.removeBinding") {
    const { name } = params as Protocol.Runtime.RemoveBindingRequest;
    for (const { bindings } of everyones) {
      bindings.delete(name);
    }
  } else {
    const setting = settingPutBackBy(method, params);
    if (setting !== undefined) {
      for (const { changed } of everyones) {
        changed.delete(setting);
      }
    }
  }
}

/** Notes the binding or setting a command leaves, which its method and arguments say. */
function noteSent(
  agents: AgentsAtPage,
  attachment: string | undefined,
  { frameSession, method, params }: SentCommand,
): void {
  if (method === "Runtime.addBinding") {
    leftOn(agents, attachment, frameSession).bindings.add(
      (params as Protocol.Runtime.AddBindingRequest).name,
    );
    return;
  }
  if (
    !(method in UNDONE_ON_LEAVING) ||
    settingPutBackBy(method, params) === method ||
    // A page has one trace, which stays with the agent that started it: the
    // browser refuses another's.
    (method === "Tracing.start" &&
      leftByOthers(agents, attachment, frameSession).some(({ changed }) =>
        changed.has(method),
      ))
  ) {
    return;
  }
  leftOn(agents, attachment, frameSession).changed.add(method);
}

/** A command for a page, or for the frame of it `frameSession` names. */
interface SentCommand {
  frameSession: string | undefined;
  method: string;
  params: unknown;
}

/**
 * Sends a command of the agent attached as `attachment` through `send`,
 * noting what it leaves on the page, and calls `settled` once it is answered
 * or fails, when what one left after its agent went has to be put back. A
 * binding or setting is noted as its command goes out, since one the page
 * never answers may have taken effect, and again as it settles, since it may
 * have done so after what undid it.
 */
export async function sendNoting<T>(
  agents: AgentsAtPage,
  attachment: string | undefined,
  command: SentCommand,
  { send, settled }: { send: () => Promise<T>; settled: () => void },
): Promise<T> {
  noteSent(agents, attachment, command);
  try {
    const result = await send();
    noteAnswer(agents, attachment, command, result);
    return result;
  } finally {
    noteSent(agents, attachment, command);
    settled();
  }
}

/**
 * The commands that put back what the agent attached as `attachment` left on
 * a page, which is forgotten as they are taken; none while it is still
 * attached. A binding or setting another agent still attached has left too
 * stays, and is put back as that one leaves. A frame's come before those of
 * what it is inside, whose end to the frames' sessions would leave its own
 * with nowhere to go.
 */
export function takeWhatIsLeft(
  agents: AgentsAtPage,
  attachment: string | undefined,
): SentCommand[] {
  if (attachment !== undefined && agents.attached.has(attachment)) {
    return [];
  }
  const all = [...(agents.left.get(attachment) ?? [])].toReversed();
  agents.left.delete(attachment);
  return all.flatMap(([frameSession, { bindings, changed, scripts }]) => {
    const others = leftByOthers(agents, attachment, frameSession);
    return [
      ...[...scripts].map((identifier) => ({
        frameSession,
        method: "Page.removeScriptToEvaluateOnNewDocument",
        params: { identifier },
      })),
      ...[...bindings]
        .filter((name) => !others.some((other) => other.bindings.has(name)))
        .map((name) => ({
          frameSession,
          method: "Runtime.removeBinding",
          params: { name },
        })),
      ...[...changed]
        .filter((method) => !others.some((other) => other.changed.has(method)))
        .flatMap((method) => {
          const undo = UNDONE_ON_LEAVING[method];
          return undo
            ? [{ frameSession, method: undo[0], params: undo[1] }]
            : [];
        }),
    ];
  });
}
