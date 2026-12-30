import { afterEach, describe, expect, it, vi } from "vitest";

import { windowCamera } from "./window-camera";

/** A window one point wide on a 2x screen, with the pointer outside it, whose frame is two pixels each way. */
const shown = vi.hoisted(() => ({
  window: { getContentBounds: () => ({ height: 1, width: 1, x: 0, y: 0 }) },
}));
vi.mock("electron", () => ({
  BrowserWindow: { fromWebContents: () => shown.window },
  screen: { getCursorScreenPoint: () => ({ x: -1, y: -1 }) },
  webContents: { fromId: () => ({}) },
}));
vi.mock("../browser-view/capture-frame", () => ({
  captureFrame: () =>
    Promise.resolve({
      getScaleFactors: () => [2],
      getSize: () => ({ height: 1, width: 1 }),
      toBitmap: () => Buffer.alloc(16, 7),
    }),
}));
vi.mock("../lib/electron-logger", () => ({
  createScopedLogger: () => ({ info: vi.fn() }),
}));
vi.mock("./on-screen", () => ({
  isDrivenInstance: () => false,
  outOfSightOf: () => undefined,
}));

const guest = vi.hoisted(() => ({
  contents: undefined as unknown,
  documents: new Map<unknown, string>(),
}));
vi.mock("../browser-view/guest-registry", () => ({
  guests: {
    documentOf: (_id: number, of: unknown) => guest.documents.get(of),
    records: () =>
      [{ contents: guest.contents, entry: { targetId: "tab_page" } }].values(),
  },
}));

const FIELD = { height: 0.25, width: 0.5, x: 0.25, y: 0.5 };

type Frame = {
  executeJavaScript: ReturnType<typeof vi.fn>;
  framesInSubtree: Frame[];
  origin: string;
  parent: Frame | null;
  url: string;
};

/** A frame whose page-world script answers `answer`. */
function frame(origin: string, parent: Frame | null, answer?: unknown): Frame {
  const made: Frame = {
    executeJavaScript: vi.fn(() =>
      answer === undefined ? new Promise(() => {}) : Promise.resolve(answer),
    ),
    framesInSubtree: [],
    origin,
    parent,
    url: `${origin}/`,
  };
  guest.documents.set(made, made.url);
  return made;
}

/** A guest whose main frame has `children`, its isolated world answering `isolated`. */
function page(isolated: Promise<unknown>, children: (main: Frame) => Frame[]) {
  const main = frame("https://example.com", null, []);
  main.framesInSubtree = [main, ...children(main)];
  const inIsolatedWorld = vi.fn(() => isolated);
  guest.contents = {
    executeJavaScriptInIsolatedWorld: inIsolatedWorld,
    id: 1,
    isDestroyed: () => false,
    mainFrame: main,
  };
  return { inIsolatedWorld, main };
}

afterEach(() => {
  guest.documents.clear();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("windowCamera.frame", () => {
  it("gives the pixels of the frame capture named, once", async () => {
    const captured = await windowCamera.capture(1);
    expect(captured).toEqual({ frameId: expect.any(String) });
    expect(await windowCamera.frame(captured?.frameId ?? "")).toEqual({
      data: Buffer.alloc(16, 7),
      height: 2,
      scale: 2,
      width: 2,
    });
    expect(await windowCamera.frame(captured?.frameId ?? "")).toBe(undefined);
  });

  it("gives the frame of a window that has closed since", async () => {
    const captured = await windowCamera.capture(1);
    vi.spyOn(shown.window, "getContentBounds").mockImplementation(() => {
      throw new TypeError("Object has been destroyed");
    });
    expect(await windowCamera.frame(captured?.frameId ?? "")).toMatchObject({
      scale: 2,
      width: 2,
    });
  });

  it("lets go of a frame never given", async () => {
    vi.useFakeTimers();
    const captured = await windowCamera.capture(1);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(await windowCamera.frame(captured?.frameId ?? "")).toBe(undefined);
  });
});

describe("windowCamera.pageShows", () => {
  it("reads the main frame and its own origin's frames in a world apart from the page", async () => {
    const { inIsolatedWorld, main } = page(Promise.resolve([FIELD]), (top) => {
      const own = frame("https://example.com", top, []);
      return [own, frame("https://example.com", own, [])];
    });
    expect(await windowCamera.pageShows("tab_page")).toEqual({
      documents: [
        "https://example.com/",
        "https://example.com/",
        "https://example.com/",
      ],
      fields: [FIELD],
      hasFrameField: false,
    });
    expect(inIsolatedWorld).toHaveBeenCalledOnce();
    for (const each of main.framesInSubtree) {
      expect(each.executeJavaScript).not.toHaveBeenCalled();
    }
  });

  it("asks a frame of another origin, and one inside it, in their own", async () => {
    let inner: Frame | undefined;
    page(Promise.resolve([]), (top) => {
      const other = frame("https://ads.example", top, []);
      inner = frame("https://example.com", other, [FIELD]);
      return [other, inner];
    });
    expect(await windowCamera.pageShows("tab_page")).toMatchObject({
      hasFrameField: true,
    });
    expect(inner?.executeJavaScript).toHaveBeenCalledOnce();
  });

  it("asks a frame of an opaque origin in its own, even under a page of one", async () => {
    page(Promise.resolve([]), (top) => {
      top.origin = "null";
      return [frame("null", top, [FIELD])];
    });
    expect(await windowCamera.pageShows("tab_page")).toMatchObject({
      hasFrameField: true,
    });
  });

  it("counts a frame of another origin that never answers as one with a field", async () => {
    vi.useFakeTimers();
    page(Promise.resolve([]), (top) => [frame("https://ads.example", top)]);
    const shows = windowCamera.pageShows("tab_page");
    await vi.advanceTimersByTimeAsync(1000);
    expect(await shows).toMatchObject({ hasFrameField: true });
  });

  it.each([
    ["never answers", () => new Promise(() => {})],
    ["answers out of shape", () => Promise.resolve([{ x: "0" }])],
    ["throws", () => Promise.reject(new Error("gone"))],
  ])("can't tell what a page shows whose main frame %s", async (_, answer) => {
    vi.useFakeTimers();
    page(answer(), () => []);
    const shows = windowCamera.pageShows("tab_page");
    await vi.advanceTimersByTimeAsync(1000);
    expect(await shows).toBeUndefined();
  });
});
