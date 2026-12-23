import path from "node:path";
import { eventsOf, judgingBy } from "../../../test/helpers/browser-events";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  CDP_METHODS,
  cdpHandlingOf,
  isKnownCdpMethod,
} from "../../../lib/cdp-methods";
import { getWorkspaceConfig } from "../../../lib/workspace-config";
import { workspaceLayout } from "../../../lib/workspace-layout";
import { buildWorkspaceFsLayout } from "../../../lib/workspace-fs-layout";
import { ChatDirSchema, WorkDirSchema } from "../../../schemas/paths";
import { ChatIdSchema } from "../../../schemas/chat-id";
import { DocumentChangedError } from "../../../lib/document-changed-error";
import { type Bitmap, decodePng } from "../../../lib/pictures/png";
import {
  BrowserTargetIdSchema,
  type JudgedDocument,
  type WorkspaceConfig,
} from "../../../types";
import { type WorkspaceServerParentRef } from "../types";
import {
  createLocalFileGate,
  createMainFrameLoadGate,
  openTargetSession,
  parseCdpMessage,
} from "./cdp-bridge";

/** The chat's work folder, spelled as an absolute path is on this platform. */
const TASK = path.resolve("/Users/me/Tasks/t1");

/** A file's address as the guest shows it: `file:///C:/...` on Windows. */
const fileUrl = (hostPath: string) => pathToFileURL(hostPath).href;

/** The folders of the chat whose agent drives the page. */
const chatLayout = () =>
  Promise.resolve(
    buildWorkspaceFsLayout({ chatHostRoot: WorkDirSchema.parse(TASK) }),
  );

/** Drain pending microtasks. */
async function flush(): Promise<void> {
  for (let i = 0; i < 8; i++) {
    await Promise.resolve();
  }
}

function frameNavigated(id: string, parentId?: string) {
  return {
    frame: {
      domainAndRegistry: "",
      id,
      loaderId: "loader",
      mimeType: "text/html",
      ...(parentId === undefined ? {} : { parentId }),
      secureContext: "Secure",
      securityOrigin: "https://example.com",
      url: "https://example.com/",
    },
    type: "Navigation",
  };
}

/** Attach a resolution flag to a held navigate. */
function track(p: Promise<void>): () => boolean {
  let done = false;
  void p.then(() => {
    done = true;
  });
  return () => done;
}

describe("parseCdpMessage", () => {
  it("takes a command with an id and a method, with or without a session", () => {
    expect(
      parseCdpMessage(
        Buffer.from(JSON.stringify({ id: 1, method: "Page.enable" })),
      ),
    ).toEqual({ id: 1, method: "Page.enable" });
  });

  it.each([
    ["not JSON", "{"],
    ["no id", JSON.stringify({ method: "Page.enable" })],
    ["no method", JSON.stringify({ id: 1 })],
    ["a method that is not a string", JSON.stringify({ id: 1, method: 7 })],
  ])("drops a frame with %s", (_label, frame) => {
    expect(parseCdpMessage(Buffer.from(frame))).toBeUndefined();
  });
});

describe("createMainFrameLoadGate", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("resolves when the main frame stops loading", async () => {
    const gate = createMainFrameLoadGate();
    gate.observe("Page.frameNavigated", frameNavigated("main"));
    const done = track(gate.nextMainFrameLoad(20_000).promise);
    await flush();
    expect(done()).toBe(false);

    gate.observe("Page.frameStoppedLoading", { frameId: "main" });
    await flush();
    expect(done()).toBe(true);
  });

  it("ignores an iframe stopping, including one still finishing the prior page", async () => {
    const gate = createMainFrameLoadGate();
    gate.observe("Page.frameNavigated", frameNavigated("main"));
    gate.observe("Page.frameNavigated", frameNavigated("ad", "main"));
    const done = track(gate.nextMainFrameLoad(20_000).promise);

    gate.observe("Page.frameStoppedLoading", { frameId: "ad" });
    await flush();
    expect(done()).toBe(false);

    gate.observe("Page.frameStoppedLoading", { frameId: "main" });
    await flush();
    expect(done()).toBe(true);
  });

  it("releases at the cap when the main frame never stops", async () => {
    vi.useFakeTimers();
    const gate = createMainFrameLoadGate();
    gate.observe("Page.frameNavigated", frameNavigated("main"));
    const done = track(gate.nextMainFrameLoad(20_000).promise);

    await vi.advanceTimersByTimeAsync(19_999);
    expect(done()).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(done()).toBe(true);
  });

  it("cancel releases at once and clears the cap timer", async () => {
    vi.useFakeTimers();
    const gate = createMainFrameLoadGate();
    gate.observe("Page.frameNavigated", frameNavigated("main"));
    const held = gate.nextMainFrameLoad(20_000);
    const done = track(held.promise);

    held.cancel();
    await flush();
    expect(done()).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("waits for the main frame's load after a fresh navigation resets it", async () => {
    const gate = createMainFrameLoadGate();
    gate.observe("Page.frameNavigated", frameNavigated("main"));
    const first = track(gate.nextMainFrameLoad(20_000).promise);
    gate.observe("Page.frameStoppedLoading", { frameId: "main" });
    await flush();
    expect(first()).toBe(true);

    const second = track(gate.nextMainFrameLoad(20_000).promise);
    await flush();
    expect(second()).toBe(false);
    gate.observe("Page.frameStoppedLoading", { frameId: "main" });
    await flush();
    expect(second()).toBe(true);
  });
});

describe("createLocalFileGate", () => {
  // The chat's record folder, in the workspace, which the rules keep hidden.
  const record = path.join(
    workspaceLayout(getWorkspaceConfig().rootDir).chatsDir,
    "t1",
  );
  const layout = buildWorkspaceFsLayout({
    chatHostRoot: WorkDirSchema.parse(TASK),
    recordHostRoot: ChatDirSchema.parse(record),
  });
  const own = fileUrl(path.join(TASK, "work", "page.html"));
  const outside = fileUrl(path.resolve("/Users/me/Desktop/private.html"));

  function gateAt(url: string | undefined, readLayout = true) {
    const at = { url };
    const onLayout = vi.fn();
    const gate = createLocalFileGate({
      currentUrl: () => at.url,
      onLayout,
      readLayout: readLayout ? () => Promise.resolve(layout) : undefined,
    });
    return { at, gate, onLayout };
  }

  it("is closed until the first read of the layout", async () => {
    const { gate } = gateAt("https://example.com/");
    expect(gate.isClosed()).toBe(true);
    await gate.load();
    expect(gate.isClosed()).toBe(false);
  });

  it.each([
    { expected: false, url: "https://example.com/" },
    { expected: false, url: own },
    { expected: true, url: outside },
    {
      expected: true,
      url: fileUrl(
        path.join(path.dirname(path.dirname(record)), "workspace.json"),
      ),
    },
  ])("judges a tab at $url closed: $expected", async ({ expected, url }) => {
    const { gate } = gateAt(url);
    await gate.load();
    expect(gate.isClosed()).toBe(expected);
  });

  it("follows the guest's address, not an event it may never hear", async () => {
    const { at, gate } = gateAt(own);
    await gate.load();
    expect(gate.isClosed()).toBe(false);
    at.url = outside;
    expect(gate.isClosed()).toBe(true);
  });

  it("lets the agent open its own files and nothing else", async () => {
    const { gate } = gateAt(undefined);
    await gate.load();
    expect(await gate.mayOpen(own)).toBe(true);
    expect(await gate.mayOpen(outside)).toBe(false);
  });

  it("hands every read of the layout to the main process", async () => {
    const { gate, onLayout } = gateAt(undefined);
    await gate.load();
    await gate.mayOpen(own);
    expect(onLayout).toHaveBeenCalledTimes(2);
  });

  it("refuses every file to a tab no task owns", async () => {
    const { gate } = gateAt(own, false);
    await gate.load();
    expect(gate.isClosed()).toBe(true);
    expect(await gate.mayOpen(own)).toBe(false);
  });
});

describe("openTargetSession on a local page", () => {
  const own = fileUrl(path.join(TASK, "output", "confine.html"));
  const secret = fileUrl(path.resolve("/Users/me/other/secret.txt"));
  const targetId = BrowserTargetIdSchema.parse(
    "tab_00000000018888888888888888",
  );

  function connect(target = targetId, { withCapture = false } = {}) {
    const guest = {
      isAsleep: false,
      isGone: false,
      // Main's answer to the page's document fails, as it does once the
      // link to main has closed.
      readFails: false,
      url: own as string | undefined,
    };
    const sent: unknown[] = [];
    let scripts = 0;
    const events: {
      detach?: () => void;
      emit?: (method: string, params: unknown, frameSession?: string) => void;
    } = {};
    const sendCommand = vi.fn(
      (
        _target: unknown,
        method: string,
        params: unknown,
        _frameSession?: string,
      ): Promise<unknown> => {
        const expression = (params as { expression?: string }).expression ?? "";
        const assigned = /location\.href\s*=\s*'([^']+)'/.exec(expression);
        if (method === "Runtime.evaluate" && assigned) {
          // The worst case: a page navigation the main process let through.
          guest.url = assigned[1];
        }
        if (method === "Page.navigate") {
          guest.url = (params as { url: string }).url;
        }
        if (method === "Page.addScriptToEvaluateOnNewDocument") {
          return Promise.resolve({ identifier: `script-${String(++scripts)}` });
        }
        return Promise.resolve({ result: { value: "page text" } });
      },
    );
    const setAgentFileRoots = vi.fn(() => Promise.resolve());
    // Main's frame of the viewport, judged as `sendCommand` judges.
    const viewportFrame = vi.fn(
      (_target: unknown, judged?: JudgedDocument): Promise<Bitmap> =>
        judged && judged.url !== guest.url
          ? Promise.reject(new DocumentChangedError(guest.url))
          : Promise.resolve({
              data: new Uint8Array([0, 0, 255, 255]),
              height: 1,
              width: 1,
            }),
    );
    // Main's pixels of a screencast frame, judged as `sendCommand` judges.
    const screencastFrame = vi.fn(
      (
        _target: unknown,
        _rect: unknown,
        judged?: JudgedDocument,
      ): Promise<Bitmap> =>
        judged && judged.url !== guest.url
          ? Promise.reject(new DocumentChangedError(guest.url))
          : Promise.resolve({
              data: new Uint8Array([0, 255, 0, 255]),
              height: 1,
              width: 1,
            }),
    );
    const config = {
      browser: {
        ...(withCapture && {
          capture: {
            frame: viewportFrame,
            hold: () => Promise.resolve({ pageZoom: 1 }),
            printToPDF: () => Promise.resolve(new Uint8Array()),
            release: vi.fn(),
            screencastFrame,
          },
        }),
        getTargetMeta: () =>
          guest.isGone
            ? null
            : {
                id: ChatIdSchema.parse("t1"),
                partitionDir: "/tmp/profile",
                sessionId: "ses_00000000018888888888888888",
              },
        getTargetAddress: () => guest.url,
        getLoadedDocumentUrl: () =>
          guest.readFails
            ? Promise.reject(new Error("The link to main closed"))
            : Promise.resolve(guest.url),
        isGuestAsleep: () => guest.isAsleep,
        listTargets: () => Promise.resolve([]),
        sendCommand: judgingBy(() => guest.url, sendCommand),
        setAgentFileRoots,
        stopScreencast: vi.fn(),
        events: eventsOf(
          (_target, onDetach, onEvent) => {
            events.detach = onDetach;
            events.emit = onEvent;
            return vi.fn();
          },
          () => guest.url,
        ),
      },
      captureException: vi.fn(),
    } as unknown as WorkspaceConfig;
    const session = openTargetSession({
      onDetach: vi.fn(),
      readLayout: chatLayout,
      send: (frame) => sent.push(frame),
      sessionId: `session-${target}`,
      targetId: target,
      workspaceConfig: config,
      workspaceRef: { send: vi.fn() } as unknown as WorkspaceServerParentRef,
    });
    let nextId = 0;
    const command = async (
      method: string,
      params: unknown = {},
      sessionId?: string,
    ) => {
      const id = ++nextId;
      session.run({ id, method, params, ...(sessionId ? { sessionId } : {}) });
      for (let i = 0; i < 20; i++) {
        await flush();
      }
      return sent.find((frame) => (frame as { id?: number }).id === id) as {
        error?: { message: string };
        result?: unknown;
      };
    };
    return {
      close: session.end,
      command,
      detach: async () => {
        events.detach?.();
        await flush();
      },
      emit: async (m: string, p: unknown, frameSession?: string) => {
        events.emit?.(m, p, frameSession);
        await flush();
      },
      guest,
      owns: session.owns,
      screencastFrame,
      sendCommand,
      sent,
      setAgentFileRoots,
      viewportFrame,
    };
  }

  // The task endpoint answers the Target domain before a session sees it.
  it.each(
    Object.keys(CDP_METHODS)
      .filter(isKnownCdpMethod)
      .filter((method) => !method.startsWith("Target.")),
  )("handles %s as the table of CDP methods says", async (method) => {
    const { close, command, sendCommand } = connect(targetId, {
      withCapture: true,
    });
    const reply = await command(method);
    close();
    const forwarded = sendCommand.mock.calls.some(
      ([, sent]) => sent === method,
    );
    const handling = cdpHandlingOf(method, "session");
    expect({ error: reply.error !== undefined, forwarded }).toEqual({
      error: handling === "refuse",
      forwarded: handling === "passthrough" || handling === "wrapped",
    });
  });

  it("tells the main process which folders the agent can read", async () => {
    const { command, setAgentFileRoots } = connect();
    await command("Page.enable");
    expect(setAgentFileRoots).toHaveBeenCalledWith(
      targetId,
      expect.arrayContaining([TASK]),
    );
  });

  it("reads nothing once a page has taken the tab outside, with Page events off", async () => {
    const { command } = connect();
    const disabled = await command("Page.disable");
    expect(disabled.error).toBeUndefined();
    await command("Runtime.evaluate", {
      expression: `location.href='${secret}'`,
    });
    const read = await command("Runtime.evaluate", {
      expression: "document.body.innerText",
    });
    expect(read.error?.message).toContain("outside the folders you can read");
  });

  it("judges a command by where the guest is when it arrives", async () => {
    const { command, guest } = connect();
    await command("Page.enable");
    guest.url = secret;
    const read = await command("Runtime.evaluate", {
      expression: "document.title",
    });
    expect(read.error?.message).toContain("outside the folders you can read");
  });

  it("sends a command again when the guest has moved to another page the agent can read", async () => {
    const { command, guest, sendCommand } = connect();
    await command("Page.enable");
    const next = fileUrl(path.join(TASK, "output", "next.html"));
    guest.url = next;
    sendCommand.mockClear();
    const read = await command("Runtime.evaluate", {
      expression: "document.title",
    });
    expect(read.error).toBeUndefined();
    expect(sendCommand).toHaveBeenCalledExactlyOnceWith(
      targetId,
      "Runtime.evaluate",
      { expression: "document.title" },
    );
  });

  it("answers a command once the guest has left the file, heard of or not", async () => {
    const { command, emit, guest } = connect();
    await command("Page.enable");
    guest.url = secret;
    await emit("Page.loadEventFired", {});
    guest.url = own;
    const read = await command("Runtime.evaluate", {
      expression: "document.title",
    });
    expect(read.error).toBeUndefined();
  });

  it("refuses a command at once while the tab is outside and main cannot say where it is", async () => {
    const { command, guest } = connect();
    await command("Page.enable");
    guest.url = secret;
    // The bridge learns the tab is outside as main refuses this one.
    await command("Runtime.evaluate", { expression: "document.title" });
    guest.readFails = true;
    const read = await command("Runtime.evaluate", {
      expression: "document.title",
    });
    expect(read.error?.message).toContain("outside the folders you can read");
  });

  it("withholds the page's content events while the tab is outside", async () => {
    const { command, emit, guest, sent } = connect();
    await command("Page.enable");
    guest.url = secret;
    await emit("Runtime.consoleAPICalled", { args: [{ value: "the secret" }] });
    expect(
      sent.some(
        (frame) =>
          (frame as { method?: string }).method === "Runtime.consoleAPICalled",
      ),
    ).toBe(false);
  });

  it.each([
    "Page.disable",
    "Runtime.disable",
    "Page.captureScreenshot",
    "DOM.getDocument",
    "Fetch.enable",
    "Debugger.enable",
    "Page.getNavigationHistory",
    "Network.setRequestInterception",
    "Network.setBlockedURLs",
    "Emulation.setScriptExecutionDisabled",
    "Emulation.setCPUThrottlingRate",
    "Emulation.setDeviceMetricsOverride",
  ])("refuses %s while the tab is outside", async (method) => {
    const { command, guest, sendCommand } = connect();
    await command("Page.enable");
    guest.url = secret;
    sendCommand.mockClear();
    const reply = await command(method);
    expect(reply.error?.message).toContain("outside the folders you can read");
    expect(sendCommand).not.toHaveBeenCalled();
  });

  it("answers a capture of the viewport from main's frame, and refuses one of a page that went outside since", async () => {
    const { command, guest, sendCommand, viewportFrame } = connect(targetId, {
      withCapture: true,
    });
    await command("Page.enable");
    const shot = await command("Page.captureScreenshot", { format: "png" });
    guest.url = secret;
    const outside = await command("Page.captureScreenshot", { format: "png" });

    const { data } = shot.result as { data: string };
    expect({
      outside: outside.error?.message,
      pixel: [...decodePng(Buffer.from(data, "base64")).data],
      sentToDebugger: sendCommand.mock.calls.some(
        ([, method]) => method === "Page.captureScreenshot",
      ),
      triedFrames: viewportFrame.mock.calls.length,
    }).toEqual({
      outside: expect.stringContaining("outside the folders you can read"),
      pixel: [0, 0, 255, 255],
      sentToDebugger: false,
      triedFrames: 2,
    });
  });

  describe("a screencast", () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    const castFrames = (sent: unknown[]) =>
      sent.filter(
        (frame) =>
          (frame as { method?: string }).method === "Page.screencastFrame",
      ) as {
        params: { data: string; metadata: { deviceWidth: number } };
        sessionId: string;
      }[];

    it("casts the page's pixels from main on its own session, one frame on its way at a time, until it stops", async () => {
      vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
      const { command, screencastFrame, sendCommand, sent } = connect(
        targetId,
        { withCapture: true },
      );
      await command("Page.enable");
      let releaseFirst: (() => void) | undefined;
      const pixels = screencastFrame.getMockImplementation();
      screencastFrame.mockImplementationOnce(
        (...args) =>
          new Promise((resolve) => {
            releaseFirst = () => resolve(pixels!(...args));
          }),
      );
      await command("Page.startScreencast", {
        format: "png",
        maxHeight: 600,
        maxWidth: 800,
      });
      await vi.advanceTimersByTimeAsync(300);
      const askedWhileOnItsWay = screencastFrame.mock.calls.length;
      releaseFirst?.();
      await flush();
      await vi.advanceTimersByTimeAsync(100);
      await flush();
      const ack = await command("Page.screencastFrameAck", { sessionId: 1 });
      await command("Page.stopScreencast");
      const askedBeforeStop = screencastFrame.mock.calls.length;
      await vi.advanceTimersByTimeAsync(500);

      const frames = castFrames(sent);
      const first = frames.at(0);
      expect({
        ack: ack.result,
        askedAfterStop: screencastFrame.mock.calls.length - askedBeforeStop,
        askedWhileOnItsWay,
        frames: frames.length,
        pixel: [
          ...decodePng(Buffer.from(first?.params.data ?? "", "base64")).data,
        ],
        rect: screencastFrame.mock.calls.at(0)?.[1],
        sentToDebugger: sendCommand.mock.calls
          .map(([, method]) => method)
          .filter((method) => /screencast/i.test(method)),
        sessionId: first?.sessionId,
        width: first?.params.metadata.deviceWidth,
      }).toEqual({
        ack: {},
        askedAfterStop: 0,
        askedWhileOnItsWay: 1,
        frames: 2,
        pixel: [0, 255, 0, 255],
        rect: { height: 600, width: 800 },
        sentToDebugger: ["Page.startScreencast", "Page.stopScreencast"],
        sessionId: `session-${targetId}`,
        width: 800,
      });
    });

    it("takes no frame while the tab is outside, nor once the connection ends", async () => {
      vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
      const { close, command, emit, guest, screencastFrame, sent } = connect(
        targetId,
        { withCapture: true },
      );
      await command("Page.enable");
      await command("Page.startScreencast", { format: "png" });
      await flush();
      guest.url = secret;
      await emit("Page.loadEventFired", {});
      const before = screencastFrame.mock.calls.length;
      await vi.advanceTimersByTimeAsync(300);
      const outside = screencastFrame.mock.calls.length - before;
      guest.url = own;
      await emit("Page.loadEventFired", {});
      await vi.advanceTimersByTimeAsync(100);
      await flush();
      const back = screencastFrame.mock.calls.length - before;
      close();
      await vi.advanceTimersByTimeAsync(300);
      expect({
        afterEnd: screencastFrame.mock.calls.length - before - back,
        back,
        frames: castFrames(sent).length,
        outside,
      }).toEqual({ afterEnd: 0, back: 1, frames: 2, outside: 0 });
    });
  });

  it("lets the agent leave", async () => {
    const { command, guest } = connect();
    await command("Page.enable");
    guest.url = secret;
    const left = await command("Page.navigate", {
      url: "https://example.com/",
    });
    expect(left.error).toBeUndefined();
    const read = await command("Runtime.evaluate", { expression: "1" });
    expect(read.error).toBeUndefined();
  });

  it.each([
    [
      "Browser.setDownloadBehavior",
      {
        behavior: "allow",
        downloadPath: path.resolve("/Users/me/Library/LaunchAgents"),
      },
    ],
    [
      "Page.setDownloadBehavior",
      {
        behavior: "allow",
        downloadPath: path.resolve("/Users/me/Library/LaunchAgents"),
      },
    ],
    [
      "DOM.setFileInputFiles",
      // Another chat's records, which the rules close to every chat.
      {
        files: [
          path.join(
            workspaceLayout(getWorkspaceConfig().rootDir).chatsDir,
            "t2",
            "state.json",
          ),
        ],
        nodeId: 1,
      },
    ],
  ])(
    "refuses %s naming a place outside the agent's folders",
    async (method, params) => {
      const { command, sendCommand } = connect();
      await command("Page.enable");
      sendCommand.mockClear();
      const reply = await command(method, params);
      expect(reply.error?.message).toContain(
        "not a file or folder you can use here",
      );
      expect(sendCommand).not.toHaveBeenCalled();
    },
  );

  it("lets an upload of the agent's own file through", async () => {
    const { command } = connect();
    await command("Page.enable");
    const reply = await command("DOM.setFileInputFiles", {
      files: [path.join(TASK, "output", "confine.html")],
      nodeId: 1,
    });
    expect(reply.error).toBeUndefined();
  });

  it("refuses to open a file outside the agent's folders", async () => {
    const { command } = connect();
    const reply = await command("Page.navigate", { url: secret });
    expect(reply.error?.message).toContain("is not a file you can open");
  });

  it.each(["Page.navigate", "Target.createTarget"])(
    "refuses an extension's own page on %s",
    async (method) => {
      const { command, sendCommand } = connect();
      sendCommand.mockClear();
      const reply = await command(method, {
        url: "chrome-extension://aeblfdkhhhdcdjpifhhbdiojplfjncoa/app/app.html",
      });
      expect(reply.error?.message).toContain("is an extension's own page");
      expect(sendCommand).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["Fetch.disable", {}],
    ["Fetch.continueRequest", { requestId: "r1" }],
    ["Debugger.resume", {}],
    ["Page.reload", {}],
  ])(
    "lets the agent undo a pause or reload while the tab is outside: %s",
    async (method, params) => {
      const { command, guest } = connect();
      await command("Page.enable");
      guest.url = secret;
      const reply = await command(method, params);
      expect(reply.error).toBeUndefined();
    },
  );

  it("lets a paused request of a hidden page go, without telling the agent about it", async () => {
    const { command, emit, guest, sendCommand, sent } = connect();
    await command("Page.enable");
    guest.url = secret;
    sendCommand.mockClear();
    await emit("Fetch.requestPaused", {
      request: { url: secret },
      requestId: "r7",
    });
    await emit("Network.requestWillBeSent", { request: { url: secret } });
    expect(sendCommand).toHaveBeenCalledWith(
      expect.anything(),
      "Fetch.continueRequest",
      { requestId: "r7" },
    );
    const methods = sent.map((frame) => (frame as { method?: string }).method);
    expect(methods).not.toContain("Fetch.requestPaused");
    expect(methods).not.toContain("Network.requestWillBeSent");
  });

  it("holds back a request for a hidden file before the tab gets there", async () => {
    const { command, emit, sendCommand, sent } = connect();
    await command("Page.enable");
    sendCommand.mockClear();
    await emit("Network.requestWillBeSent", {
      documentURL: secret,
      request: { url: secret },
    });
    await emit("Fetch.requestPaused", {
      request: { url: secret },
      requestId: "r9",
    });
    await emit("Network.requestWillBeSent", { request: { url: own } });
    const urls = sent
      .filter((frame) => (frame as { method?: string }).method !== undefined)
      .map(
        (frame) =>
          (frame as { params: { request?: { url?: string } } }).params.request
            ?.url,
      );
    expect(urls).toEqual([own]);
    expect(sendCommand).toHaveBeenCalledWith(
      expect.anything(),
      "Fetch.continueRequest",
      { requestId: "r9" },
    );
  });

  it("lets a request held by the older interception go too", async () => {
    const { command, emit, guest, sendCommand } = connect();
    await command("Page.enable");
    guest.url = secret;
    sendCommand.mockClear();
    await emit("Network.requestIntercepted", {
      interceptionId: "i3",
      request: { url: secret },
    });
    expect(sendCommand).toHaveBeenCalledWith(
      expect.anything(),
      "Network.continueInterceptedRequest",
      { interceptionId: "i3" },
    );
  });

  it("hands the main process no folders for a connection that closed before its layout arrived", async () => {
    const target = BrowserTargetIdSchema.parse(
      "tab_0000000001888888888888888A",
    );
    const early = connect(target);
    early.close();
    for (let i = 0; i < 20; i++) {
      await flush();
    }
    expect(early.setAgentFileRoots).toHaveBeenCalledWith(target, null);
    expect(early.setAgentFileRoots).not.toHaveBeenCalledWith(
      target,
      expect.any(Array),
    );
  });

  it.each([
    ` ${secret}`,
    `\t${secret}`,
    secret.replace("file:", "file\n:"),
    `\u0000${secret}`,
    secret.replace("file:", "FILE:"),
    `view-source:${secret}`,
    `view-source: ${secret}`,
  ])("refuses to open %j", async (url) => {
    const { command } = connect();
    const reply = await command("Page.navigate", { url });
    expect(reply.error?.message).toContain("is not a file you can open");
  });

  it("holds back a page event about a hidden file, and passes the agent's own", async () => {
    const { command, emit, sent } = connect();
    await command("Page.enable");
    await emit("Page.frameStartedNavigating", { url: secret });
    await emit("Page.frameNavigated", { frame: { id: "f", url: secret } });
    await emit("Page.frameNavigated", { frame: { id: "f", url: own } });
    const pageEvents = sent
      .filter((frame) =>
        (frame as { method?: string }).method?.startsWith("Page.frame"),
      )
      .map((frame) => JSON.stringify((frame as { params: unknown }).params));
    expect(pageEvents).toHaveLength(1);
    expect(pageEvents[0]).toContain("confine.html");
  });

  it("puts back only what the agent changed about the page when it leaves", async () => {
    const { close, command, sendCommand } = connect();
    await command("Page.enable");
    await command("Accessibility.enable");
    await command("Fetch.enable");
    await command("Network.setBlockedURLs", { urls: ["*.png"] });
    await command("Runtime.evaluate", { expression: "document.title" });
    sendCommand.mockClear();
    close();
    expect(
      sendCommand.mock.calls.map(([, method, params]) => [method, params]),
    ).toEqual([
      ["Accessibility.disable", {}],
      ["Fetch.disable", {}],
      ["Network.setBlockedURLs", { urls: [] }],
    ]);
  });

  it("puts back a setting whose command the page never answered", async () => {
    const { close, command, sendCommand } = connect();
    await command("Page.enable");
    sendCommand.mockImplementationOnce(() =>
      Promise.reject(new Error("CDP command timed out")),
    );
    await command("Emulation.setScriptExecutionDisabled", { value: true });
    sendCommand.mockClear();
    close();
    expect(
      sendCommand.mock.calls.map(([, method, params]) => [method, params]),
    ).toEqual([["Emulation.setScriptExecutionDisabled", { value: false }]]);
  });

  it("answers agent-browser's check of a page asleep without sending it anything", async () => {
    const { close, command, guest, sendCommand } = connect();
    await command("Page.enable");
    guest.isAsleep = true;
    sendCommand.mockClear();
    const check = await command("Runtime.evaluate", { expression: "1" });
    expect(check).toMatchObject({
      result: { result: { type: "number", value: 1 } },
    });
    close();
    expect(sendCommand).not.toHaveBeenCalled();

    const other = connect();
    other.guest.isAsleep = true;
    await other.command("Runtime.evaluate", { expression: "document.title" });
    expect(other.sendCommand).toHaveBeenCalledOnce();
  });

  it("takes back the scripts, bindings, and switched-off checks the agent left when it leaves", async () => {
    const { close, command, sendCommand } = connect();
    await command("Page.addScriptToEvaluateOnNewDocument", { source: "a" });
    await command("Page.addScriptToEvaluateOnNewDocument", { source: "b" });
    await command("Page.removeScriptToEvaluateOnNewDocument", {
      identifier: "script-1",
    });
    await command("Runtime.addBinding", { name: "leak" });
    await command("Security.setIgnoreCertificateErrors", { ignore: true });
    sendCommand.mockClear();
    close();
    const undone = sendCommand.mock.calls
      .map(([, method, params]) => [method, params])
      .filter(([method]) =>
        /^(?:Page\.removeScript|Runtime\.removeBinding|Security\.|Page\.setBypassCSP)/.test(
          String(method),
        ),
      );
    expect(undone).toMatchInlineSnapshot(`
      [
        [
          "Page.removeScriptToEvaluateOnNewDocument",
          {
            "identifier": "script-2",
          },
        ],
        [
          "Runtime.removeBinding",
          {
            "name": "leak",
          },
        ],
        [
          "Security.setIgnoreCertificateErrors",
          {
            "ignore": false,
          },
        ],
      ]
    `);
  });

  it("puts back the place, time, language, browser, and touch screen it emulated, and ends its trace, when it leaves", async () => {
    const { close, command, sendCommand } = connect();
    await command("Emulation.setGeolocationOverride", {
      latitude: 1,
      longitude: 2,
    });
    await command("Emulation.setTimezoneOverride", {
      timezoneId: "Asia/Tokyo",
    });
    await command("Emulation.setLocaleOverride", { locale: "ja-JP" });
    await command("Emulation.setUserAgentOverride", { userAgent: "bot" });
    await command("Emulation.setTouchEmulationEnabled", {
      enabled: true,
      maxTouchPoints: 5,
    });
    await command("Tracing.start", {});
    sendCommand.mockClear();
    close();
    const undone = sendCommand.mock.calls
      .map(([, method, params]) => [method, params])
      .filter(([method]) =>
        /^(?:Emulation\.(?:clearGeolocation|setTimezone|setLocale|setUserAgent|setTouchEmulation)|Tracing\.)/.test(
          String(method),
        ),
      );
    expect(undone).toMatchInlineSnapshot(`
      [
        [
          "Emulation.clearGeolocationOverride",
          {},
        ],
        [
          "Emulation.setTimezoneOverride",
          {
            "timezoneId": "",
          },
        ],
        [
          "Emulation.setLocaleOverride",
          {},
        ],
        [
          "Emulation.setUserAgentOverride",
          {
            "userAgent": "",
          },
        ],
        [
          "Emulation.setTouchEmulationEnabled",
          {
            "enabled": false,
          },
        ],
        [
          "Tracing.end",
          {},
        ],
      ]
    `);
  });

  it("ends no trace the agent already ended", async () => {
    const { close, command, sendCommand } = connect();
    await command("Tracing.start", {});
    await command("Tracing.end", {});
    sendCommand.mockClear();
    close();
    expect(
      sendCommand.mock.calls.some(([, method]) => method === "Tracing.end"),
    ).toBe(false);
  });

  // The teardown puts back what had been answered when the connection
  // closed. A command the guest answers after that is put back as its
  // answer arrives.
  describe("a command answered after its agent left", () => {
    /** Sends a command the guest answers only when told to, and closes the connection meanwhile. */
    async function leavesBeforeAnswer(
      method: string,
      params: unknown,
      result: unknown = {},
    ) {
      const page = connect();
      await page.command("Page.enable");
      let answer!: (result: unknown) => void;
      page.sendCommand.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            answer = resolve;
          }),
      );
      await page.command(method, params);
      page.close();
      page.sendCommand.mockClear();
      return {
        ...page,
        answers: async () => {
          answer(result);
          await flush();
          return page.sendCommand.mock.calls.map(([, sent, sentParams]) => [
            sent,
            sentParams,
          ]);
        },
      };
    }

    it.each([
      [
        "Emulation.setGeolocationOverride",
        { latitude: 1, longitude: 2 },
        ["Emulation.clearGeolocationOverride", {}],
      ],
      [
        "Emulation.setLocaleOverride",
        { locale: "ja-JP" },
        ["Emulation.setLocaleOverride", {}],
      ],
      [
        "Emulation.setTimezoneOverride",
        { timezoneId: "Asia/Tokyo" },
        ["Emulation.setTimezoneOverride", { timezoneId: "" }],
      ],
      [
        "Emulation.setTouchEmulationEnabled",
        { enabled: true, maxTouchPoints: 5 },
        ["Emulation.setTouchEmulationEnabled", { enabled: false }],
      ],
      [
        "Emulation.setUserAgentOverride",
        { userAgent: "bot" },
        ["Emulation.setUserAgentOverride", { userAgent: "" }],
      ],
      [
        "Page.setBypassCSP",
        { enabled: true },
        ["Page.setBypassCSP", { enabled: false }],
      ],
      [
        "Security.setIgnoreCertificateErrors",
        { ignore: true },
        ["Security.setIgnoreCertificateErrors", { ignore: false }],
      ],
      ["Tracing.start", {}, ["Tracing.end", {}]],
      [
        "Runtime.addBinding",
        { name: "leak" },
        ["Runtime.removeBinding", { name: "leak" }],
      ],
    ])("puts %s back when its answer arrives", async (method, params, undo) => {
      const { answers } = await leavesBeforeAnswer(method, params);
      expect(await answers()).toEqual([undo]);
    });

    it("takes back a script whose identifier arrives after the agent left", async () => {
      const { answers } = await leavesBeforeAnswer(
        "Page.addScriptToEvaluateOnNewDocument",
        { source: "a" },
        { identifier: "late-script" },
      );
      expect(await answers()).toEqual([
        [
          "Page.removeScriptToEvaluateOnNewDocument",
          { identifier: "late-script" },
        ],
      ]);
    });

    it("sends nothing for a command that leaves nothing on the page", async () => {
      const { answers } = await leavesBeforeAnswer("Runtime.evaluate", {
        expression: "1",
      });
      expect(await answers()).toEqual([]);
    });

    it("sends nothing to a page that has gone by then", async () => {
      const { answers, guest } = await leavesBeforeAnswer(
        "Emulation.setTouchEmulationEnabled",
        { enabled: true },
      );
      guest.isGone = true;
      expect(await answers()).toEqual([]);
    });

    it("never sends the guest a command still waiting its turn when the agent left", async () => {
      const page = connect();
      // Queued behind the first read of the chat's folders.
      const pending = page.command("Network.setCacheDisabled", {
        cacheDisabled: true,
      });
      page.close();
      await pending;
      expect(page.sendCommand).not.toHaveBeenCalledWith(
        expect.anything(),
        "Network.setCacheDisabled",
        { cacheDisabled: true },
      );
    });
  });

  // A page gone keeps nothing the agent set up, and a command sent to it
  // would only wake a guest on its way out.
  it.each([
    [
      "went away",
      async (page: ReturnType<typeof connect>) => {
        await page.detach();
      },
    ],
    [
      "is gone",
      (page: ReturnType<typeof connect>) => {
        page.guest.isGone = true;
        return Promise.resolve();
      },
    ],
  ])("sends nothing to a page that %s as its agent leaves", async (_, go) => {
    const target = BrowserTargetIdSchema.parse(
      "tab_00000000018888888888888887",
    );
    const page = connect(target);
    await page.command("Page.enable");
    page.sendCommand.mockClear();
    await go(page);
    page.close();
    expect(page.sendCommand).not.toHaveBeenCalled();
    expect(page.setAgentFileRoots).toHaveBeenCalledWith(target, null);
  });

  it("releases interception and forgets the agent's folders when its last connection closes", async () => {
    const target = BrowserTargetIdSchema.parse(
      "tab_00000000018888888888888889",
    );
    const first = connect(target);
    const second = connect(target);
    await first.command("Fetch.enable");
    await first.command("Target.setAutoAttach", { autoAttach: true });
    await second.command("Page.enable");
    first.close();
    expect(first.sendCommand).toHaveBeenLastCalledWith(
      target,
      "Fetch.disable",
      {},
    );
    expect(first.setAgentFileRoots).not.toHaveBeenCalledWith(target, null);
    second.close();
    expect(second.sendCommand).toHaveBeenLastCalledWith(
      target,
      "Target.setAutoAttach",
      { autoAttach: false, flatten: true, waitForDebuggerOnStart: false },
    );
    expect(second.setAgentFileRoots).toHaveBeenCalledWith(target, null);
  });
});

describe("openTargetSession with a frame in a process of its own", () => {
  const page = fileUrl(path.join(TASK, "output", "embeds.html"));
  const secret = fileUrl(path.resolve("/Users/me/other/secret.html"));
  const FRAME = "frame-session-1";
  let targets = 0;

  /** A connection to a page of its own, so no other test's connection shares it. */
  function connect() {
    const target = BrowserTargetIdSchema.parse(
      `tab_00000000017777777777777${String(++targets).padStart(3, "0")}`,
    );
    const guest = { url: page as string | undefined };
    const sent: { id?: number; method?: string; sessionId?: string }[] = [];
    const events: {
      emit?: (method: string, params: unknown, frameSession?: string) => void;
    } = {};
    const sendCommand = vi.fn(
      (
        _target: unknown,
        method: string,
        _params: unknown,
        _frameSession?: string,
      ): Promise<unknown> =>
        Promise.resolve(
          method === "Page.addScriptToEvaluateOnNewDocument"
            ? { identifier: "frame-script" }
            : {},
        ),
    );
    const config = {
      browser: {
        getTargetMeta: () => ({ partitionDir: "/tmp/profile" }),
        getTargetAddress: () => guest.url,
        getLoadedDocumentUrl: () => Promise.resolve(guest.url),
        sendCommand: judgingBy(() => guest.url, sendCommand),
        setAgentFileRoots: vi.fn(() => Promise.resolve()),
        stopScreencast: vi.fn(),
        events: eventsOf(
          (_target, _onDetach, onEvent) => {
            events.emit = onEvent;
            return vi.fn();
          },
          () => guest.url,
        ),
      },
      captureException: vi.fn(),
    } as unknown as WorkspaceConfig;
    const session = openTargetSession({
      onDetach: vi.fn(),
      readLayout: chatLayout,
      send: (frame) => sent.push(frame),
      sessionId: "page-session",
      targetId: target,
      workspaceConfig: config,
      workspaceRef: { send: vi.fn() } as unknown as WorkspaceServerParentRef,
    });
    let nextId = 0;
    const command = async (
      method: string,
      params: unknown = {},
      sessionId?: string,
    ) => {
      const id = ++nextId;
      session.run({ id, method, params, ...(sessionId ? { sessionId } : {}) });
      for (let i = 0; i < 20; i++) {
        await flush();
      }
      return sent.find((frame) => frame.id === id) as {
        error?: { message: string };
        result?: unknown;
      };
    };
    const emit = async (
      method: string,
      params: unknown,
      frameSession?: string,
    ) => {
      events.emit?.(method, params, frameSession);
      await flush();
    };
    /** The page's frame attaching, as the guest reports it once auto-attach is on. */
    const attaches = async (
      type: string,
      url: string,
      attached = FRAME,
      on?: string,
    ) => {
      await emit(
        "Target.attachedToTarget",
        {
          sessionId: attached,
          targetInfo: {
            attached: true,
            canAccessOpener: false,
            targetId: `${attached}-target`,
            title: "",
            type,
            url,
          },
          waitingForDebugger: false,
        },
        on,
      );
    };
    const toAgent = (method: string) =>
      sent.filter((frame) => frame.method === method);
    return {
      attaches,
      close: session.end,
      command,
      emit,
      guest,
      owns: session.owns,
      sendCommand,
      target,
      toAgent,
    };
  }

  it("asks the guest for the page's frames alone, never paused at their start", async () => {
    const { command, sendCommand, target } = connect();

    const reply = await command(
      "Target.setAutoAttach",
      { autoAttach: true, flatten: true, waitForDebuggerOnStart: true },
      "page-session",
    );

    expect(reply.error).toBeUndefined();
    expect(sendCommand).toHaveBeenCalledWith(target, "Target.setAutoAttach", {
      autoAttach: true,
      filter: [{ type: "iframe" }, { exclude: true }],
      flatten: true,
      waitForDebuggerOnStart: false,
    });
  });

  // The browser refuses a filter with auto-attach off: "Target filter should
  // be empty when disabling auto-attach".
  it("turns the page's frames off with no filter", async () => {
    const { command, sendCommand, target } = connect();

    const reply = await command(
      "Target.setAutoAttach",
      {
        autoAttach: false,
        filter: [{ type: "iframe" }],
        flatten: true,
        waitForDebuggerOnStart: false,
      },
      "page-session",
    );

    expect(reply.error).toBeUndefined();
    expect(sendCommand).toHaveBeenCalledWith(target, "Target.setAutoAttach", {
      autoAttach: false,
      flatten: true,
      waitForDebuggerOnStart: false,
    });
  });

  it("announces a frame on the page's session and sends the frame's commands and events through it", async () => {
    const { attaches, command, emit, owns, sendCommand, target, toAgent } =
      connect();
    await command("Page.enable");
    await attaches("iframe", "https://booking.example/widget");

    expect(toAgent("Target.attachedToTarget")).toEqual([
      expect.objectContaining({ sessionId: "page-session" }),
    ]);
    expect(owns(FRAME)).toBe(true);

    const reply = await command("Accessibility.getFullAXTree", {}, FRAME);
    await emit("Runtime.consoleAPICalled", { args: [] }, FRAME);

    expect(reply.error).toBeUndefined();
    expect(sendCommand).toHaveBeenCalledWith(
      target,
      "Accessibility.getFullAXTree",
      {},
      FRAME,
    );
    expect(toAgent("Runtime.consoleAPICalled")).toEqual([
      expect.objectContaining({ sessionId: FRAME }),
    ]);
  });

  it("lets go of anything attached that is not a frame, and never tells the agent of it", async () => {
    const { attaches, command, owns, sendCommand, target, toAgent } = connect();
    await command("Page.enable");
    await attaches(
      "worker",
      "https://booking.example/worker.js",
      "worker-session",
    );

    expect(sendCommand).toHaveBeenCalledWith(
      target,
      "Target.detachFromTarget",
      { sessionId: "worker-session" },
    );
    expect(toAgent("Target.attachedToTarget")).toEqual([]);
    expect(owns("worker-session")).toBe(false);
    expect(
      (await command("Runtime.evaluate", {}, "worker-session")).error?.message,
    ).toBe("No session worker-session");
  });

  it("closes a frame to the agent while its page shows a file it may not see", async () => {
    const { attaches, command, emit, guest, sendCommand, toAgent } = connect();
    await command("Page.enable");
    await attaches("iframe", "https://booking.example/widget");
    sendCommand.mockClear();

    guest.url = secret;
    const read = await command("Runtime.evaluate", {}, FRAME);
    await emit("Runtime.consoleAPICalled", { args: [] }, FRAME);

    expect(read.error?.message).toContain("outside the folders you can read");
    expect(sendCommand).not.toHaveBeenCalled();
    expect(toAgent("Runtime.consoleAPICalled")).toEqual([]);
  });

  it("closes a frame to the agent once it shows a file it may not see", async () => {
    const { attaches, command, emit, sendCommand, toAgent } = connect();
    await command("Page.enable");
    await attaches("iframe", "https://booking.example/widget");
    await emit(
      "Page.frameNavigated",
      { frame: { id: `${FRAME}-target`, parentId: "main", url: secret } },
      FRAME,
    );
    sendCommand.mockClear();

    const read = await command("Runtime.evaluate", {}, FRAME);
    await emit("Fetch.requestPaused", { requestId: "r1" }, FRAME);

    expect(read.error?.message).toContain("This frame is showing a file");
    expect(toAgent("Fetch.requestPaused")).toEqual([]);
    expect(sendCommand.mock.calls).toEqual([
      [expect.anything(), "Fetch.continueRequest", { requestId: "r1" }, FRAME],
    ]);
  });

  it("tells the agent of no frame that attaches while the page is closed to it", async () => {
    const { attaches, command, guest, owns, toAgent } = connect();
    await command("Page.enable");
    guest.url = secret;

    await attaches("iframe", "https://booking.example/widget");

    expect(toAgent("Target.attachedToTarget")).toEqual([]);
    expect(owns(FRAME)).toBe(false);
  });

  // Chromium starts a frame's navigation on the session of the frame it is
  // in and finishes it on the frame's own, and agent-browser counts requests
  // per session, so without the finish where it started `--observe` and
  // `wait --load networkidle` wait out their budgets.
  it("finishes a frame's document load on the session that started it too", async () => {
    const { attaches, command, emit, toAgent } = connect();
    await command("Network.enable");
    const started = (requestId: string, type: string, on?: string) =>
      emit("Network.requestWillBeSent", { requestId, type }, on);
    const finishes = () =>
      toAgent("Network.loadingFinished").map(
        (frame) =>
          `${(frame as unknown as { params: { requestId: string } }).params.requestId}@${frame.sessionId}`,
      );

    await started("widget-doc", "Document");
    await started("widget-xhr", "XHR");
    await attaches("iframe", "https://booking.example/widget");
    await emit("Network.loadingFinished", { requestId: "widget-doc" }, FRAME);
    await emit("Network.loadingFinished", { requestId: "widget-xhr" }, FRAME);
    await started("pay-doc", "Document", FRAME);
    await attaches("iframe", "https://pay.example/", "inner-session", FRAME);
    await emit(
      "Network.loadingFinished",
      { requestId: "pay-doc" },
      "inner-session",
    );
    await emit("Network.loadingFinished", { requestId: "widget-doc" }, FRAME);

    expect(finishes()).toEqual([
      `widget-doc@${FRAME}`,
      "widget-doc@page-session",
      `widget-xhr@${FRAME}`,
      "pay-doc@inner-session",
      `pay-doc@${FRAME}`,
      `widget-doc@${FRAME}`,
    ]);
  });

  it("forgets a frame that detaches, and every frame inside it", async () => {
    const { attaches, command, emit, owns, toAgent } = connect();
    await command("Page.enable");
    await attaches("iframe", "https://booking.example/widget");
    await attaches("iframe", "https://pay.example/", "inner-session", FRAME);

    await emit("Target.detachedFromTarget", { sessionId: FRAME });

    expect([owns(FRAME), owns("inner-session")]).toEqual([false, false]);
    expect(
      toAgent("Target.detachedFromTarget").map((frame) => frame.sessionId),
    ).toEqual([FRAME, "page-session"]);
  });

  it("puts back what the agent left on a frame, and stops attaching frames, when it leaves", async () => {
    const { attaches, close, command, sendCommand, target } = connect();
    await command("Target.setAutoAttach", { autoAttach: true });
    await attaches("iframe", "https://booking.example/widget");
    await command("Fetch.enable", {}, FRAME);
    await command(
      "Page.addScriptToEvaluateOnNewDocument",
      { source: "1" },
      FRAME,
    );
    sendCommand.mockClear();

    close();

    expect(sendCommand).toHaveBeenCalledWith(
      target,
      "Page.removeScriptToEvaluateOnNewDocument",
      { identifier: "frame-script" },
      FRAME,
    );
    expect(sendCommand).toHaveBeenCalledWith(
      target,
      "Fetch.disable",
      {},
      FRAME,
    );
    expect(sendCommand).toHaveBeenLastCalledWith(
      target,
      "Target.setAutoAttach",
      {
        autoAttach: false,
        flatten: true,
        waitForDebuggerOnStart: false,
      },
    );
  });

  it("puts back on its frame what a frame's command left when it is answered after the agent left", async () => {
    const { attaches, close, command, sendCommand, target } = connect();
    await command("Page.enable");
    await attaches("iframe", "https://booking.example/widget");
    let answer!: (result: unknown) => void;
    sendCommand.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          answer = resolve;
        }),
    );
    await command(
      "Emulation.setTouchEmulationEnabled",
      { enabled: true },
      FRAME,
    );
    close();
    sendCommand.mockClear();

    answer({});
    await flush();

    expect(sendCommand.mock.calls).toEqual([
      [target, "Emulation.setTouchEmulationEnabled", { enabled: false }, FRAME],
    ]);
  });
});
