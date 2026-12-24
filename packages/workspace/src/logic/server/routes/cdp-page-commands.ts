import type { Protocol } from "devtools-protocol";

/**
 * What an agent's DevTools commands do to a page, read by the bridges that
 * carry them and by the main process that hosts the page: which commands are
 * the agent's work in it, and what a connection leaves on it that has to be
 * taken back when the agent goes.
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
 * every change to the page and outlives its navigations.
 */
const UNDONE_ON_LEAVING: Record<string, [string, Record<string, unknown>]> = {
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
