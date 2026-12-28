import { type BrowserTargetId } from "@instrument-org/workspace/schemas";
import type { WebContents } from "electron";

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  contents: new Map<number, unknown>(),
  ipc: new Map<string, (event: unknown, ...args: unknown[]) => void>(),
  records: new Map<number, unknown>(),
  sites: {} as Record<string, unknown>,
}));

vi.mock("electron", () => ({
  app: { commandLine: { hasSwitch: () => true } },
  BrowserWindow: { fromWebContents: () => ({ isFocused: () => true }) },
  ipcMain: {
    on: (channel: string, handler: (event: unknown) => void) => {
      mocks.ipc.set(channel, handler);
    },
  },
  systemPreferences: {},
  webContents: { fromId: (id: number) => mocks.contents.get(id) },
  webFrameMain: { fromId: () => undefined },
}));
vi.mock("@/electron-main/rpc/publisher", () => ({
  publisher: { publish: vi.fn() },
}));
vi.mock("@/electron-main/stores/workspace/site-capture", () => ({
  getSiteCaptureStore: () => ({
    get: () => mocks.sites,
    set: (_key: string, sites: Record<string, unknown>) => {
      mocks.sites = sites;
    },
  }),
}));
vi.mock("./guest-registry", () => ({
  guests: { get: (id: number) => mocks.records.get(id) },
  hostOfGuest: (contents: { hostWebContents?: unknown }) =>
    contents.hostWebContents ?? null,
  isTabGuest: (record?: { role?: string }) => record?.role === "webview",
}));
vi.mock("./log", () => ({ log: { info: vi.fn() } }));

const {
  allowCapture,
  answerAsk,
  anyPageCapturing,
  handleMediaRequest,
  isCapturing,
  letAskToShareScreen,
  listCaptures,
  listenForPageCapture,
  pauseCapture,
  stopCapture,
  stopScreenShare,
} = await import("./page-capture");
const {
  PAGE_CAPTURE_CHANNEL,
  PAGE_CAPTURE_DEVICES_CHANNEL,
  PAGE_CAPTURE_STOP_CHANNEL,
} = await import("@/shared/browser-guest-channels");

const PAGE = "https://page.example.com";
const WIDGET = "https://meet.example.com";

let nextId = 1;

/** A frame of a guest's page, with its preload's channel. */
interface Frame {
  frameTreeNodeId: number;
  origin: string;
  parent: Frame | null;
  send: ReturnType<typeof vi.fn>;
  url: string;
}

/** A tab's guest a person is looking at and just clicked in, at `PAGE`, with a frame from `WIDGET` embedded in it. */
function guest() {
  const id = nextId++;
  // Cast: the id is a plain string in a test.
  const targetId = `tab_${id}` as BrowserTargetId;
  const handlers = new Map<string, (...args: unknown[]) => void>();
  const listen = (name: string, handler: (...args: unknown[]) => void) => {
    handlers.set(name, handler);
  };
  const send = vi.fn();
  const main: Frame = {
    frameTreeNodeId: 1,
    origin: PAGE,
    parent: null,
    send,
    url: `${PAGE}/room`,
  };
  const widget: Frame = {
    frameTreeNodeId: 2,
    origin: WIDGET,
    parent: main,
    send: vi.fn(),
    url: `${WIDGET}/embed`,
  };
  const fake = {
    getURL: () => `${PAGE}/room`,
    mainFrame: { ...main, framesInSubtree: [main, widget] },
    hostWebContents: { isDestroyed: () => false },
    id,
    isDestroyed: () => false,
    on: listen,
    once: listen,
    reload: vi.fn(),
    send,
  };
  mocks.contents.set(id, fake);
  mocks.records.set(id, {
    entry: { shown: true, targetId },
    role: "webview",
    userInputAt: Date.now(),
  });
  return {
    // Cast: only the members above are read.
    contents: fake as unknown as WebContents,
    emit: (name: string, ...args: unknown[]) => handlers.get(name)?.(...args),
    fake,
    targetId,
    widget,
  };
}

/** A media request to the guest, settled once it is answered. */
function request(
  contents: WebContents,
  details: Parameters<typeof handleMediaRequest>[1],
) {
  return new Promise<boolean>((resolve) => {
    handleMediaRequest(contents, details, resolve);
  });
}

/** What the preload of one frame reports, the page's own unless another is named, and which of its requests it says are answered. */
function report(
  contents: WebContents,
  kinds: string,
  frame?: Frame,
  answered = "",
) {
  mocks.ipc.get(PAGE_CAPTURE_CHANNEL)?.(
    { sender: contents, senderFrame: frame ?? contents.mainFrame },
    kinds,
    answered,
  );
}

const captureOf = (targetId: BrowserTargetId) =>
  listCaptures().find((each) => each.targetId === targetId);

describe("a frame's microphone and camera", () => {
  beforeEach(() => {
    mocks.sites = {
      [PAGE]: { audio: "allow", video: "allow" },
      [WIDGET]: { audio: "allow", video: "allow" },
    };
    listenForPageCapture();
  });

  it("counts what a frame was let have as in use, with no report from the page", async () => {
    const { contents, emit, targetId } = guest();

    expect(
      await request(contents, {
        isMainFrame: false,
        mediaTypes: ["audio"],
        securityOrigin: `${WIDGET}/`,
      }),
    ).toBe(true);

    expect(isCapturing(contents)).toBe(true);
    expect(anyPageCapturing()).toBe(true);
    expect(captureOf(targetId)).toMatchObject({
      pausable: false,
      using: { audio: true, video: false },
    });
    emit("did-navigate", {}, `${PAGE}/left`);
  });

  it("counts what the main frame was let have as in use until its preload reports on it", async () => {
    const { contents, emit, targetId } = guest();

    await request(contents, {
      isMainFrame: true,
      mediaTypes: ["audio", "video"],
      securityOrigin: `${PAGE}/`,
    });

    expect(captureOf(targetId)).toMatchObject({
      pausable: false,
      using: { audio: true, video: true },
    });
    report(contents, "audio,video", undefined, "audio,video");
    expect(captureOf(targetId)).toMatchObject({
      pausable: true,
      using: { audio: true, video: true },
    });
    report(contents, "");
    expect(isCapturing(contents)).toBe(false);
    emit("did-navigate", {}, `${PAGE}/left`);
  });

  it("keeps a request its preload never answered in use, and stops it by loading the page again", async () => {
    const { contents, emit, fake, targetId } = guest();
    const ask = {
      isMainFrame: true,
      mediaTypes: ["audio" as const],
      securityOrigin: `${PAGE}/`,
    };
    await request(contents, ask);
    await request(contents, ask);
    report(contents, "audio", undefined, "audio");
    report(contents, "");

    expect(isCapturing(contents)).toBe(true);
    stopCapture(targetId);

    expect(fake.reload).toHaveBeenCalledOnce();
    expect(isCapturing(contents)).toBe(false);
    emit("did-navigate", {}, `${PAGE}/left`);
  });

  it("keeps a frame's devices in use when the main frame reports its own tracks ended", async () => {
    const { contents, emit, targetId } = guest();
    await request(contents, {
      isMainFrame: true,
      mediaTypes: ["video"],
      securityOrigin: `${PAGE}/`,
    });
    await request(contents, {
      mediaTypes: ["audio"],
      securityOrigin: `${PAGE}/`,
    });
    report(contents, "video", undefined, "video");
    expect(captureOf(targetId)?.using).toEqual({ audio: true, video: true });

    report(contents, "");

    expect(captureOf(targetId)?.using).toEqual({ audio: true, video: false });
    expect(isCapturing(contents)).toBe(true);
    emit("did-navigate", {}, `${PAGE}/left`);
  });

  it("clears a frame's devices when the tab loads another document", async () => {
    const { contents, emit, targetId } = guest();
    await request(contents, {
      isMainFrame: false,
      mediaTypes: ["audio"],
      securityOrigin: `${WIDGET}/`,
    });

    emit("did-navigate", {}, `${PAGE}/next`);

    expect(isCapturing(contents)).toBe(false);
    expect(anyPageCapturing()).toBe(false);
    expect(captureOf(targetId)).toBeUndefined();
  });

  it("forgets a guest's devices when it is destroyed", async () => {
    const { contents, emit } = guest();
    await request(contents, {
      isMainFrame: false,
      mediaTypes: ["audio"],
      securityOrigin: `${WIDGET}/`,
    });

    emit("destroyed");

    expect(isCapturing(contents)).toBe(false);
    expect(anyPageCapturing()).toBe(false);
  });

  it("stops a frame's capture by loading the page again, and does not pause it", async () => {
    const { contents, fake, targetId } = guest();
    await request(contents, {
      isMainFrame: false,
      mediaTypes: ["audio"],
      securityOrigin: `${WIDGET}/`,
    });

    pauseCapture(targetId, true);
    expect(captureOf(targetId)?.paused).toBe(false);
    expect(fake.send).not.toHaveBeenCalledWith(
      expect.stringContaining("pause"),
      true,
    );

    stopCapture(targetId);

    expect(fake.reload).toHaveBeenCalledOnce();
    expect(isCapturing(contents)).toBe(false);
  });

  it("stops a main frame's capture through its preload, with no reload", async () => {
    const { contents, emit, fake, targetId } = guest();
    await request(contents, {
      isMainFrame: true,
      mediaTypes: ["audio"],
      securityOrigin: `${PAGE}/`,
    });
    report(contents, "audio", undefined, "audio");

    stopCapture(targetId);

    expect(fake.send).toHaveBeenCalledWith(PAGE_CAPTURE_STOP_CHANNEL);
    expect(fake.reload).not.toHaveBeenCalled();
    emit("did-navigate", {}, `${PAGE}/left`);
  });

  it("counts a frame's devices once the person answers its ask", async () => {
    mocks.sites = {};
    const { contents, emit, targetId } = guest();
    const answered = request(contents, {
      isMainFrame: false,
      mediaTypes: ["audio"],
      securityOrigin: `${WIDGET}/`,
    });
    expect(captureOf(targetId)?.ask).toEqual({ audio: true, video: false });
    expect(isCapturing(contents)).toBe(false);

    answerAsk(targetId, { answer: "once", devices: {} });

    expect(await answered).toBe(true);
    expect(isCapturing(contents)).toBe(true);
    emit("did-navigate", {}, `${PAGE}/left`);
  });

  it("refuses a frame no person just clicked in, and counts nothing", async () => {
    mocks.sites = {};
    const { contents, targetId } = guest();
    mocks.records.set(contents.id, {
      entry: { shown: true, targetId },
      role: "webview",
      userInputAt: 0,
    });

    expect(
      await request(contents, {
        isMainFrame: false,
        mediaTypes: ["audio"],
        securityOrigin: `${WIDGET}/`,
      }),
    ).toBe(false);

    expect(isCapturing(contents)).toBe(false);
  });
});

describe("a page sharing a screen", () => {
  beforeEach(() => {
    mocks.sites = {};
    listenForPageCapture();
  });

  it("ignores a share reported by a page never let ask to share", () => {
    const { contents, targetId } = guest();

    report(contents, "screen");

    expect(isCapturing(contents)).toBe(false);
    expect(captureOf(targetId)).toBeUndefined();
  });

  it("counts a share once the page was let ask, apart from its devices", () => {
    const { contents, emit, targetId } = guest();
    letAskToShareScreen(contents, PAGE);

    report(contents, "window");

    expect(isCapturing(contents)).toBe(true);
    expect(anyPageCapturing()).toBe(true);
    expect(captureOf(targetId)).toMatchObject({
      sharing: "window",
      using: { audio: false, video: false },
    });

    report(contents, "");
    expect(isCapturing(contents)).toBe(false);
    emit("did-navigate", {}, `${PAGE}/left`);
  });

  it("stops only the share through the preload, and forgets the ask", () => {
    const { contents, fake, targetId } = guest();
    letAskToShareScreen(contents, PAGE);
    report(contents, "screen");

    stopScreenShare(targetId);

    expect(fake.send).toHaveBeenCalledWith(PAGE_CAPTURE_STOP_CHANNEL, "screen");
    report(contents, "");
    report(contents, "screen");
    expect(isCapturing(contents)).toBe(false);
  });

  it("forgets the share and the ask on a new document", () => {
    const { contents, emit } = guest();
    letAskToShareScreen(contents, PAGE);
    report(contents, "screen");

    emit("did-navigate", {}, `${PAGE}/next`);

    expect(isCapturing(contents)).toBe(false);
    report(contents, "screen");
    expect(isCapturing(contents)).toBe(false);
  });
});

describe("a frame from another site sharing a screen", () => {
  beforeEach(() => {
    mocks.sites = {};
    listenForPageCapture();
  });

  it("counts the frame's share once its own origin was let ask", () => {
    const { contents, widget } = guest();

    letAskToShareScreen(contents, PAGE);
    report(contents, "screen", widget);
    expect(isCapturing(contents)).toBe(false);

    letAskToShareScreen(contents, WIDGET);
    report(contents, "screen", widget);
    expect(isCapturing(contents)).toBe(true);
  });

  it("keeps the frame's share when the page reports nothing of its own", () => {
    const { contents, emit, widget } = guest();
    letAskToShareScreen(contents, WIDGET);
    report(contents, "screen", widget);

    report(contents, "");

    expect(isCapturing(contents)).toBe(true);
    emit("did-navigate", {}, `${PAGE}/left`);
  });

  it("stops the share in the frame", () => {
    const { contents, targetId, widget } = guest();
    letAskToShareScreen(contents, WIDGET);
    report(contents, "screen", widget);

    stopScreenShare(targetId);

    expect(widget.send).toHaveBeenCalledWith(
      PAGE_CAPTURE_STOP_CHANNEL,
      "screen",
    );
  });
});

describe("a frame from another site refused the camera", () => {
  beforeEach(() => {
    mocks.sites = {};
    listenForPageCapture();
  });

  it("is let have it from the omnibar, through the reload that asks again", async () => {
    const { contents, emit, fake, targetId, widget } = guest();
    // No click in the tab, so the frame's ask is refused with a mark.
    mocks.records.set(contents.id, {
      entry: { shown: true, targetId },
      role: "webview",
      userInputAt: 0,
    });
    const asked = {
      isMainFrame: false,
      mediaTypes: ["video" as const],
      securityOrigin: `${WIDGET}/`,
    };
    expect(await request(contents, asked)).toBe(false);
    expect(captureOf(targetId)?.refused).toEqual({ audio: false, video: true });

    allowCapture(targetId);
    expect(fake.reload).toHaveBeenCalled();
    emit("did-navigate", {}, `${PAGE}/room`);

    expect(await request(contents, asked)).toBe(true);
    expect(widget.send).toHaveBeenCalledWith(
      PAGE_CAPTURE_DEVICES_CHANNEL,
      expect.any(String),
    );
    expect(fake.send).not.toHaveBeenCalledWith(
      PAGE_CAPTURE_DEVICES_CHANNEL,
      expect.any(String),
    );
    emit("did-navigate", {}, `${PAGE}/left`);
  });
});
