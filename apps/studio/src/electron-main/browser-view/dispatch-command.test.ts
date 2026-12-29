import type {
  AbsolutePath,
  BrowserTargetId,
} from "@instrument-org/workspace/electron";
import type { WebContents } from "electron";

import {
  CdpCommandTimeoutError,
  cdpMethodsHandled,
  browserTargetOf,
  StoreId,
} from "@instrument-org/workspace/electron";
import { runInNewContext } from "node:vm";
import { noop } from "radashi";
import { afterEach, describe, expect, it, type Mock, vi } from "vitest";

import { MAIN_OVERRIDES, MAIN_REFUSALS, sendCommand } from "./dispatch-command";
import { type BrowserEntry, createEntry } from "./entry";
import { isAgentKey } from "./agent-input";
import { noteFrameSession } from "./keyboard-without-focus";
import {
  clearGuestSurface,
  getDesiredGuestSurfaces,
  recordEffectiveGuestSurface,
  setRasterBudget,
} from "./guest-surface";
import { log } from "./log";
import { noteAgentLeaving } from "./page-dialogs";

const noteRefusedPicker = vi.hoisted(() => vi.fn());
vi.mock("./agent-pickers", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./agent-pickers")>()),
  noteRefusedPicker,
}));

vi.mock("./page-dialogs", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./page-dialogs")>()),
  noteAgentLeaving: vi.fn(),
}));

// The agent's pointer reads the app's zoom, which is kept in the workspace.
vi.mock("@/electron-main/stores/workspace/window-state", () => ({
  getAppZoom: () => 1,
}));

const TARGET_ID = browserTargetOf(StoreId.newTabId());
const OTHER_TARGET_ID = browserTargetOf(StoreId.newTabId());
const HOST_ID = 7;

interface FakeDebugger {
  isAttached: () => boolean;
  sendCommand: ReturnType<typeof vi.fn>;
}

interface FakeWebContents {
  capturePage?: ReturnType<typeof vi.fn>;
  debugger: FakeDebugger;
  executeJavaScript: Mock<(code: string) => Promise<unknown>>;
  executeJavaScriptInIsolatedWorld: ReturnType<typeof vi.fn>;
  getZoomFactor: () => number;
  hostWebContents?: {
    capturePage: ReturnType<typeof vi.fn>;
    executeJavaScript: Mock<(code: string) => Promise<unknown>>;
    isDestroyed: () => boolean;
  };
  isDestroyed: () => boolean;
  isOffscreen: () => boolean;
  printToPDF?: ReturnType<typeof vi.fn>;
}

const isRenderingProbe = (code: string) =>
  code.includes("resolve(true)") && code.includes("requestAnimationFrame");

function makeEntry({
  attached = true,
  capturePage,
  destroyed = false,
  hostCapturePage,
  pageAnswer = true,
  pageZoom = 1,
  printToPDF,
  rendering = true,
  sendCommand: wcSendCommand = vi.fn(),
  targetId = TARGET_ID,
  webContents = true,
}: {
  attached?: boolean;
  capturePage?: ReturnType<typeof vi.fn>;
  destroyed?: boolean;
  hostCapturePage?: ReturnType<typeof vi.fn>;
  /** What the page answers any script but the rendering probe. */
  pageAnswer?: unknown;
  pageZoom?: number;
  printToPDF?: ReturnType<typeof vi.fn>;
  rendering?: boolean | Promise<unknown>;
  sendCommand?: ReturnType<typeof vi.fn>;
  targetId?: BrowserTargetId;
  webContents?: boolean;
} = {}): BrowserEntry {
  const wc: FakeWebContents | null = webContents
    ? {
        capturePage,
        debugger: {
          isAttached: () => attached,
          sendCommand: wcSendCommand,
        },
        executeJavaScript: vi.fn((code: string) => {
          const answer = isRenderingProbe(code) ? rendering : pageAnswer;
          return answer instanceof Promise ? answer : Promise.resolve(answer);
        }),
        // Nothing in the isolated world (the agent's pointer) answers.
        executeJavaScriptInIsolatedWorld: vi.fn().mockResolvedValue(undefined),
        getZoomFactor: () => pageZoom,
        hostWebContents: {
          capturePage: hostCapturePage ?? vi.fn().mockResolvedValue(undefined),
          executeJavaScript: vi.fn().mockResolvedValue(undefined),
          isDestroyed: () => false,
        },
        isDestroyed: () => destroyed,
        isOffscreen: () => false,
        printToPDF,
      }
    : null;
  const entry = createEntry({
    hostId: HOST_ID,
    partitionDir: "/tmp/partition" as AbsolutePath,
    targetId,
  });
  // Cast to the WebContents type while exposing only the surface sendCommand
  // actually touches (entry.webContents).
  entry.webContents = wc as unknown as null | WebContents;
  return entry;
}

type SendCommandOptions = Parameters<typeof sendCommand>[0];

type Defaulted = "describeHost" | "ensureDebuggerAttached" | "targetId";

/**
 * `sendCommand` to `TARGET_ID`, with a host described as nothing, and a
 * debugger taken as attached, for the cases that do not exercise those.
 */
function dispatch(
  options: Omit<SendCommandOptions, Defaulted> &
    Partial<Pick<SendCommandOptions, Defaulted>>,
) {
  return sendCommand({
    describeHost: () => Promise.resolve(""),
    ensureDebuggerAttached: noop,
    targetId: TARGET_ID,
    ...options,
  });
}

describe("sendCommand", () => {
  it("throws when target is not registered", async () => {
    const entries = new Map<BrowserTargetId, BrowserEntry>();
    await expect(
      dispatch({
        entries,
        method: "Page.enable",
        params: undefined,
        targetId: "missing/x" as BrowserTargetId,
      }),
    ).rejects.toThrow("Browser target not found: missing/x");
  });

  // A page's beforeunload does not hold up a navigation the agent asked for;
  // agent-browser's `back` and `forward` go through the history entry.
  it.each([
    ["Page.navigate", true],
    ["Page.navigateToHistoryEntry", true],
    ["Page.getNavigationHistory", false],
  ])("notes the agent leaving the page for %s: %s", async (method, leaves) => {
    vi.mocked(noteAgentLeaving).mockClear();
    const entries = new Map([[TARGET_ID, makeEntry()]]);

    await dispatch({ byAgent: true, entries, method, params: {} });

    expect(vi.mocked(noteAgentLeaving).mock.calls.length > 0).toBe(leaves);
  });

  it("acknowledges Page.screencastFrameAck locally without hitting the debugger", async () => {
    const wcSendCommand = vi.fn();
    const entry = makeEntry({ sendCommand: wcSendCommand });
    const entries = new Map([[TARGET_ID, entry]]);

    const result = await dispatch({
      entries,
      method: "Page.screencastFrameAck",
      params: undefined,
    });

    expect(result).toEqual({});
    expect(wcSendCommand).not.toHaveBeenCalled();
  });

  it("delegates Browser.setDownloadBehavior to applyDownloadBehavior", async () => {
    const entry = makeEntry();
    const entries = new Map([[TARGET_ID, entry]]);

    await dispatch({
      entries,
      method: "Browser.setDownloadBehavior",
      params: { behavior: "allowAndName", downloadPath: "/tmp/dl" },
    });

    expect(entry.authorizedDownloadPath).toBe("/tmp/dl");

    await dispatch({
      entries,
      method: "Browser.setDownloadBehavior",
      params: { behavior: "allowAndName", downloadPath: "dl" },
    });

    expect(entry.authorizedDownloadPath).toBeNull();
  });

  it("routes Page.printToPDF through the native printToPDF API", async () => {
    const printToPDF = vi.fn().mockResolvedValue(Buffer.from("PDF_DATA"));
    const entry = makeEntry({ printToPDF });
    const entries = new Map([[TARGET_ID, entry]]);

    const result = await dispatch({
      entries,
      method: "Page.printToPDF",
      // What agent-browser's CLI sends on every print.
      params: {
        landscape: true,
        preferCSSPageSize: false,
        printBackground: false,
      },
    });

    expect(printToPDF).toHaveBeenCalledWith({
      generateDocumentOutline: true,
      generateTaggedPDF: true,
      landscape: true,
      preferCSSPageSize: true,
      printBackground: false,
    });
    expect(result).toEqual({
      data: Buffer.from("PDF_DATA").toString("base64"),
    });
  });

  it("passes unknown methods through to webContents.debugger.sendCommand", async () => {
    const wcSendCommand = vi.fn().mockResolvedValue({ frameId: "F" });
    const entry = makeEntry({ sendCommand: wcSendCommand });
    const entries = new Map([[TARGET_ID, entry]]);

    const result = await dispatch({
      entries,
      method: "Page.navigate",
      params: { url: "https://example.com" },
    });

    expect(wcSendCommand).toHaveBeenCalledWith("Page.navigate", {
      url: "https://example.com",
    });
    expect(result).toEqual({ frameId: "F" });
  });

  it("rethrows pass-through errors from the debugger", async () => {
    const wcSendCommand = vi.fn().mockRejectedValue(new Error("CDP boom"));
    const entry = makeEntry({ sendCommand: wcSendCommand });
    const entries = new Map([[TARGET_ID, entry]]);

    await expect(
      dispatch({
        entries,
        method: "Page.navigate",
        params: { url: "https://example.com" },
      }),
    ).rejects.toThrow("CDP boom");
  });

  describe("command timeout", () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    it("gives Page.navigate 20s before rejecting with a typed timeout", async () => {
      vi.useFakeTimers();
      const entry = makeEntry({
        sendCommand: vi.fn().mockReturnValue(new Promise(noop)),
      });
      const sent = dispatch({
        entries: new Map([[TARGET_ID, entry]]),
        method: "Page.navigate",
        params: { url: "https://example.com" },
      });
      const settled = vi.fn();
      void sent.then(settled, settled);

      await vi.advanceTimersByTimeAsync(5000);
      expect(settled).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(15_000);
      await expect(sent).rejects.toBeInstanceOf(CdpCommandTimeoutError);
      await expect(sent).rejects.toMatchObject({ method: "Page.navigate" });
    });

    describe("a script that outlasts its command", () => {
      const SCRIPT = {
        awaitPromise: true,
        expression: "scanOrders()",
        returnByValue: true,
      };

      /**
       * A guest whose debugger holds the script's answer until `finish` is
       * called, and answers the check of whether the page still runs scripts
       * unless the page is `blocked`.
       */
      function scriptedGuest({ blocked = false } = {}) {
        const block = (now: boolean) => {
          blocked = now;
        };
        let finish: (answer: unknown) => void = noop;
        const answer = new Promise((resolve) => {
          finish = resolve;
        });
        const wcSendCommand = vi.fn(
          (_method: string, params: { expression?: string }) =>
            params.expression === SCRIPT.expression
              ? answer
              : blocked
                ? new Promise(noop)
                : Promise.resolve({ result: { type: "number", value: 1 } }),
        );
        const entries = new Map([
          [TARGET_ID, makeEntry({ sendCommand: wcSendCommand })],
          [OTHER_TARGET_ID, makeEntry({ sendCommand: wcSendCommand })],
        ]);
        const evaluate = (expression: string, targetId = TARGET_ID) => {
          const sent = dispatch({
            entries,
            method: "Runtime.evaluate",
            params: { ...SCRIPT, expression },
            targetId,
          });
          // Read later; a rejection in between is not unhandled.
          sent.catch(noop);
          return sent;
        };
        return { block, evaluate, finish, wcSendCommand };
      }

      const failureOf = (sent: Promise<unknown>) =>
        sent.then(
          () => {
            throw new Error("the command answered");
          },
          (error: unknown) => error as Error,
        );

      it("says the script is still running when the page answers, and keeps it for the next command", async () => {
        vi.useFakeTimers();
        const { evaluate, finish, wcSendCommand } = scriptedGuest();

        const first = evaluate(SCRIPT.expression);
        await vi.advanceTimersByTimeAsync(20_000);
        const failure = await failureOf(first);

        expect(failure).not.toBeInstanceOf(CdpCommandTimeoutError);
        expect(failure.message).toMatch(
          /^The script was still running after 20s\. The page is responsive/,
        );
        const id = /\[running script: (\w+)\]/.exec(failure.message)?.[1];

        // The next command waits on the same script rather than running it
        // again, and says how long the script has run in all.
        const second = evaluate(`__instrumentRunningScript("${id}")`);
        await vi.advanceTimersByTimeAsync(20_000);
        expect((await failureOf(second)).message).toContain(
          `still running after 40s`,
        );

        const third = evaluate(`__instrumentRunningScript("${id}")`);
        await vi.advanceTimersByTimeAsync(5000);
        const answer = { result: { type: "object", value: { pages: 90 } } };
        finish(answer);
        await expect(third).resolves.toBe(answer);

        expect(
          wcSendCommand.mock.calls.filter(
            ([, params]) => params.expression === SCRIPT.expression,
          ),
        ).toHaveLength(1);
        expect(
          wcSendCommand.mock.calls.some(([, params]) =>
            params.expression?.includes("__instrumentRunningScript"),
          ),
        ).toBe(false);

        // Its answer is delivered once.
        await expect(
          evaluate(`__instrumentRunningScript("${id}")`),
        ).rejects.toThrow("That script's answer is no longer kept");
      });

      it("keeps waiting on a kept script whose page misses one check, and fails it after two in a row", async () => {
        vi.useFakeTimers();
        const guest = scriptedGuest();

        const first = guest.evaluate(SCRIPT.expression);
        await vi.advanceTimersByTimeAsync(20_000);
        const id = /\[running script: (\w+)\]/.exec(
          (await failureOf(first)).message,
        )?.[1];
        const ask = async () => {
          const sent = guest.evaluate(`__instrumentRunningScript("${id}")`);
          await vi.advanceTimersByTimeAsync(21_000);
          return await failureOf(sent);
        };

        // The page is in a long task of its own when the check lands.
        guest.block(true);
        expect((await ask()).message).toContain("still running after 41s");

        // Answering again clears the miss.
        guest.block(false);
        expect((await ask()).message).toContain("still running after 61s");
        guest.block(true);
        expect((await ask()).message).toContain("[running script:");

        const failure = await ask();
        expect(failure).toBeInstanceOf(CdpCommandTimeoutError);
        expect(failure.message).toContain("The browser tab is not responding");
      });

      it("fails as a tab that is not responding when the page answers nothing", async () => {
        vi.useFakeTimers();
        const { evaluate } = scriptedGuest({ blocked: true });

        const sent = evaluate(SCRIPT.expression);
        const settled = vi.fn();
        void sent.then(settled, settled);
        await vi.advanceTimersByTimeAsync(20_000);
        expect(settled).not.toHaveBeenCalled();

        await vi.advanceTimersByTimeAsync(1000);
        const failure = await failureOf(sent);
        expect(failure).toBeInstanceOf(CdpCommandTimeoutError);
        expect(failure.message).toContain("The browser tab is not responding");
      });

      it("fails a script that does not await as a tab that is not responding", async () => {
        vi.useFakeTimers();
        const entries = new Map([
          [
            TARGET_ID,
            makeEntry({
              sendCommand: vi.fn().mockReturnValue(new Promise(noop)),
            }),
          ],
        ]);
        const sent = dispatch({
          entries,
          method: "Runtime.evaluate",
          params: { expression: "while (true) {}", returnByValue: true },
        });
        sent.catch(noop);

        await vi.advanceTimersByTimeAsync(20_000);
        expect(await failureOf(sent)).toBeInstanceOf(CdpCommandTimeoutError);
      });

      it("refuses to wait on a script another tab runs", async () => {
        vi.useFakeTimers();
        const { evaluate, finish } = scriptedGuest();

        const first = evaluate(SCRIPT.expression);
        await vi.advanceTimersByTimeAsync(20_000);
        const id = /\[running script: (\w+)\]/.exec(
          (await failureOf(first)).message,
        )?.[1];

        await expect(
          evaluate(`__instrumentRunningScript("${id}")`, OTHER_TARGET_ID),
        ).rejects.toThrow("it runs in another tab");

        // Its own tab still gets the answer.
        const asked = evaluate(`__instrumentRunningScript("${id}")`);
        finish("done");
        await expect(asked).resolves.toBe("done");
      });

      it("refuses to wait on a script it does not keep", async () => {
        const { evaluate, wcSendCommand } = scriptedGuest();

        await expect(
          evaluate('__instrumentRunningScript("aaaaaaaa")'),
        ).rejects.toThrow("That script's answer is no longer kept");
        expect(wcSendCommand).not.toHaveBeenCalled();
      });
    });

    it("clears the timer once the command answers", async () => {
      vi.useFakeTimers();
      const entry = makeEntry({
        sendCommand: vi.fn().mockResolvedValue({ frameId: "F" }),
      });

      // Main's own page load: an agent's would start the pointer's own
      // check for whether the agent is still at work.
      await dispatch({
        byAgent: false,
        entries: new Map([[TARGET_ID, entry]]),
        method: "Page.navigate",
        params: { url: "https://example.com" },
      });

      expect(vi.getTimerCount()).toBe(0);
    });

    it("fails input as timed out when the guest never answers the rendering probe", async () => {
      vi.useFakeTimers();
      const wcSendCommand = vi.fn();
      const entry = makeEntry({
        rendering: new Promise(noop),
        sendCommand: wcSendCommand,
      });
      const sent = dispatch({
        entries: new Map([[TARGET_ID, entry]]),
        method: "Input.dispatchKeyEvent",
        params: { type: "keyDown" },
      });
      const settled = sent.catch((error: unknown) => error);

      await vi.advanceTimersByTimeAsync(1000);
      expect(await settled).toBeInstanceOf(CdpCommandTimeoutError);
      expect(wcSendCommand).not.toHaveBeenCalled();
    });

    it("answers a scroll when the guest never answers the settling probe", async () => {
      vi.useFakeTimers();
      const entry = makeEntry({
        pageAnswer: new Promise(noop),
        sendCommand: vi.fn().mockResolvedValue({ model: { content: [] } }),
      });
      const sent = dispatch({
        entries: new Map([[TARGET_ID, entry]]),
        method: "DOM.scrollIntoViewIfNeeded",
        params: { nodeId: 1 },
      });

      await vi.advanceTimersByTimeAsync(1000);
      await expect(sent).resolves.toEqual({ model: { content: [] } });
    });
  });

  it("throws when webContents is unavailable for a pass-through method", async () => {
    const entry = makeEntry({ webContents: false });
    const entries = new Map([[TARGET_ID, entry]]);

    await expect(
      dispatch({
        entries,
        method: "Page.navigate",
        params: undefined,
      }),
    ).rejects.toThrow("webContents unavailable");
  });

  describe("Page.captureScreenshot viewport", () => {
    afterEach(() => {
      vi.useRealTimers();
      vi.restoreAllMocks();
    });

    function fakeImage() {
      return {
        isEmpty: () => false,
        toJPEG: (quality: number) => Buffer.from(`JPEG:${quality}`),
        toPNG: () => Buffer.from("PNG"),
      };
    }

    it("serves a viewport capture from capturePage instead of the debugger", async () => {
      const capturePage = vi.fn().mockResolvedValue(fakeImage());
      const wcSendCommand = vi.fn();
      const entry = makeEntry({ capturePage, sendCommand: wcSendCommand });
      const entries = new Map([[TARGET_ID, entry]]);

      const result = await dispatch({
        entries,
        method: "Page.captureScreenshot",
        params: { format: "png" },
      });

      expect(capturePage).toHaveBeenCalledWith();
      expect(wcSendCommand).not.toHaveBeenCalled();
      expect(result).toEqual({ data: Buffer.from("PNG").toString("base64") });
    });

    it("defaults to PNG when no format is requested", async () => {
      const capturePage = vi.fn().mockResolvedValue(fakeImage());
      const entry = makeEntry({ capturePage });
      const entries = new Map([[TARGET_ID, entry]]);

      const result = await dispatch({
        entries,
        method: "Page.captureScreenshot",
        params: {},
      });

      expect(result).toEqual({ data: Buffer.from("PNG").toString("base64") });
    });

    it("encodes as JPEG with the requested quality when requested", async () => {
      const capturePage = vi.fn().mockResolvedValue(fakeImage());
      const entry = makeEntry({ capturePage });
      const entries = new Map([[TARGET_ID, entry]]);

      const result = await dispatch({
        entries,
        method: "Page.captureScreenshot",
        params: { format: "jpeg", quality: 42 },
      });

      expect(result).toEqual({
        data: Buffer.from("JPEG:42").toString("base64"),
      });
    });

    // A page navigated to while the window is covered has no frame until the
    // window itself draws; until then its capture fails at once.
    it("makes the window draw so a guest with no frame yet can be captured", async () => {
      const hostCapturePage = vi.fn().mockResolvedValue(fakeImage());
      const capturePage = vi
        .fn()
        .mockImplementation(() =>
          hostCapturePage.mock.calls.length > 0
            ? Promise.resolve(fakeImage())
            : Promise.reject(new Error("UnknownVizError")),
        );
      const entry = makeEntry({ capturePage, hostCapturePage });
      const entries = new Map([[TARGET_ID, entry]]);

      const result = await dispatch({
        entries,
        method: "Page.captureScreenshot",
        params: {},
      });

      expect(hostCapturePage).toHaveBeenCalledWith(
        { height: 1, width: 1, x: 0, y: 0 },
        { stayHidden: true },
      );
      expect(result).toEqual({ data: Buffer.from("PNG").toString("base64") });
    });

    it("names the covered window when a capture never gets a frame, and logs it", async () => {
      vi.useFakeTimers();
      const capturePage = vi.fn().mockReturnValue(new Promise(noop));
      const errorSpy = vi.spyOn(log, "error").mockImplementation(noop);
      const entry = makeEntry({ capturePage });
      const entries = new Map([[TARGET_ID, entry]]);

      const pending = dispatch({
        entries,
        method: "Page.captureScreenshot",
        params: {},
      });
      const failure = pending.catch((error: unknown) => error);
      await vi.advanceTimersByTimeAsync(5000);
      expect(String(await failure)).toContain(
        "most likely because the Instrument window is covered",
      );
      expect(errorSpy).toHaveBeenCalledWith(
        expect.stringContaining("method=Page.captureScreenshot"),
      );
    });

    it("throws fast on an empty frame rather than falling back to the debugger", async () => {
      const capturePage = vi.fn().mockResolvedValue({
        isEmpty: () => true,
        toJPEG: () => Buffer.from(""),
        toPNG: () => Buffer.from(""),
      });
      const wcSendCommand = vi.fn();
      const entry = makeEntry({ capturePage, sendCommand: wcSendCommand });
      const entries = new Map([[TARGET_ID, entry]]);

      await expect(
        dispatch({
          entries,
          method: "Page.captureScreenshot",
          params: {},
        }),
      ).rejects.toThrow("empty frame");
      expect(wcSendCommand).not.toHaveBeenCalled();
    });
  });

  describe("Page.captureScreenshot beyond the viewport", () => {
    const METRICS = {
      cssContentSize: { height: 4836, width: 1280, x: 0, y: 0 },
      cssLayoutViewport: {
        clientHeight: 800,
        clientWidth: 1280,
        pageX: 0,
        pageY: 0,
      },
    };

    /** A debugger that answers the page's layout metrics and any capture. */
    function debuggerWith(metrics: unknown) {
      return vi.fn((method: string) =>
        Promise.resolve(
          method === "Page.getLayoutMetrics" ? metrics : { data: "ELEMENT" },
        ),
      );
    }

    // agent-browser sends an element and `--full` alike with
    // captureBeyondViewport and a clip in document coordinates.
    it.each([
      ["in view", { height: 90, scale: 1, width: 240, x: 40, y: 119.875 }],
      [
        "below the fold",
        { height: 80, scale: 1, width: 300, x: 20, y: 2869.875 },
      ],
    ])("sends an element %s to the debugger as asked", async (_, clip) => {
      const capturePage = vi.fn();
      const wcSendCommand = debuggerWith(METRICS);
      const entry = makeEntry({ capturePage, sendCommand: wcSendCommand });
      const params = { captureBeyondViewport: true, clip, format: "png" };

      const result = await dispatch({
        entries: new Map([[TARGET_ID, entry]]),
        method: "Page.captureScreenshot",
        params,
      });

      expect(result).toEqual({ data: "ELEMENT" });
      expect(wcSendCommand.mock.calls).toEqual([
        ["Page.getLayoutMetrics", {}],
        ["Page.captureScreenshot", params],
      ]);
      expect(capturePage).not.toHaveBeenCalled();
    });

    it.each([
      [
        "a clip of the whole document",
        { height: 800, scale: 1, width: 1280, x: 0, y: 0 },
      ],
      ["no clip, which is the whole document", undefined],
    ])("captures a page one viewport tall from %s", async (_, clip) => {
      const wcSendCommand = debuggerWith({
        ...METRICS,
        cssContentSize: { height: 800, width: 1280, x: 0, y: 0 },
      });
      const entry = makeEntry({ sendCommand: wcSendCommand });

      const result = await dispatch({
        entries: new Map([[TARGET_ID, entry]]),
        method: "Page.captureScreenshot",
        params: { captureBeyondViewport: true, clip, format: "png" },
      });

      expect(result).toEqual({ data: "ELEMENT" });
      expect(wcSendCommand.mock.calls).toEqual([
        ["Page.getLayoutMetrics", {}],
        [
          "Page.captureScreenshot",
          {
            captureBeyondViewport: true,
            clip: { height: 800, scale: 1, width: 1280, x: 0, y: 0 },
            format: "png",
          },
        ],
      ]);
    });

    it("takes a whole page taller than the viewport a viewport at a time", async () => {
      const wcSendCommand = debuggerWith(METRICS);
      const entry = makeEntry({ sendCommand: wcSendCommand });

      // The pieces here are no images, so joining them fails; what is asked
      // of the debugger before that is what this reads.
      await dispatch({
        entries: new Map([[TARGET_ID, entry]]),
        method: "Page.captureScreenshot",
        params: {
          captureBeyondViewport: true,
          clip: { height: 4836, scale: 1, width: 1280, x: 0, y: 0 },
        },
      }).catch(() => undefined);

      expect(wcSendCommand.mock.calls.slice(0, 2)).toEqual([
        ["Page.getLayoutMetrics", {}],
        [
          "Page.captureScreenshot",
          {
            captureBeyondViewport: true,
            clip: { height: 800, scale: 1, width: 1280, x: 0, y: 0 },
            format: "png",
          },
        ],
      ]);
    });

    it("sends an element of a zoomed page where its zoom draws it", async () => {
      // A page at half zoom measures itself and its elements at twice the
      // px the debugger captures in.
      const wcSendCommand = debuggerWith({
        ...METRICS,
        cssLayoutViewport: { clientHeight: 1600, clientWidth: 2560 },
      });
      const entry = makeEntry({ pageZoom: 0.5, sendCommand: wcSendCommand });

      await dispatch({
        entries: new Map([[TARGET_ID, entry]]),
        method: "Page.captureScreenshot",
        params: {
          captureBeyondViewport: true,
          clip: { height: 300, scale: 1, width: 500, x: 100, y: 1900 },
          format: "png",
        },
      });

      expect(wcSendCommand.mock.calls[1]).toEqual([
        "Page.captureScreenshot",
        {
          captureBeyondViewport: true,
          clip: { height: 150, scale: 1, width: 250, x: 50, y: 950 },
          format: "png",
        },
      ]);
    });

    it("refuses when the page reports no layout", async () => {
      const capturePage = vi.fn();
      const wcSendCommand = debuggerWith({});
      const entry = makeEntry({ capturePage, sendCommand: wcSendCommand });

      await expect(
        dispatch({
          entries: new Map([[TARGET_ID, entry]]),
          method: "Page.captureScreenshot",
          params: {
            captureBeyondViewport: true,
            clip: { height: 90, scale: 1, width: 240, x: 40, y: 120 },
          },
        }),
      ).rejects.toThrow(
        "The page did not report its size, so nothing beyond the viewport could be captured. Capture the viewport with `agent-browser screenshot`, or export the page with `agent-browser pdf <path>`.",
      );
      expect(capturePage).not.toHaveBeenCalled();
      expect(wcSendCommand).not.toHaveBeenCalledWith(
        "Page.captureScreenshot",
        expect.anything(),
      );
    });
  });

  describe("Browser.getWindowForTarget", () => {
    afterEach(() => {
      clearGuestSurface(TARGET_ID);
    });

    it("reports the size the guest is actually laid out at", async () => {
      recordEffectiveGuestSurface({
        size: { height: 910, width: 1300 },
        targetId: TARGET_ID,
      });
      const entries = new Map([[TARGET_ID, makeEntry({})]]);

      const result = (await dispatch({
        entries,
        method: "Browser.getWindowForTarget",
        params: {},
      })) as { bounds: { height: number; width: number } };

      // A constant here goes stale the moment an agent asks for a viewport or
      // the window shrinks under one, and this is the only channel that answers
      // agent-browser's window probe.
      expect(result.bounds).toMatchObject({ height: 910, width: 1300 });
    });

    it("falls back to the default before the renderer has reported", async () => {
      const entries = new Map([[TARGET_ID, makeEntry({})]]);

      const result = (await dispatch({
        entries,
        method: "Browser.getWindowForTarget",
        params: {},
      })) as { bounds: { height: number; width: number } };

      expect(result.bounds).toMatchObject({ height: 800, width: 1280 });
    });
  });

  describe("Emulation.setDeviceMetricsOverride", () => {
    // The renderer owns the budget and reports it; a unit test has to stand in
    // for that. 1440x1265 is a window whose budget is 1872x1644.
    const setBudget = () => {
      setRasterBudget(HOST_ID, { height: 1644, width: 1872 });
    };

    afterEach(() => {
      clearGuestSurface(TARGET_ID);
    });

    it("goes by the budget of the guest's own window, not another's", async () => {
      setBudget();
      // A smaller window reporting after this one, such as a spare starting.
      setRasterBudget(HOST_ID + 1, { height: 400, width: 400 });
      await expect(
        dispatch({
          entries: new Map([[TARGET_ID, makeEntry()]]),
          method: "Emulation.setDeviceMetricsOverride",
          params: {
            deviceScaleFactor: 0,
            height: 1000,
            mobile: false,
            width: 1600,
          },
        }),
      ).resolves.toEqual({});
    });

    it("records a size within the budget without touching the debugger", async () => {
      setBudget();
      const wcSendCommand = vi.fn();
      const entries = new Map([
        [TARGET_ID, makeEntry({ sendCommand: wcSendCommand })],
      ]);

      await expect(
        dispatch({
          entries,
          method: "Emulation.setDeviceMetricsOverride",
          params: {
            deviceScaleFactor: 0,
            height: 1000,
            mobile: false,
            width: 1600,
          },
        }),
      ).resolves.toEqual({});

      // The guest is resized by the renderer, so nothing is emulated here.
      expect(wcSendCommand).not.toHaveBeenCalled();
      expect(getDesiredGuestSurfaces()).toEqual([
        [TARGET_ID, { height: 1000, width: 1600 }],
      ]);
    });

    it("refuses a size past the budget, naming the maximum, and records nothing", async () => {
      setBudget();
      const wcSendCommand = vi.fn();
      const entries = new Map([
        [TARGET_ID, makeEntry({ sendCommand: wcSendCommand })],
      ]);

      await expect(
        dispatch({
          entries,
          method: "Emulation.setDeviceMetricsOverride",
          params: {
            deviceScaleFactor: 0,
            height: 8000,
            mobile: false,
            width: 1920,
          },
        }),
      ).rejects.toThrow(/1872x1644/);

      // Refused rather than clamped: a clamped guest would report the size it
      // was asked for and its captures would disagree with it.
      expect(getDesiredGuestSurfaces()).toEqual([]);
      expect(wcSendCommand).not.toHaveBeenCalled();
    });

    it.each([
      { expected: "accepts", shown: true },
      { expected: "refuses", shown: false },
    ])(
      "$expected a height past the budget at 54% zoom when shown is $shown",
      async ({ shown }) => {
        setBudget();
        const entry = makeEntry({ pageZoom: 0.54 });
        entry.shown = shown;
        const asked = dispatch({
          entries: new Map([[TARGET_ID, entry]]),
          method: "Emulation.setDeviceMetricsOverride",
          // 1700 tall is past 1644 at full size, and 918 drawn at 54%.
          params: {
            deviceScaleFactor: 0,
            height: 1700,
            mobile: false,
            width: 1024,
          },
        });
        if (shown) {
          await expect(asked).resolves.toEqual({});
        } else {
          await expect(asked).rejects.toThrow(/1872x1644/);
        }
      },
    );

    it("names the most a shown page can ask for at its zoom", async () => {
      setBudget();
      const entry = makeEntry({ pageZoom: 0.5 });
      entry.shown = true;
      await expect(
        dispatch({
          entries: new Map([[TARGET_ID, entry]]),
          method: "Emulation.setDeviceMetricsOverride",
          params: {
            deviceScaleFactor: 0,
            height: 4000,
            mobile: false,
            width: 1024,
          },
        }),
      ).rejects.toThrow(/3744x3288/);
    });

    it("clears the recorded size without touching the debugger", async () => {
      setBudget();
      const wcSendCommand = vi.fn();
      const entries = new Map([
        [TARGET_ID, makeEntry({ sendCommand: wcSendCommand })],
      ]);
      const call = (
        method: Parameters<typeof sendCommand>[0]["method"],
        params?: unknown,
      ) =>
        dispatch({
          entries,
          method,
          params,
        });

      await call("Emulation.setDeviceMetricsOverride", {
        deviceScaleFactor: 0,
        height: 1000,
        mobile: false,
        width: 1600,
      });
      await expect(
        call("Emulation.clearDeviceMetricsOverride"),
      ).resolves.toEqual({});

      expect(getDesiredGuestSurfaces()).toEqual([]);
      expect(wcSendCommand).not.toHaveBeenCalled();
    });
  });

  describe("screencast", () => {
    it("returns {} for Page.startScreencast and {} for Page.stopScreencast", async () => {
      vi.useFakeTimers();
      try {
        const entry = makeEntry();
        // capturePage is required by startScreencast's setInterval body.
        // It's never observed in this assertion but must exist.
        Object.assign(entry.webContents ?? {}, {
          capturePage: vi.fn().mockResolvedValue({
            toJPEG: () => Buffer.from(""),
            toPNG: () => Buffer.from(""),
          }),
        });
        const entries = new Map([[TARGET_ID, entry]]);

        const startResult = await dispatch({
          entries,
          method: "Page.startScreencast",
          params: {
            format: "jpeg",
            maxHeight: 720,
            maxWidth: 1280,
            quality: 80,
          },
        });
        expect(startResult).toEqual({});
        expect(entry.screencastInterval).not.toBeNull();
        expect(entry.screencastSessionId).toBe(1);

        const stopResult = await dispatch({
          entries,
          method: "Page.stopScreencast",
          params: undefined,
        });
        expect(stopResult).toEqual({});
        expect(entry.screencastInterval).toBeNull();
      } finally {
        vi.useRealTimers();
      }
    });
  });

  describe("a press or tap on a dropdown", () => {
    const press = [
      "Input.dispatchMouseEvent",
      { button: "left", clickCount: 1, type: "mousePressed", x: 5, y: 40 },
    ] as const;
    const tap = [
      "Input.dispatchTouchEvent",
      { touchPoints: [{ x: 5, y: 40 }], type: "touchStart" },
    ] as const;

    it.each([
      { byAgent: true, label: "an agent's press", sends: press, told: 1 },
      { byAgent: true, label: "an agent's tap", sends: tap, told: 1 },
      { byAgent: false, label: "any other press", sends: press, told: 0 },
    ])(
      "is kept from opening its menu for $label, in the frame it goes to",
      async ({ byAgent, sends: [method, params], told }) => {
        noteRefusedPicker.mockClear();
        const asked: unknown[][] = [];
        const answers: Record<string, unknown> = {
          "DOM.getNodeForLocation": { backendNodeId: 7 },
          "DOM.resolveNode": { object: { objectId: "dropdown" } },
          "Page.getLayoutMetrics": {
            cssLayoutViewport: { pageX: 0, pageY: 700 },
          },
          "Runtime.callFunctionOn": { result: { value: "menu" } },
        };
        const entry = makeEntry({
          sendCommand: vi.fn((...call: unknown[]) => {
            asked.push(call);
            return Promise.resolve(answers[String(call[0])] ?? {});
          }),
        });

        await dispatch({
          byAgent,
          entries: new Map([[TARGET_ID, entry]]),
          frameSession: "frame-1",
          method,
          params,
        });

        // Looked up by its place in the document, ahead of the press.
        const steps = asked.map(([name]) => name);
        expect(
          asked.filter(([name]) => name === "DOM.getNodeForLocation"),
        ).toEqual(
          told ? [["DOM.getNodeForLocation", { x: 5, y: 740 }, "frame-1"]] : [],
        );
        expect(steps.indexOf("Runtime.callFunctionOn")).toBeLessThan(
          steps.indexOf(method),
        );
        expect(noteRefusedPicker.mock.calls).toEqual(
          told ? [[entry, "menu"]] : [],
        );
      },
    );
  });

  // agent-browser measures an element's content quads, checks what their
  // center would hit, and presses it several commands later. A page that
  // moves in between would take the press on whatever is at the point by
  // then.
  describe("a press on an element that moved", () => {
    const quads = (y: number) => ({
      quads: [[0, y, 10, y, 10, y + 10, 0, y + 10]],
    });
    const click = { button: "left", clickCount: 1, x: 5, y: 398 };

    /**
     * A guest that answers each `DOM.getContentQuads` with the next of
     * `answers`, and names `underPointer` as the element at any point asked
     * about.
     */
    function guestMeasuring(answers: unknown[], underPointer?: string) {
      const wcSendCommand = vi.fn().mockImplementation((method: string) => {
        if (method === "Runtime.evaluate") {
          return Promise.resolve({ result: { objectId: underPointer } });
        }
        if (method !== "DOM.getContentQuads") {
          return Promise.resolve({});
        }
        const answer = answers.shift();
        return answer === "detached"
          ? Promise.reject(new Error("Node is detached from document"))
          : Promise.resolve(answer);
      });
      const entries = new Map([
        [TARGET_ID, makeEntry({ sendCommand: wcSendCommand })],
      ]);
      const sent = (method: string) =>
        wcSendCommand.mock.calls.filter(([m]) => m === method);
      return {
        measurements: () => sent("DOM.getContentQuads"),
        presses: () =>
          sent("Input.dispatchMouseEvent").filter(
            ([, params]) =>
              (params as { type: string }).type === "mousePressed",
          ),
        send: (method: string, params: unknown, frameSession?: string) =>
          dispatch({ entries, frameSession, method, params }),
        sent,
      };
    }

    // The element was measured at quads(393), whose center is 5,398; each
    // case lists what measuring it again before the press answers.
    it.each([
      { label: "sends an unmoved press as it came", remeasure: quads(393) },
      {
        label: "refuses a press when the element moved",
        refusal: /element moved after it was measured.*Click it again/,
        remeasure: quads(356),
      },
      {
        label: "refuses a press when the element is gone",
        refusal: /can no longer be found.*Take a snapshot/,
        remeasure: "detached",
      },
      {
        label: "refuses a press when the element has no box left",
        refusal: /can no longer be found.*Take a snapshot/,
        remeasure: { quads: [] },
      },
    ])("$label", async ({ refusal, remeasure }) => {
      const { presses, send } = guestMeasuring([quads(393), remeasure]);

      await send("DOM.getContentQuads", { backendNodeId: 7 });
      const press = send("Input.dispatchMouseEvent", {
        ...click,
        type: "mousePressed",
      });

      if (refusal) {
        await expect(press).rejects.toThrow(refusal);
        expect(presses()).toEqual([]);
        return;
      }
      await press;
      expect(presses()).toEqual([
        ["Input.dispatchMouseEvent", { ...click, type: "mousePressed" }],
      ]);
    });

    it("takes the largest piece of a link that wraps as the point measured", async () => {
      // A link from 508 to 643 on one line and 264 to 339 on the next.
      // agent-browser presses the center of the longer piece, rounded.
      const wrapped = (dy: number) => ({
        quads: [
          [508, 242 + dy, 643, 242 + dy, 643, 261 + dy, 508, 261 + dy],
          [264, 268 + dy, 339, 268 + dy, 339, 287 + dy, 264, 287 + dy],
        ],
      });
      const { presses, send } = guestMeasuring([wrapped(0), wrapped(-36)]);

      await send("DOM.getContentQuads", { backendNodeId: 7 });
      await expect(
        send("Input.dispatchMouseEvent", {
          ...click,
          type: "mousePressed",
          x: 576,
          y: 252,
        }),
      ).rejects.toThrow(/element moved after it was measured/);
      expect(presses()).toEqual([]);
    });

    it("sends a press aimed somewhere else without measuring again", async () => {
      const answers = [quads(393), quads(356)];
      const { presses, send } = guestMeasuring(answers);

      await send("DOM.getContentQuads", { backendNodeId: 7 });
      await send("Input.dispatchMouseEvent", {
        ...click,
        type: "mousePressed",
        x: 200,
        y: 40,
      });

      expect(answers).toHaveLength(1);
      expect(presses()).toHaveLength(1);
    });

    it("checks only the first press of a double click", async () => {
      const answers = [quads(393), quads(393), quads(356)];
      const { presses, send } = guestMeasuring(answers);

      await send("DOM.getContentQuads", { backendNodeId: 7 });
      for (const clickCount of [1, 2]) {
        for (const type of ["mousePressed", "mouseReleased"]) {
          await send("Input.dispatchMouseEvent", {
            ...click,
            clickCount,
            type,
          });
        }
      }

      expect(answers).toHaveLength(1);
      expect(presses()).toHaveLength(2);
    });

    it("measures after the agent's pointer has shown the press, with nothing asked of the page between that and the press", async () => {
      // The page moves the element while it draws the pointer's press.
      let y = 393;
      let movesAt: number | undefined = 356;
      const asked: string[] = [];
      const wcSendCommand = vi.fn().mockImplementation((method: string) => {
        asked.push(method);
        return Promise.resolve(
          method === "DOM.getContentQuads" ? quads(y) : {},
        );
      });
      const entry = makeEntry({ sendCommand: wcSendCommand });
      const entries = new Map([[TARGET_ID, entry]]);
      const send = (method: string, params: unknown) =>
        dispatch({ byAgent: true, entries, method, params });
      await send("DOM.getContentQuads", { backendNodeId: 7 });
      asked.length = 0;
      const page = entry.webContents;
      if (!page) {
        throw new Error("the entry has no page");
      }
      vi.spyOn(page, "executeJavaScriptInIsolatedWorld").mockImplementation(
        () => {
          asked.push("pointer");
          y = movesAt ?? y;
          return Promise.resolve(undefined);
        },
      );

      await expect(
        send("Input.dispatchMouseEvent", { ...click, type: "mousePressed" }),
      ).rejects.toThrow(/element moved after it was measured/);
      expect(asked).toEqual([
        "Page.getLayoutMetrics",
        "pointer",
        "DOM.getContentQuads",
      ]);

      y = 393;
      movesAt = undefined;
      asked.length = 0;
      await send("DOM.getContentQuads", { backendNodeId: 7 });
      await send("Input.dispatchMouseEvent", {
        ...click,
        type: "mousePressed",
      });
      expect(asked).toEqual([
        "DOM.getContentQuads",
        "Page.getLayoutMetrics",
        "pointer",
        "DOM.getContentQuads",
        "Input.dispatchMouseEvent",
      ]);
    });

    it("holds the point pressed, which agent-browser rounds, to the element rather than the point measured", async () => {
      // Measured from 0.4 to 10.4 across, so its center is 5.4 and the press
      // comes at 5. Moved to start at 5.2, the element still has 5.4 on it
      // and no longer has 5.
      const across = (x: number) => ({
        quads: [[x, 393, x + 10, 393, x + 10, 403, x, 403]],
      });
      const { presses, send } = guestMeasuring([across(0.4), across(5.2)]);

      await send("DOM.getContentQuads", { backendNodeId: 7 });
      await expect(
        send("Input.dispatchMouseEvent", { ...click, type: "mousePressed" }),
      ).rejects.toThrow(/element moved after it was measured/);
      expect(presses()).toEqual([]);
    });

    // A click by selector or by `find` names no element to the debugger: the
    // pointer arriving at 5,398 is the first the host sees of it, and the
    // element there is the one measured.
    describe("that agent-browser measured in a script of its own", () => {
      const move = { type: "mouseMoved", x: 5, y: 398 };
      const press = { ...click, type: "mousePressed" };

      it.each([
        { label: "sends a press on an unmoved element", then: quads(393) },
        {
          label: "refuses a press when the element moved",
          refusal: /element moved after it was measured.*Click it again/,
          then: quads(364),
        },
        {
          label: "refuses a press when the element is gone",
          refusal: /can no longer be found.*Take a snapshot/,
          then: "detached",
        },
        {
          // A hover style that grows the element, or lifts it a little.
          label: "sends a press on an element that changed around the point",
          then: { quads: [[-2, 389, 12, 389, 12, 403, -2, 403]] },
        },
      ])("$label", async ({ refusal, then }) => {
        const { measurements, presses, send, sent } = guestMeasuring(
          [quads(393), then],
          "element-1",
        );

        await send("Input.dispatchMouseEvent", move);
        const pressed = send("Input.dispatchMouseEvent", press);

        if (refusal) {
          await expect(pressed).rejects.toThrow(refusal);
          expect(presses()).toEqual([]);
        } else {
          await pressed;
          expect(presses()).toEqual([["Input.dispatchMouseEvent", press]]);
        }
        expect(sent("Runtime.evaluate")).toEqual([
          [
            "Runtime.evaluate",
            expect.objectContaining({
              expression: "document.elementFromPoint(5, 398)",
            }),
          ],
        ]);
        expect(measurements()).toEqual([
          ["DOM.getContentQuads", { objectId: "element-1" }],
          ["DOM.getContentQuads", { objectId: "element-1" }],
        ]);
      });

      it("holds a press on an element's padding to the element staying where it was", async () => {
        // The pointer is at 5,398 and the content box starts below it.
        const { presses, send } = guestMeasuring(
          [quads(400), quads(401)],
          "element-1",
        );

        await send("Input.dispatchMouseEvent", move);
        await expect(send("Input.dispatchMouseEvent", press)).rejects.toThrow(
          /element moved after it was measured/,
        );
        expect(presses()).toEqual([]);
      });

      it("refuses a press on an element's content once the content has left the point, however little it moved", async () => {
        // The pointer is at 5,398, just inside content that starts at 397.8.
        const { presses, send } = guestMeasuring(
          [quads(397.8), quads(398.2)],
          "element-1",
        );

        await send("Input.dispatchMouseEvent", move);
        await expect(send("Input.dispatchMouseEvent", press)).rejects.toThrow(
          /element moved after it was measured/,
        );
        expect(presses()).toEqual([]);
      });

      it("takes the element under the pointer afresh each time the pointer arrives", async () => {
        // The page puts another button where the first was between two
        // arrivals at the same point, as a hover that swaps one for the
        // other does.
        const under = ["element-1", "element-2"];
        const wcSendCommand = vi
          .fn()
          .mockImplementation((method: string, params: unknown) => {
            if (method === "Runtime.evaluate") {
              return Promise.resolve({ result: { objectId: under.shift() } });
            }
            if (method !== "DOM.getContentQuads") {
              return Promise.resolve({});
            }
            return under.length === 0 &&
              (params as { objectId: string }).objectId === "element-1"
              ? Promise.reject(new Error("Node is detached from document"))
              : Promise.resolve(quads(393));
          });
        const entries = new Map([
          [TARGET_ID, makeEntry({ sendCommand: wcSendCommand })],
        ]);
        const send = (params: unknown) =>
          dispatch({ entries, method: "Input.dispatchMouseEvent", params });

        await send(move);
        await send(move);
        await send(press);

        expect(
          wcSendCommand.mock.calls.filter(
            ([method]) => method === "DOM.getContentQuads",
          ),
        ).toEqual([
          ["DOM.getContentQuads", { objectId: "element-1" }],
          ["DOM.getContentQuads", { objectId: "element-2" }],
          ["DOM.getContentQuads", { objectId: "element-2" }],
        ]);
      });

      it("checks a click by ref against the element agent-browser named", async () => {
        const { measurements, presses, send, sent } = guestMeasuring(
          [quads(393), quads(356)],
          "element-1",
        );

        await send("DOM.getContentQuads", { backendNodeId: 7 });
        await send("Input.dispatchMouseEvent", move);
        await expect(send("Input.dispatchMouseEvent", press)).rejects.toThrow(
          /element moved after it was measured/,
        );

        expect(sent("Runtime.evaluate")).toEqual([]);
        expect(measurements()).toEqual([
          ["DOM.getContentQuads", { backendNodeId: 7 }],
          ["DOM.getContentQuads", { backendNodeId: 7 }],
        ]);
        expect(presses()).toEqual([]);
      });

      it("checks a press in a frame of its own against the element in that frame", async () => {
        const { presses, send, sent } = guestMeasuring(
          [quads(393), quads(364)],
          "element-1",
        );

        await send("Input.dispatchMouseEvent", move, "frame-session-1");
        await expect(
          send("Input.dispatchMouseEvent", press, "frame-session-1"),
        ).rejects.toThrow(/element moved after it was measured/);

        expect(
          [...sent("Runtime.evaluate"), ...sent("DOM.getContentQuads")].map(
            ([, , session]) => session as unknown,
          ),
        ).toEqual(["frame-session-1", "frame-session-1", "frame-session-1"]);
        expect(presses()).toEqual([]);
      });

      it("sends a press in a frame of its own that stayed where it was", async () => {
        const { presses, send } = guestMeasuring(
          [quads(393), quads(393)],
          "element-1",
        );

        await send("Input.dispatchMouseEvent", move, "frame-session-1");
        await send("Input.dispatchMouseEvent", press, "frame-session-1");

        expect(presses()).toEqual([
          ["Input.dispatchMouseEvent", press, "frame-session-1"],
        ]);
      });

      it("sends a press where the pointer found no element", async () => {
        const answers = [quads(393)];
        const { presses, send } = guestMeasuring(answers);

        await send("Input.dispatchMouseEvent", move);
        await send("Input.dispatchMouseEvent", press);

        expect(answers).toHaveLength(1);
        expect(presses()).toHaveLength(1);
      });

      it("measures nothing again for a pointer that moves on without pressing", async () => {
        const answers = [quads(393), quads(100), quads(364)];
        const { presses, send } = guestMeasuring(answers, "element-1");

        // A hover at one point, the pointer sent to a second, a press at a third.
        await send("Input.dispatchMouseEvent", move);
        await send("Input.dispatchMouseEvent", { ...move, x: 60, y: 105 });
        await send("Input.dispatchMouseEvent", { ...press, x: 200, y: 40 });

        expect(answers).toHaveLength(1);
        expect(presses()).toHaveLength(1);
      });
    });

    // agent-browser's own click script waits in the page for the element to
    // hold still, so running it a second time would wait twice and could
    // scroll again.
    it.each([
      {
        method: "Runtime.evaluate",
        params: {
          awaitPromise: true,
          expression:
            "(async () => { el.scrollIntoView({ block: 'center' }); const blockerAt = 0; return { x, y }; })()",
        },
      },
      {
        method: "Runtime.callFunctionOn",
        params: {
          awaitPromise: true,
          functionDeclaration:
            "async function() { this.scrollIntoViewIfNeeded(true); return { x, y }; }",
          objectId: "1",
        },
      },
    ])("runs agent-browser's click script once, as $method", async (script) => {
      const wcSendCommand = vi
        .fn()
        .mockResolvedValue({ result: { value: { x: 1, y: 390 } } });
      const entry = makeEntry({ sendCommand: wcSendCommand });

      const result = await dispatch({
        entries: new Map([[TARGET_ID, entry]]),
        ...script,
      });

      expect(result).toEqual({ result: { value: { x: 1, y: 390 } } });
      expect(wcSendCommand).toHaveBeenCalledTimes(1);
    });
  });

  it("logs each press with what it hit and whether the user could see it", async () => {
    const info = vi.spyOn(log, "info").mockImplementation(noop);
    const entry = makeEntry({
      pageAnswer: Promise.resolve("hit=p#mwFw target=none visibility=visible"),
      sendCommand: vi.fn().mockResolvedValue({}),
    });

    await dispatch({
      describeHost: () => Promise.resolve("window=focused tab=shown"),
      entries: new Map([[TARGET_ID, entry]]),
      method: "Input.dispatchMouseEvent",
      params: { type: "mousePressed", x: 5, y: 398 },
    });

    expect(info).toHaveBeenCalledWith(
      expect.stringMatching(
        /^agent press targetId=\S+ at=5,398 hit=p#mwFw target=none visibility=visible window=focused tab=shown ack=\d+ms$/,
      ),
    );
    info.mockRestore();
  });

  // A page that is not rendering never acknowledges a press, so input to it
  // would hang until the timeout; it is refused up front with the reason.
  describe("not-rendering gate", () => {
    it.each([
      "Input.dispatchMouseEvent",
      "Input.dispatchKeyEvent",
      "Input.insertText",
      "Input.synthesizeTapGesture",
    ])("refuses %s while the page is not rendering", async (method) => {
      const wcSendCommand = vi.fn();
      const entry = makeEntry({ rendering: false, sendCommand: wcSendCommand });
      const entries = new Map([[TARGET_ID, entry]]);

      await expect(
        dispatch({
          entries,
          method,
          params: {},
        }),
      ).rejects.toThrow(/hidden, minimized, or covered by other windows/);

      expect(wcSendCommand).not.toHaveBeenCalled();
    });

    // A covered or minimized Studio window renders the guest again once it is
    // made to draw; the input goes through rather than being refused.
    it("delivers input once making the window draw gets the page rendering", async () => {
      const hostCapturePage = vi.fn().mockResolvedValue({});
      const wcSendCommand = vi.fn().mockResolvedValue({});
      const entry = makeEntry({ hostCapturePage, sendCommand: wcSendCommand });
      const wc = entry.webContents as unknown as {
        executeJavaScript: ReturnType<typeof vi.fn>;
      };
      wc.executeJavaScript = vi.fn().mockImplementation(
        (code: string) =>
          // A frame arrives a moment after the probe asks for one.
          new Promise((resolve) => {
            setTimeout(() => {
              resolve(
                isRenderingProbe(code)
                  ? hostCapturePage.mock.calls.length > 0
                  : true,
              );
            }, 0);
          }),
      );
      const entries = new Map([[TARGET_ID, entry]]);

      await dispatch({
        entries,
        method: "Input.dispatchMouseEvent",
        params: { type: "mouseMoved", x: 1, y: 1 },
      });

      expect(hostCapturePage).toHaveBeenCalledWith(
        { height: 1, width: 1, x: 0, y: 0 },
        { stayHidden: true },
      );
      expect(wcSendCommand).toHaveBeenCalledWith("Input.dispatchMouseEvent", {
        type: "mouseMoved",
        x: 1,
        y: 1,
      });
    });

    // Its timers run on time while each frame is late, as on a computer
    // drawing without its graphics card. Runs the page's scripts for real.
    it("delivers input to a page that is only slow to draw", async () => {
      vi.useFakeTimers();
      try {
        const wcSendCommand = vi.fn().mockResolvedValue({});
        const entry = makeEntry({ sendCommand: wcSendCommand });
        const wc = entry.webContents as unknown as {
          executeJavaScript: ReturnType<typeof vi.fn>;
        };
        wc.executeJavaScript = vi.fn((code: string) =>
          isRenderingProbe(code)
            ? runInNewContext(code, {
                performance,
                Promise,
                requestAnimationFrame: (frame: () => void) =>
                  setTimeout(frame, 700),
                setTimeout,
              })
            : Promise.resolve(true),
        );
        const sent = dispatch({
          entries: new Map([[TARGET_ID, entry]]),
          method: "Input.dispatchMouseEvent",
          params: { type: "mouseMoved", x: 1, y: 1 },
        });
        const settled = sent.then(
          () => "sent",
          (error: unknown) => String(error),
        );
        await vi.advanceTimersByTimeAsync(1500);
        expect(await settled).toBe("sent");
      } finally {
        vi.useRealTimers();
      }
    });

    it("still answers reads while the page is not rendering", async () => {
      const wcSendCommand = vi.fn().mockResolvedValue({ result: {} });
      const entry = makeEntry({ rendering: false, sendCommand: wcSendCommand });
      const entries = new Map([[TARGET_ID, entry]]);

      await dispatch({
        entries,
        method: "Runtime.evaluate",
        params: { expression: "1" },
      });

      expect(wcSendCommand).toHaveBeenCalled();
    });

    it("delivers input when the rendering probe fails", async () => {
      const wcSendCommand = vi.fn().mockResolvedValue({});
      const entry = makeEntry({
        rendering: Promise.reject(new Error("renderer gone")),
        sendCommand: wcSendCommand,
      });
      const entries = new Map([[TARGET_ID, entry]]);

      await dispatch({
        entries,
        method: "Input.dispatchMouseEvent",
        params: { type: "mouseMoved", x: 1, y: 1 },
      });

      expect(wcSendCommand).toHaveBeenCalled();
    });
  });
});

// On the page's own session a key goes to whatever holds the window's keyboard
// focus, the person's message box included, so typing is handed to the guest
// itself or refused, and no case here sends any on that session.
describe("typing without focus", () => {
  // A guest whose page answers the typing world's check with `armed` (or what `where` says), reports `seen`
  // input events for a commit, and the key's last event once it is handled.
  function makeTypedEntry({
    seen = 2,
    where = "armed",
  }: { seen?: number | Promise<unknown>; where?: string } = {}) {
    const wcSendCommand = vi.fn().mockResolvedValue({});
    const entry = makeEntry({ sendCommand: wcSendCommand });
    const insertText = vi.fn().mockResolvedValue(undefined);
    const sendInputEvent = vi.fn();
    Object.assign(entry.webContents!, {
      executeJavaScriptInIsolatedWorld: vi
        .fn()
        .mockImplementation((_world: number, [{ code }]: [{ code: string }]) =>
          code.includes(".seen()")
            ? seen instanceof Promise
              ? seen
              : Promise.resolve(seen)
            : Promise.resolve(code.includes(".handled()") ? "keypress" : where),
        ),
      insertText,
      sendInputEvent,
    });
    return {
      entries: new Map([[TARGET_ID, entry]]),
      insertText,
      sendInputEvent,
      wcSendCommand,
    };
  }

  it("commits text through the guest", async () => {
    const { entries, insertText, wcSendCommand } = makeTypedEntry();

    await expect(
      dispatch({
        entries,
        method: "Input.insertText",
        params: { text: "First.\n\nSecond." },
      }),
    ).resolves.toEqual({});

    expect(insertText).toHaveBeenCalledWith("First.\n\nSecond.");
    expect(wcSendCommand).not.toHaveBeenCalled();
  });

  it("hands a key to the guest's own widget", async () => {
    const { entries, sendInputEvent, wcSendCommand } = makeTypedEntry();

    await dispatch({
      entries,
      method: "Input.dispatchKeyEvent",
      params: { code: "Enter", key: "Enter", text: "\r", type: "keyDown" },
    });

    expect(sendInputEvent.mock.calls).toEqual([
      [{ keyCode: "Enter", modifiers: [], type: "keyDown" }],
      [{ keyCode: "\r", modifiers: [], type: "char" }],
    ]);
    expect(wcSendCommand).not.toHaveBeenCalled();
  });

  it.each([
    ["a bare chord", {}],
    ["a chord naming its command", { commands: ["selectAll"] }],
  ])("selects all on macOS, in the page, for %s", async (_, named) => {
    const originalPlatform = process.platform;
    Object.defineProperty(process, "platform", { value: "darwin" });
    try {
      const { entries, sendInputEvent, wcSendCommand } = makeTypedEntry();

      await dispatch({
        entries,
        method: "Input.dispatchKeyEvent",
        params: {
          code: "KeyA",
          key: "a",
          modifiers: 4,
          type: "keyDown",
          ...named,
        },
      });

      expect(sendInputEvent.mock.calls).toEqual([
        [{ keyCode: "a", modifiers: ["meta"], type: "keyDown" }],
      ]);
      const wc = entries.get(TARGET_ID)!
        .webContents as unknown as FakeWebContents;
      expect(wc.executeJavaScriptInIsolatedWorld).toHaveBeenCalledWith(
        expect.any(Number),
        [{ code: expect.stringMatching(/, "selectAll", (?:true|false)\)$/u) }],
      );
      expect(wcSendCommand).not.toHaveBeenCalled();
    } finally {
      Object.defineProperty(process, "platform", { value: originalPlatform });
    }
  });

  it("sends any other chord to the page", async () => {
    const { entries, sendInputEvent, wcSendCommand } = makeTypedEntry();

    await dispatch({
      entries,
      method: "Input.dispatchKeyEvent",
      params: { code: "Enter", key: "Enter", modifiers: 2, type: "keyDown" },
    });

    expect(sendInputEvent.mock.calls).toEqual([
      [{ keyCode: "Enter", modifiers: ["control"], type: "keyDown" }],
    ]);
    expect(wcSendCommand).not.toHaveBeenCalled();
  });

  it.each<[string, { seen?: number; where?: string }, string, object, RegExp]>([
    [
      "a cross-origin frame the page does not name",
      { where: "frame" },
      "Input.insertText",
      { text: "hello" },
      /embedded frame that could not be reached/,
    ],
    [
      "text with no field to go into",
      { where: "none" },
      "Input.insertText",
      { text: "hello" },
      /no text field in the page has focus/,
    ],
    [
      "a page too busy to say where typing lands",
      { where: "" },
      "Input.insertText",
      { text: "hello" },
      /the page did not answer/,
    ],
    [
      "a commit the page fired no input event for",
      { seen: 0 },
      "Input.insertText",
      { text: "hello" },
      /did not report taking the text/,
    ],
    [
      "a key with no name here",
      {},
      "Input.dispatchKeyEvent",
      { code: "MediaPlay", key: "MediaPlay", type: "keyDown" },
      /cannot send that key/,
    ],
    [
      "IME composition",
      {},
      "Input.imeSetComposition",
      { selectionEnd: 1, selectionStart: 1, text: "あ" },
      /cannot send that key/,
    ],
  ])("refuses %s", async (_, page, method, params, message) => {
    const { entries, insertText, sendInputEvent, wcSendCommand } =
      makeTypedEntry(page);
    vi.spyOn(log, "warn").mockImplementation(noop);

    await expect(dispatch({ entries, method, params })).rejects.toThrow(
      message,
    );

    expect(
      wcSendCommand.mock.calls.filter(([sent]) =>
        String(sent).startsWith("Input."),
      ),
    ).toEqual([]);
    expect(sendInputEvent).not.toHaveBeenCalled();
    expect(insertText).toHaveBeenCalledTimes(page.seen === 0 ? 1 : 0);
  });

  it("types a character beyond US layout, and sends nothing for its release", async () => {
    const { entries, sendInputEvent, wcSendCommand } = makeTypedEntry();
    const key = { code: "é", key: "é" };

    await dispatch({
      entries,
      method: "Input.dispatchKeyEvent",
      params: { ...key, type: "keyDown" },
    });
    await dispatch({
      entries,
      method: "Input.dispatchKeyEvent",
      params: { ...key, type: "keyUp" },
    });

    expect(sendInputEvent.mock.calls).toEqual([
      [{ keyCode: "é", modifiers: [], type: "char" }],
    ]);
    expect(wcSendCommand).not.toHaveBeenCalled();
  });

  it("says a key is the agent's only while it is being handed over", async () => {
    const { entries, sendInputEvent } = makeTypedEntry();
    const wc = entries.get(TARGET_ID)!.webContents!;
    const during: boolean[] = [];
    sendInputEvent.mockImplementation(() => {
      during.push(isAgentKey(wc));
    });

    await dispatch({
      entries,
      method: "Input.dispatchKeyEvent",
      params: { code: "Escape", key: "Escape", type: "keyDown" },
    });

    expect(during).toEqual([true]);
    expect(isAgentKey(wc)).toBe(false);
  });

  it("sends text once when the page does not say whether it fired an input event", async () => {
    const { entries, insertText, wcSendCommand } = makeTypedEntry({
      seen: Promise.reject(new Error("page busy")),
    });
    vi.spyOn(log, "info").mockImplementation(noop);

    await expect(
      dispatch({
        entries,
        method: "Input.insertText",
        params: { text: "hello" },
      }),
    ).resolves.toEqual({});

    expect(insertText).toHaveBeenCalledOnce();
    expect(wcSendCommand).not.toHaveBeenCalled();
  });

  // Same site, another origin: the frame is in the page's process, so it has
  // no session and what the guest is handed reaches it.
  it.each([
    ["in the page's process", true],
    ["the debugger has not attached yet", false],
  ])("types into a field in a frame %s: %s", async (_, inProcess) => {
    const { entries, insertText, wcSendCommand } = makeTypedEntry({
      where: "frame",
    });
    vi.spyOn(log, "warn").mockImplementation(noop);
    const CONTEXT = 7;
    wcSendCommand.mockImplementation(
      (method: string, params: { contextId?: number; expression?: string }) => {
        switch (method) {
          case "DOM.describeNode":
            return Promise.resolve({ node: { frameId: "FRAME-9" } });
          case "Page.createIsolatedWorld":
            return Promise.resolve({ executionContextId: CONTEXT });
          case "Page.getFrameTree":
            return Promise.resolve({
              frameTree: {
                childFrames: inProcess ? [{ frame: { id: "FRAME-9" } }] : [],
                frame: { id: "PAGE" },
              },
            });
          case "Runtime.evaluate":
            return Promise.resolve({
              result:
                params.contextId === undefined
                  ? { objectId: "owner" }
                  : params.expression?.includes(".seen()")
                    ? { value: 2 }
                    : params.expression?.startsWith("((mode")
                      ? { value: "armed" }
                      : { subtype: "null" },
            });
        }
        return Promise.resolve({});
      },
    );

    const typed = dispatch({
      entries,
      method: "Input.insertText",
      params: { text: "hello" },
    });
    if (inProcess) {
      await expect(typed).resolves.toEqual({});
    } else {
      await expect(typed).rejects.toThrow(/not ready to be typed into/);
    }

    expect(insertText.mock.calls).toEqual(inProcess ? [["hello"]] : []);
    expect(wcSendCommand).not.toHaveBeenCalledWith(
      "Input.insertText",
      expect.anything(),
    );
  });

  // The page's focus is on the frame's owner, and the frame's check answers
  // `inFrame` on its own session.
  function focusInFrameOfItsOwn(inFrame: string) {
    const made = makeTypedEntry({ where: "frame" });
    made.entries
      .get(TARGET_ID)!
      .frameSessions.set("FRAME-1", "frame-session-1");
    made.wcSendCommand.mockImplementation(
      (method: string, params: { expression?: string }, session?: string) => {
        switch (method) {
          case "DOM.describeNode":
            return Promise.resolve({ node: { frameId: "FRAME-1" } });
          case "Page.createIsolatedWorld":
            return Promise.resolve({ executionContextId: 7 });
          case "Page.getFrameTree":
            return Promise.resolve({
              frameTree: { frame: { id: session ? "FRAME-1" : "PAGE" } },
            });
          case "Runtime.evaluate":
            return Promise.resolve({
              result: !session
                ? { objectId: "owner" }
                : params.expression?.startsWith("((mode")
                  ? { value: inFrame }
                  : { subtype: "null" },
            });
        }
        return Promise.resolve({});
      },
    );
    const inputs = () =>
      made.wcSendCommand.mock.calls.filter(([method]) =>
        String(method).startsWith("Input."),
      );
    return { ...made, inputs };
  }

  it.each([
    [
      "Input.insertText",
      { text: "4242 4242 4242 4242" },
      { text: "4242 4242 4242 4242" },
    ],
    [
      "Input.dispatchKeyEvent",
      { code: "é", key: "é", type: "keyDown" },
      { code: "é", key: "é", text: "é", type: "keyDown" },
    ],
  ])(
    "sends %s for a field in a frame of its own on that frame's session",
    async (method, params, sent) => {
      const { entries, inputs } = focusInFrameOfItsOwn("armed");

      await dispatch({ entries, method, params });

      expect(inputs()).toEqual([[method, sent, "frame-session-1"]]);
    },
  );

  it("refuses text for a frame of its own with no field focused in it", async () => {
    const { entries, inputs } = focusInFrameOfItsOwn("none");
    vi.spyOn(log, "warn").mockImplementation(noop);

    await expect(
      dispatch({ entries, method: "Input.insertText", params: { text: "x" } }),
    ).rejects.toThrow(/no text field in the page has focus/);

    expect(inputs()).toEqual([]);
  });

  it("keeps the session of each frame the debugger attaches in a process of its own", () => {
    const entry = makeEntry();
    const attached = (sessionId: string, targetId: string, type: string) =>
      noteFrameSession(entry, "Target.attachedToTarget", {
        sessionId,
        targetInfo: { targetId, type },
      });

    attached("frame-session-1", "FRAME-1", "iframe");
    attached("worker-session", "WORKER-1", "worker");
    attached("frame-session-2", "FRAME-2", "iframe");
    noteFrameSession(entry, "Target.detachedFromTarget", {
      sessionId: "frame-session-1",
    });

    expect([...entry.frameSessions]).toEqual([["FRAME-2", "frame-session-2"]]);
  });

  it.each([
    ["sends a frame's keys on its own session", "frame-session-1", true],
    ["refuses keys on a session that is no frame's", "page-session", false],
  ])("%s", async (_, frameSession, isFrame) => {
    const { entries, wcSendCommand } = makeTypedEntry();
    entries.get(TARGET_ID)!.frameSessions.set("FRAME-1", "frame-session-1");
    vi.spyOn(log, "warn").mockImplementation(noop);

    const sent = dispatch({
      entries,
      frameSession,
      method: "Input.insertText",
      params: { text: "4242" },
    });
    if (isFrame) {
      await expect(sent).resolves.toEqual({});
    } else {
      await expect(sent).rejects.toThrow(/not ready to be typed into/);
    }

    expect(wcSendCommand.mock.calls).toEqual(
      isFrame
        ? [["Input.insertText", { text: "4242" }, "frame-session-1"]]
        : [],
    );
  });
});

describe("a frame in a process of its own", () => {
  const FRAME = "frame-session-1";
  const quads = (y: number) => ({
    quads: [[0, y, 10, y, 10, y + 10, 0, y + 10]],
  });

  it("sends the frame's command to the frame's session", async () => {
    const wcSendCommand = vi.fn().mockResolvedValue({ result: {} });
    const entry = makeEntry({ sendCommand: wcSendCommand });

    await dispatch({
      entries: new Map([[TARGET_ID, entry]]),
      frameSession: FRAME,
      method: "Accessibility.getFullAXTree",
      params: {},
    });

    expect(wcSendCommand).toHaveBeenCalledWith(
      "Accessibility.getFullAXTree",
      {},
      FRAME,
    );
  });

  it.each(cdpMethodsHandled("main", "override"))(
    "refuses %s, which main answers for the whole tab",
    async (method) => {
      const wcSendCommand = vi.fn().mockResolvedValue({});
      const entry = makeEntry({ sendCommand: wcSendCommand });

      await expect(
        dispatch({
          entries: new Map([[TARGET_ID, entry]]),
          frameSession: FRAME,
          method,
          params: {},
        }),
      ).rejects.toThrow(/works on the whole tab, not inside a frame/);
      expect(wcSendCommand).not.toHaveBeenCalled();
    },
  );

  // A press is checked against the last measurement only when both went to
  // the same frame, since each is in that frame's own coordinates.
  it.each([
    {
      label: "refuses a moved element's press in the frame that measured it",
      measuredIn: FRAME,
      refused: true,
    },
    {
      label: "sends a frame's press as it came after a measurement of the page",
      measuredIn: undefined,
      refused: false,
    },
  ])("$label", async ({ measuredIn, refused }) => {
    const answers: unknown[] = [quads(393), quads(356)];
    const wcSendCommand = vi
      .fn()
      .mockImplementation((method: string) =>
        Promise.resolve(
          method === "DOM.getContentQuads" ? answers.shift() : {},
        ),
      );
    const entry = makeEntry({ sendCommand: wcSendCommand });
    const entries = new Map([[TARGET_ID, entry]]);
    const send = (method: string, params: unknown, frameSession?: string) =>
      dispatch({
        entries,
        frameSession,
        method,
        params,
      });
    const click = { button: "left", clickCount: 1, x: 5, y: 398 };

    await send("DOM.getContentQuads", { backendNodeId: 7 }, measuredIn);
    const press = send(
      "Input.dispatchMouseEvent",
      { ...click, type: "mousePressed" },
      FRAME,
    );
    if (refused) {
      await expect(press).rejects.toThrow(/element moved/);
    } else {
      await press;
    }

    expect(
      wcSendCommand.mock.calls.filter(([m]) => m === "DOM.getContentQuads"),
    ).toEqual(
      measuredIn
        ? [0, 1].map(() => [
            "DOM.getContentQuads",
            { backendNodeId: 7 },
            measuredIn,
          ])
        : [["DOM.getContentQuads", { backendNodeId: 7 }]],
    );
    expect(
      wcSendCommand.mock.calls.filter(
        ([m]) => m === "Input.dispatchMouseEvent",
      ),
    ).toEqual(
      refused
        ? []
        : [
            [
              "Input.dispatchMouseEvent",
              { ...click, type: "mousePressed" },
              FRAME,
            ],
          ],
    );
  });
});

describe("the table of CDP methods", () => {
  it("lists exactly the commands main answers without the debugger", () => {
    expect(Object.keys(MAIN_OVERRIDES).toSorted()).toEqual(
      cdpMethodsHandled("main", "override").toSorted(),
    );
  });

  it("lists exactly the commands main refuses", () => {
    expect(Object.keys(MAIN_REFUSALS).toSorted()).toEqual(
      cdpMethodsHandled("main", "refuse").toSorted(),
    );
  });

  it.each([undefined, "frame-session-1"])(
    "refuses the commands that would freeze or blur a tab, with frame session %s",
    async (frameSession) => {
      const wcSendCommand = vi.fn().mockResolvedValue({});
      const entries = new Map([
        [TARGET_ID, makeEntry({ sendCommand: wcSendCommand })],
      ]);

      await expect(
        dispatch({
          entries,
          frameSession,
          method: "Page.setWebLifecycleState",
          params: { state: "frozen" },
        }),
      ).rejects.toThrow(/cannot be frozen/);
      await expect(
        dispatch({
          entries,
          frameSession,
          method: "Emulation.setFocusEmulationEnabled",
          params: { enabled: false },
        }),
      ).rejects.toThrow(/stays live/);
      expect(wcSendCommand).not.toHaveBeenCalled();
    },
  );

  it("warns once about a command it does not know, and still sends it on", async () => {
    const warn = vi.spyOn(log, "warn").mockImplementation(noop);
    const wcSendCommand = vi.fn().mockResolvedValue({ ok: true });
    const entry = makeEntry({ sendCommand: wcSendCommand });
    const entries = new Map([[TARGET_ID, entry]]);
    const send = () =>
      dispatch({
        entries,
        method: "Animation.enable",
        params: {},
      });

    await send();
    await send();

    expect(wcSendCommand).toHaveBeenCalledTimes(2);
    expect(
      warn.mock.calls.filter(([line]) =>
        String(line).includes("Animation.enable"),
      ),
    ).toHaveLength(1);
    warn.mockRestore();
  });
});
