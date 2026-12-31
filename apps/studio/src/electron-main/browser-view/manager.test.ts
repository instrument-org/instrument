import { browserPartition } from "@/shared/browser";
import { fileUrlOf } from "@/shared/file-url";
import { pathAfterMove } from "@/shared/window/host-path";
import { DocumentChangedError } from "@instrument-org/workspace/browser";
import {
  type AbsolutePath,
  type BrowserTargetId,
  browserTargetOf,
  ChatIdSchema,
  StoreId,
} from "@instrument-org/workspace/schemas";
import { BrowserWindow, type HandlerDetails, type WebContents } from "electron";
import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { withResolvers } from "radashi";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from "vitest";

import { movePopupTab, registerExtensionTab } from "./extensions";
import { checkWheel } from "./wheel-check";
import {
  getBrowserViewManager,
  type PopupPlace,
  SESSION_STORAGE_READ_MS,
} from "./manager";
import { askBeforeClosingPage, closingPageMayAskToLeave } from "./page-dialogs";
import { guests } from "./guest-registry";
import {
  notePageOpening,
  notePageSession,
  openingOfPage,
  sessionOfPage,
} from "./page-sessions";
import { SPARE_DELAY_MS } from "./spare-guests";
import { TAB_SESSION_STORAGE_FILE } from "./tab-session-storage";
import { sendingAgentKeys } from "./agent-input";
import { lastAgentWork } from "./agent-work";
import {
  agentDownloadsFolderNamed,
  notePageFollowedLink,
  notePersonUsedTab,
} from "./workspace-browser";
import { workspaceBrowserDir } from "@/electron-main/lib/get-workspace-folder";
import { publisher } from "@/electron-main/rpc/publisher";
import { PAGE_SCRIPT_OPEN_CHANNEL } from "@/shared/browser-guest-channels";
import { keptOpenerOfTab } from "@/electron-main/stores/workspace/kept-state";
import { openTabGuest } from "@/electron-main/stores/workspace/tab-guests";
import { TargetClosedError } from "./entry";

/** Where each view stands, by its page. */
const viewBounds = vi.hoisted(() => new Map<unknown, unknown>());
/** What has the keyboard, as Electron says it; a view gives it up as it hides. */
const keyboard = vi.hoisted((): { in: unknown } => ({ in: null }));
/** The window of each host that has one, by the host's id. */
const windowsOfHosts = vi.hoisted(() => new Map<number, unknown>());
vi.mock("electron", () => ({
  app: { getApplicationNameForProtocol: () => "Another App" },
  BrowserWindow: {
    fromWebContents: ({ id }: { id: number }) => windowsOfHosts.get(id) ?? null,
  },
  WebContentsView: class {
    readonly webContents: unknown;
    constructor(options: { webContents: unknown }) {
      this.webContents = options.webContents;
    }
    getBounds() {
      return viewBounds.get(this.webContents);
    }
    getVisible() {
      return true;
    }
    setBounds(bounds: object) {
      viewBounds.set(this.webContents, bounds);
    }
    setVisible(visible: boolean) {
      if (!visible && keyboard.in === this.webContents) {
        keyboard.in = null;
      }
    }
  },
  webContents: { getFocusedWebContents: () => keyboard.in },
}));
vi.mock("./page-dialogs", () => ({
  answerAgentDialog: () => ({}),
  askBeforeClosingPage: vi.fn(() => Promise.resolve(true)),
  // The page's own close, which settles as the guest goes.
  closePageAfterAsking: (guest: WebContents) =>
    new Promise<void>((resolve) => {
      guest.once("destroyed", () => {
        resolve();
      });
      guest.close({ waitForBeforeUnload: true });
    }),
  guardPageLeaving: vi.fn(),
  isDebuggerDialogEvent: () => false,
  noteAgentLeaving: vi.fn(),
  pageDialogs: {},
  closingPageMayAskToLeave: vi.fn(() => Promise.resolve(false)),
  servePageDialogs: vi.fn(),
  takePageDialogs: vi.fn(),
}));
// What the in-app browser tells the workspace, which none here has started.
vi.mock(import("./workspace-browser"), async (importOriginal) => ({
  ...(await importOriginal()),
  // The downloads folder of the chat whose session last acted in each tab.
  agentDownloadsFolderNamed: vi.fn(() => undefined),
  notePageFollowedLink: vi.fn(),
  notePersonUsedTab: vi.fn(),
}));
// Which chat's agent opened each tab, as the tabs are kept.
vi.mock(
  import("@/electron-main/stores/workspace/kept-state"),
  async (importOriginal) => ({
    ...(await importOriginal()),
    keptOpenerOfTab: vi.fn(() => undefined),
  }),
);
vi.mock("./page-guides", () => ({ serveGuides: vi.fn() }));
vi.mock("./guide-window", () => ({ guideWindow: {} }));
vi.mock("@/electron-main/rpc/publisher", () => ({
  publisher: { publish: vi.fn() },
}));
// Quiet: the logger's file needs the app, which runs these tests without one.
vi.mock(import("./wheel-check"), async (importOriginal) => ({
  ...(await importOriginal()),
  checkWheel: vi.fn(),
}));
vi.mock("./log", () => ({
  log: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));
vi.mock("./guest-session", () => ({ configureGuestSession: vi.fn() }));
// Reads the system's version, which a test's process has no call for.
vi.mock(import("../lib/user-agent"), async (importOriginal) => ({
  ...(await importOriginal()),
  applyPageIdentity: vi.fn(),
}));
vi.mock("./session-cookies", () => ({ forgetSessionCookies: vi.fn() }));
vi.mock(import("../lib/load-note"), async (importOriginal) => ({
  ...(await importOriginal()),
  noteLoad: vi.fn(),
}));
vi.mock("../lib/key-file", () => ({
  KEY_FILE_EXTENSION: "json",
  canSaveKeys: () => true,
  decodeKeyFile: (value: string) => value,
  readSealed: (text: string) => Promise.resolve(text),
  sealedFile: () => ({
    clear: (file: string) => {
      fs.rmSync(file, { force: true });
    },
    keepUnread: vi.fn(),
    write: (file: string, json: string | undefined) => {
      if (json === undefined) {
        fs.rmSync(file, { force: true });
      } else {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, json);
      }
      return Promise.resolve(true);
    },
  }),
}));
vi.mock("./extensions", () => ({
  movePopupTab: vi.fn(),
  registerExtensionTab: vi.fn(() => () => {}),
  registerPopupTab: () => () => {},
  activateExtensionTab: vi.fn(),
  selectExtensionTab: vi.fn(),
}));
vi.mock(import("@/electron-main/lib/setup-state"), async (importOriginal) => ({
  ...(await importOriginal()),
  isSetupUp: () => false,
}));
vi.mock("../windows/on-screen", () => ({ isDrivenInstance: () => false }));
// The tabs' histories kept for the next launch, in a folder of the run's own.
vi.mock("@/electron-main/lib/get-workspace-folder", async () => {
  const { tmpdir } = await import("node:os");
  const dir = fs.mkdtempSync(path.join(tmpdir(), "manager-browser-"));
  return { workspaceBrowserDir: () => dir, workspaceWindowDir: () => dir };
});
vi.mock(
  import("@/electron-main/stores/workspace/preferences"),
  async (importOriginal) => ({
    ...(await importOriginal()),
    isHistoryOff: () => history.choice === false,
    keepsHistory: () => history.choice === true,
  }),
);
// Whether the person keeps a history, as their preferences say.
const history = vi.hoisted(() => ({ choice: true as boolean | "not read" }));
// Off here but in the tests of the spare itself, so no other test's window
// starts one.
vi.mock(import("./spare-guests"), async (importOriginal) => ({
  ...(await importOriginal()),
  keepsSparePage: () => spareKeeping.on,
}));
// Whether windows keep a spare guest, and the memory level main reads.
const spareKeeping = vi.hoisted(() => ({
  memory: "normal" as "critical" | "low" | "normal",
  on: false,
}));
vi.mock("./memory-level", () => ({
  readMemoryLevel: () => Promise.resolve(spareKeeping.memory),
}));

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

/** Calls `detached` once the target's debugger lets go of its guest, as its events say. */
async function hearDetach(
  manager: ReturnType<typeof getBrowserViewManager>,
  targetId: BrowserTargetId,
  detached: () => void,
) {
  const events = await manager.browser.events(
    targetId,
    new AbortController().signal,
  );
  void (async () => {
    for await (const event of events) {
      if (event.type === "detached") {
        detached();
      }
    }
  })();
}

describe("getBrowserViewManager", () => {
  // A first launch opens the window during setup, before any workspace has
  // started; the workspace setup starts must still find its guests hosted.
  it("hosts the workspace's guests in a window bound before the workspace started", () => {
    const host = new EventEmitter();
    getBrowserViewManager().bindHost(host as unknown as WebContents);

    const targetId = browserTargetOf(StoreId.newTabId());
    const { browser } = getBrowserViewManager();
    browser
      .createTarget(targetId, "/tmp/partition" as AbsolutePath)
      .catch(() => undefined);

    const preventDefault = vi.fn();
    const accepted = host.emit(
      "will-attach-webview",
      { preventDefault },
      {},
      { partition: browserPartition(targetId) },
    );

    expect(accepted).toBe(true);
    expect(preventDefault).not.toHaveBeenCalled();
  });

  describe("with more than one window", () => {
    const partition = "/tmp/partition" as AbsolutePath;
    const hostWith = (id: number) => {
      const host = Object.assign(new EventEmitter(), { id });
      getBrowserViewManager().bindHost(host as unknown as WebContents);
      return host;
    };
    const idsIn = (id: number) =>
      getBrowserViewManager()
        .getTargets(id)
        .map((target) => target.id);
    // A guest as far as attaching one goes, which asks a lot of it and uses little.
    const answersAnything = (): unknown =>
      new Proxy(() => undefined, {
        apply: () => answersAnything(),
        get: (_target, key) => (key === "then" ? undefined : answersAnything()),
      });
    const attachGuest = (
      host: EventEmitter,
      targetId: BrowserTargetId,
      guestId: number,
      {
        entries = [],
        index = 0,
        live = false,
        sessionStorage = [],
        withDebugger = false,
      }: {
        entries?: { title: string; url: string }[];
        index?: number;
        // A page running, which a close asks to leave rather than drops.
        live?: boolean;
        // What the page's own origin has in `sessionStorage`.
        sessionStorage?: [string, string][];
        // A debugger that attaches and detaches, emitting "detach" as Electron's
        // does: at once, from inside `detach()`.
        withDebugger?: boolean;
      } = {},
    ) => {
      const close = vi.fn();
      // Copies, as Electron's are: what a page writes later is not in them.
      const getAllEntries = vi.fn(() => entries.map((entry) => ({ ...entry })));
      const restore = vi.fn((_history?: { entries: { url: string }[] }) =>
        Promise.resolve(),
      );
      // Each command the guest's debugger is sent, and each restore, in turn.
      const calls: string[] = [];
      restore.mockImplementation(() => {
        calls.push("restore");
        return Promise.resolve();
      });
      const sendCommand = vi.fn((method: string, params?: object) => {
        calls.push(method);
        return Promise.resolve(
          method === "Page.addScriptToEvaluateOnNewDocument"
            ? { identifier: "1", source: params }
            : answersAnything(),
        );
      });
      const origin = URL.parse(entries[index]?.url ?? "")?.origin ?? "null";
      const mainFrame = {
        executeJavaScript: () =>
          Promise.resolve({ items: sessionStorage, origin }),
        framesInSubtree: [],
        origin,
      };
      const params = {
        partition: browserPartition(targetId),
        src: "about:blank",
      };
      host.emit("will-attach-webview", { preventDefault: vi.fn() }, {}, params);
      let attached = false;
      const attachingDebugger = Object.assign(new EventEmitter(), {
        attach: vi.fn(() => {
          attached = true;
        }),
        detach: vi.fn(() => {
          attached = false;
          attachingDebugger.emit("detach", {}, "target closed");
        }),
        isAttached: () => attached,
        sendCommand,
      });
      const debuggerOfGuest = withDebugger
        ? attachingDebugger
        : { isAttached: () => true, sendCommand };
      const guest = new Proxy(
        Object.assign(new EventEmitter(), {
          id: guestId,
          getOSProcessId: () => guestId,
          getURL: () =>
            restore.mock.lastCall?.[0]?.entries[0]?.url ??
            entries[index]?.url ??
            "",
          getZoomFactor: () => 1,
          ipc: new EventEmitter(),
          loadURL: vi.fn((_url: string) => Promise.resolve()),
          isDestroyed: () => false,
          ...(live ? { close, isCrashed: () => false } : {}),
          debugger: debuggerOfGuest,
          mainFrame,
          opener: null,
          setWindowOpenHandler: vi.fn(),
          navigationHistory: {
            canGoBack: () => index > 0,
            canGoForward: () => index < entries.length - 1,
            clear: vi.fn(),
            getActiveIndex: () => index,
            getAllEntries,
            getEntryAtIndex: (at: number) => entries[at] ?? null,
            length: () => entries.length,
            restore,
          },
        }),
        {
          get: (target, key, receiver): unknown =>
            key in target
              ? Reflect.get(target, key, receiver)
              : answersAnything(),
        },
      );
      host.emit("did-attach-webview", {}, guest);
      return {
        calls,
        close,
        debugger: debuggerOfGuest,
        getAllEntries,
        guest,
        mainFrame,
        params,
        restore,
        sendCommand,
      };
    };

    // Electron gives a wheel's input-event its type and modifiers alone.
    it("checks a page a wheel reached, where the pointer last was in it", () => {
      const host = hostWith(1201);
      const targetId = browserTargetOf(StoreId.newTabId());
      void getBrowserViewManager()
        .browser.createTarget(targetId, partition, { webContentsId: 1201 })
        .catch(() => undefined);
      const { guest } = attachGuest(host, targetId, 12_010);

      guest.emit("input-event", {}, { modifiers: [], type: "mouseWheel" });
      guest.emit("input-event", {}, { type: "mouseMove", x: 40, y: 60 });
      guest.emit("input-event", {}, { modifiers: [], type: "mouseWheel" });

      expect(vi.mocked(checkWheel).mock.calls.map(([, , at]) => at)).toEqual([
        null,
        { x: 40, y: 60 },
      ]);
    });

    it("mounts a guest only in the window that asked for it", () => {
      hostWith(101);
      hostWith(102);
      const targetId = browserTargetOf(StoreId.newTabId());
      void getBrowserViewManager()
        .browser.createTarget(targetId, partition, { webContentsId: 101 })
        .catch(() => undefined);

      expect(idsIn(101)).toContain(targetId);
      expect(idsIn(102)).not.toContain(targetId);
      expect(getBrowserViewManager().isHostOf(101, targetId)).toBe(true);
      expect(getBrowserViewManager().isHostOf(102, targetId)).toBe(false);
      expect(getBrowserViewManager().getTargetsElsewhere(102)).toContainEqual({
        canTake: true,
        isInUse: false,
        targetId,
      });
    });

    it("gives a guest nothing asked for to the window bound last", () => {
      hostWith(201);
      hostWith(202);
      const targetId = browserTargetOf(StoreId.newTabId());
      void getBrowserViewManager()
        .browser.createTarget(targetId, partition)
        .catch(() => undefined);

      expect(idsIn(202)).toContain(targetId);
      expect(idsIn(201)).not.toContain(targetId);
    });

    it("leaves a parked guest alone for a spare window showing it, until the spare is a window", () => {
      hostWith(701);
      let isSpare = true;
      const spare = Object.assign(new EventEmitter(), { id: 702 });
      const manager = getBrowserViewManager();
      manager.bindHost(spare as unknown as WebContents, {
        isSpare: () => isSpare,
      });
      const targetId = browserTargetOf(StoreId.newTabId());
      void manager.browser
        .createTarget(targetId, partition, { webContentsId: 701 })
        .catch(() => undefined);
      const askedByTheSpare = () =>
        void manager.browser
          .createTarget(targetId, partition, {
            take: "parked",
            webContentsId: 702,
          })
          .catch(() => undefined);

      const canTake = () =>
        manager
          .getTargetsElsewhere(702)
          .find((each) => each.targetId === targetId)?.canTake;

      askedByTheSpare();
      expect(idsIn(701)).toContain(targetId);
      expect(canTake()).toBe(false);

      isSpare = false;
      expect(canTake()).toBe(true);
      askedByTheSpare();
      expect(idsIn(702)).toContain(targetId);
    });

    it("hands a closing window's pages on before it has gone, so none goes with it", async () => {
      const leaving = hostWith(901);
      hostWith(902);
      const manager = getBrowserViewManager();
      const targetId = browserTargetOf(StoreId.newTabId());
      void manager.browser
        .createTarget(targetId, partition, { webContentsId: 901 })
        .catch(() => undefined);
      attachGuest(leaving, targetId, 9001);
      const generation = manager.getTargets(901)[0]?.generation;

      await manager.handOffGuestsOf(901, 902, [targetId]);
      expect(idsIn(901)).toContain(targetId);
      expect(idsIn(902)).not.toContain(targetId);

      await manager.handOffGuestsOf(901, 902, []);
      expect(idsIn(902)).toContain(targetId);
      expect(idsIn(901)).not.toContain(targetId);
      expect(manager.getTargets(902)[0]?.generation).not.toBe(generation);
    });

    it("sends a guest nothing asked for to a window, never a spare, even as the window in front goes", () => {
      const window = hostWith(801);
      const spare = Object.assign(new EventEmitter(), { id: 802 });
      const front = hostWith(803);
      const manager = getBrowserViewManager();
      manager.bindHost(spare as unknown as WebContents, {
        isSpare: () => true,
      });

      const before = browserTargetOf(StoreId.newTabId());
      void manager.browser
        .createTarget(before, partition)
        .catch(() => undefined);
      expect(idsIn(803)).toContain(before);

      front.emit("destroyed");
      const after = browserTargetOf(StoreId.newTabId());
      void manager.browser
        .createTarget(after, partition)
        .catch(() => undefined);
      expect(idsIn(801)).toContain(after);
      expect(idsIn(802)).not.toContain(after);
      window.emit("destroyed");
    });

    const visited = {
      entries: [
        "https://a.example/",
        "https://b.example/",
        "https://c.example/",
      ].map((url) => ({ title: url, url })),
      index: 1,
    };
    const A_AND_B = ["https://a.example/", "https://b.example/"];
    const reopened = async (
      { goes, restoreUrl }: { goes: "close" | "discard"; restoreUrl?: string },
      hostId: number,
    ) => {
      const host = hostWith(hostId);
      const { browser } = getBrowserViewManager();
      const targetId = browserTargetOf(StoreId.newTabId());
      const open = (url?: string) =>
        void browser
          .createTarget(targetId, partition, { webContentsId: hostId }, url)
          .catch(() => undefined);
      open();
      attachGuest(host, targetId, hostId * 10, visited);
      await (goes === "close"
        ? browser.closeTarget(targetId)
        : browser.discardTarget(targetId));
      open(restoreUrl);
      const { params, restore } = attachGuest(host, targetId, hostId * 10 + 1);
      return { loads: "src" in params, restored: restore.mock.calls };
    };

    it("brings a discarded tab back on its page, with the pages behind and ahead", async () => {
      expect(
        await reopened({ goes: "discard", restoreUrl: A_AND_B[1] }, 311),
      ).toEqual({ loads: false, restored: [[visited]] });
    });

    it.each([
      [
        "sent elsewhere since",
        312,
        { goes: "discard", restoreUrl: "https://d.example/" },
      ],
      ["opened at an address of its own", 313, { goes: "discard" }],
      ["closed", 314, { goes: "close", restoreUrl: A_AND_B[1] }],
    ] as const)(
      "brings no history back for a tab %s",
      async (_, hostId, how) => {
        expect(await reopened(how, hostId)).toEqual({
          loads: true,
          restored: [],
        });
      },
    );

    it("gives a reopened tab, under an id of its own, the pages behind its closed one", async () => {
      const host = hostWith(316);
      const manager = getBrowserViewManager();
      const closedId = browserTargetOf(StoreId.newTabId());
      const reopenedId = browserTargetOf(StoreId.newTabId());
      const open = (targetId: BrowserTargetId) =>
        void manager.browser
          .createTarget(targetId, partition, { webContentsId: 316 }, A_AND_B[1])
          .catch(() => undefined);
      open(closedId);
      attachGuest(host, closedId, 3160, visited);
      await manager.closeForReopen(closedId);
      expect(manager.browser.getTargetMeta(closedId)).toBeNull();

      // Off the closed list a moment before the reopen asks.
      manager.forgetKeptPage(closedId);
      await vi.advanceTimersByTimeAsync(1000);
      manager.reopenPage(closedId, reopenedId);
      open(reopenedId);
      const { restore } = attachGuest(host, reopenedId, 3161);
      expect(restore.mock.calls).toEqual([[visited]]);
    });

    it("forgets a closed tab's pages once nothing can bring it back", async () => {
      const host = hostWith(317);
      const manager = getBrowserViewManager();
      const targetId = browserTargetOf(StoreId.newTabId());
      void manager.browser
        .createTarget(targetId, partition, { webContentsId: 317 })
        .catch(() => undefined);
      attachGuest(host, targetId, 3170, visited);
      await manager.closeForReopen(targetId);
      expect(manager.keptPages()).toContain(targetId);

      manager.forgetKeptPage(targetId);
      // The Undo of the delete of the chat it closed with can still be taken.
      await vi.advanceTimersByTimeAsync(62_000);
      expect(manager.keptPages()).toContain(targetId);
      await vi.advanceTimersByTimeAsync(10_000);
      expect(manager.keptPages()).not.toContain(targetId);
    });

    it("brings a let-go tab back once, where it stood with its history and scroll, for the app and an agent asking together while no host runs", async () => {
      const host = hostWith(315);
      const manager = getBrowserViewManager();
      const { browser } = manager;
      const loadPage = vi.spyOn(manager, "loadPage");
      const targetId = browserTargetOf(StoreId.newTabId());
      // Chromium keeps where a page was scrolled in its `pageState`.
      const scrolled = {
        ...visited,
        entries: visited.entries.map((entry) => ({
          ...entry,
          pageState: "c2Nyb2xsZWQ=",
        })),
      };
      void browser
        .createTarget(targetId, partition, { webContentsId: 315 })
        .catch(() => undefined);
      attachGuest(host, targetId, 3150, scrolled);
      await browser.discardTarget(targetId);

      const opened = openTabGuest({
        host: { webContentsId: 315 },
        restoreUrl: A_AND_B[1],
        targetId,
      });
      const asked = browser.createTarget(targetId, partition);
      const { guest, restore } = attachGuest(host, targetId, 3151);
      guest.emit("did-finish-load");
      await Promise.all([opened, asked]);

      expect(restore.mock.calls).toEqual([[scrolled]]);
      expect(loadPage).not.toHaveBeenCalled();
    });

    const launch = async (hostId: number) => {
      vi.resetModules();
      const { getBrowserViewManager: managerOf } = await import("./manager");
      const host = Object.assign(new EventEmitter(), { id: hostId });
      managerOf().bindHost(host as unknown as WebContents);
      return { host, manager: managerOf() };
    };

    describe("what a page keeps for the guest that takes its place", () => {
      const TOKENS: [string, string][] = [["token", "secret"]];
      const page = (index: number) => ({
        entries: visited.entries.map((entry) => ({ ...entry })),
        index,
      });
      /**
       * A page open in a window, which writes where it is scrolled as it
       * freezes: a while after the freeze is answered, and before its frame
       * answers anything asked since.
       */
      const openPage = (
        hostId: number,
        { host, manager } = {
          host: hostWith(hostId),
          manager: getBrowserViewManager(),
        },
      ) => {
        const targetId = browserTargetOf(StoreId.newTabId());
        void manager.browser
          .createTarget(targetId, partition, { webContentsId: hostId })
          .catch(() => undefined);
        const pages = page(1);
        const attached = attachGuest(host, targetId, hostId * 10, {
          ...pages,
          live: true,
          sessionStorage: TOKENS,
        });
        let writing = Promise.resolve();
        const write = async () => {
          for (let turn = 0; turn < 20; turn++) {
            await Promise.resolve();
          }
          Object.assign(pages.entries[1] ?? {}, { pageState: "scrolled" });
        };
        attached.sendCommand.mockImplementation((_method, params) => {
          if (params && "state" in params && params.state === "frozen") {
            writing = write();
          }
          return Promise.resolve({});
        });
        const { executeJavaScript } = attached.mainFrame;
        attached.mainFrame.executeJavaScript = async () => {
          await writing;
          return executeJavaScript();
        };
        attached.close.mockImplementation(() =>
          attached.guest.emit("destroyed"),
        );
        return { ...attached, host, manager, targetId };
      };
      /** Another window, already gone as far as the extensions asking for it go. */
      const otherWindow = (id: number) =>
        Object.assign(hostWith(id), { isDestroyed: () => true });
      /** What the guest that takes a page's place is given of it. */
      const givenTo = async (
        host: EventEmitter,
        targetId: BrowserTargetId,
        guestId: number,
      ) => {
        const { restore, sendCommand } = attachGuest(host, targetId, guestId);
        await vi.advanceTimersByTimeAsync(0);
        const script = sendCommand.mock.calls.find(
          ([method]) => method === "Page.addScriptToEvaluateOnNewDocument",
        )?.[1];
        return {
          hasStorage: JSON.stringify(script ?? null).includes("secret"),
          pages: restore.mock.calls[0]?.[0]?.entries,
        };
      };
      const written = page(1).entries.map((entry, at) =>
        at === 1 ? { ...entry, pageState: "scrolled" } : entry,
      );
      type Opened = ReturnType<typeof openPage>;
      const comeBack = (
        { manager }: Opened,
        targetId: BrowserTargetId,
        webContentsId: number,
      ) =>
        void manager.browser
          .createTarget(targetId, partition, { webContentsId }, A_AND_B[1])
          .catch(() => undefined);

      it.each<
        [
          string,
          number,
          (
            opened: Opened,
            hostId: number,
          ) => Promise<{ host: EventEmitter; targetId: BrowserTargetId }>,
        ]
      >([
        [
          "discarded",
          1311,
          async (opened, hostId) => {
            await opened.manager.browser.discardTarget(opened.targetId);
            comeBack(opened, opened.targetId, hostId);
            return opened;
          },
        ],
        [
          "closed and reopened under another id",
          1312,
          async (opened, hostId) => {
            const targetId = browserTargetOf(StoreId.newTabId());
            await opened.manager.closeForReopen(opened.targetId);
            opened.manager.reopenPage(opened.targetId, targetId);
            comeBack(opened, targetId, hostId);
            return { host: opened.host, targetId };
          },
        ],
        [
          "gone with its window",
          1313,
          async (opened, hostId) => {
            await opened.manager.closePagesOfWindow(hostId);
            const host = otherWindow(hostId + 100);
            comeBack(opened, opened.targetId, hostId + 100);
            return { host, targetId: opened.targetId };
          },
        ],
        [
          "asked for by another window",
          1314,
          async (opened, hostId) => {
            const host = otherWindow(hostId + 100);
            void opened.manager.browser
              .createTarget(opened.targetId, partition, {
                take: "always",
                webContentsId: hostId + 100,
              })
              .catch(() => undefined);
            await vi.advanceTimersByTimeAsync(0);
            return { host, targetId: opened.targetId };
          },
        ],
        [
          "handed on as its window merges into another",
          1315,
          async (opened, hostId) => {
            const host = otherWindow(hostId + 100);
            await opened.manager.handOffGuestsOf(hostId, hostId + 100, []);
            return { host, targetId: opened.targetId };
          },
        ],
      ])(
        "is its history, scroll and sessionStorage once it is %s",
        async (_path, hostId, replace) => {
          const { host, targetId } = await replace(openPage(hostId), hostId);
          expect(await givenTo(host, targetId, hostId * 10 + 1)).toEqual({
            hasStorage: true,
            pages: written,
          });
        },
      );

      it("is its history, and what it last had in sessionStorage, after a crash", async () => {
        const opened = openPage(1321, await launch(1321));
        await vi.advanceTimersByTimeAsync(SESSION_STORAGE_READ_MS);
        opened.guest.emit("render-process-gone");
        comeBack(opened, opened.targetId, 1321);

        const given = await givenTo(opened.host, opened.targetId, 13_211);
        expect(given.hasStorage).toBe(true);
        expect(given.pages?.map(({ url }) => url)).toEqual(
          visited.entries.map(({ url }) => url),
        );
      });

      it("survives a second move before the page has come up from the first", async () => {
        const { manager, targetId } = openPage(1331);
        const second = otherWindow(1332);
        const third = otherWindow(1333);
        void manager.handOffGuest(targetId, 1332);
        await vi.advanceTimersByTimeAsync(0);
        const { guest } = attachGuest(second, targetId, 13_321);
        // The page its element comes with, which is not the one it comes back on.
        guest.emit("did-navigate", {}, "about:blank");
        expect(manager.isComingBack(targetId)).toBe(true);
        // Its frames have nothing yet, which must not be taken as its word.
        void manager.handOffGuest(targetId, 1333);
        await vi.advanceTimersByTimeAsync(0);

        expect(await givenTo(third, targetId, 13_331)).toEqual({
          hasStorage: true,
          pages: written,
        });
      });

      it("is the person's mute and the agent's ad blocking for a tab reopened under another id", async () => {
        const opened = openPage(1341);
        const { guest, host, manager, targetId } = opened;
        const back = browserTargetOf(StoreId.newTabId());
        Object.assign(guest, { isAudioMuted: () => false });
        manager.setSoundMutedByPerson([targetId], true);
        guests.setAdBlocking([targetId], false);

        await manager.closeForReopen(targetId);
        manager.reopenPage(targetId, back);
        comeBack(opened, back, 1341);
        const { guest: next } = attachGuest(host, back, 13_411);
        Object.assign(next, { isAudioMuted: () => true });

        expect(await manager.browser.tabSound(back)).toEqual({
          state: "mutedByPerson",
        });
        expect(guests.setAdBlocking([back], undefined)).toBe(false);
      });
    });

    describe("a tab's sessionStorage", () => {
      const TOKENS: [string, string][] = [["msal.token", "secret"]];
      // What the script the new guest's debugger was given puts in a page at `origin` with nothing in its storage yet.
      const putBackIn = (
        sendCommand: ReturnType<typeof attachGuest>["sendCommand"],
        origin: string,
      ) => {
        const added = sendCommand.mock.calls.find(
          ([method]) => method === "Page.addScriptToEvaluateOnNewDocument",
        );
        if (!added) {
          return null;
        }
        const { source } = added[1] as { source: string };
        const stored = new Map<string, string>();
        // oxlint-disable-next-line typescript/no-implied-eval -- the page's script, run against a page of the test's
        new Function("window", "location", source)(
          {
            sessionStorage: {
              get length() {
                return stored.size;
              },
              setItem: (key: string, value: string) => stored.set(key, value),
            },
          },
          { origin },
        );
        return [...stored];
      };
      const atB = { ...visited };

      it("comes back to a discarded tab's page before its scripts run", async () => {
        const host = hostWith(331);
        const { browser } = getBrowserViewManager();
        const targetId = browserTargetOf(StoreId.newTabId());
        const open = (url?: string) =>
          void browser
            .createTarget(targetId, partition, { webContentsId: 331 }, url)
            .catch(() => undefined);
        open();
        attachGuest(host, targetId, 3310, { ...atB, sessionStorage: TOKENS });
        await browser.discardTarget(targetId);
        open(A_AND_B[1]);
        const { calls, sendCommand } = attachGuest(host, targetId, 3311);
        await vi.advanceTimersByTimeAsync(0);

        expect(calls).toEqual([
          "Page.enable",
          "Page.addScriptToEvaluateOnNewDocument",
          "restore",
          "Page.removeScriptToEvaluateOnNewDocument",
        ]);
        expect(putBackIn(sendCommand, "https://b.example")).toEqual(TOKENS);
        expect(putBackIn(sendCommand, "https://c.example")).toEqual([]);
      });

      it("is kept while the page is up without reading its whole history", async () => {
        const { host, manager } = await launch(341);
        const targetId = browserTargetOf(StoreId.newTabId());
        void manager.browser
          .createTarget(targetId, partition, { webContentsId: 341 })
          .catch(() => undefined);
        const { getAllEntries } = attachGuest(host, targetId, 3410, {
          ...atB,
          sessionStorage: TOKENS,
        });
        // Past the write its coming up asks for.
        await vi.advanceTimersByTimeAsync(SESSION_STORAGE_READ_MS);
        getAllEntries.mockClear();
        await vi.advanceTimersByTimeAsync(3 * SESSION_STORAGE_READ_MS);
        expect(getAllEntries).not.toHaveBeenCalled();
      });

      it("comes back with a tab on the next launch", async () => {
        const before = await launch(711);
        const targetId = browserTargetOf(StoreId.newTabId());
        void before.manager.browser
          .createTarget(targetId, partition, { webContentsId: 711 })
          .catch(() => undefined);
        attachGuest(before.host, targetId, 7110, {
          ...atB,
          sessionStorage: TOKENS,
        });
        await vi.advanceTimersByTimeAsync(SESSION_STORAGE_READ_MS);
        before.manager.saveHistoriesForQuit();

        const after = await launch(712);
        void after.manager.browser
          .createTarget(targetId, partition, { webContentsId: 712 }, A_AND_B[1])
          .catch(() => undefined);
        const { calls, sendCommand } = attachGuest(after.host, targetId, 7120);
        await vi.advanceTimersByTimeAsync(0);

        expect(calls.indexOf("Page.addScriptToEvaluateOnNewDocument")).toBe(1);
        expect(calls.indexOf("restore")).toBe(2);
        expect(putBackIn(sendCommand, "https://b.example")).toEqual(TOKENS);
      });

      it("stays on disk with the history, as it was, through a launch that can't read the choice to keep one", async () => {
        const [first, other] = [1, 2].map(() =>
          browserTargetOf(StoreId.newTabId()),
        ) as [BrowserTargetId, BrowserTargetId];
        const files = () =>
          ["tab-histories.json", TAB_SESSION_STORAGE_FILE].map((name) =>
            fs.readFileSync(path.join(workspaceBrowserDir(), name), "utf8"),
          );
        const open = (
          { host, manager }: Awaited<ReturnType<typeof launch>>,
          targetId: BrowserTargetId,
          webContentsId: number,
        ) => {
          void manager.browser
            .createTarget(targetId, partition, { webContentsId })
            .catch(() => undefined);
          attachGuest(host, targetId, webContentsId * 10, {
            ...atB,
            sessionStorage: TOKENS,
          });
        };
        const before = await launch(721);
        open(before, first, 721);
        await vi.advanceTimersByTimeAsync(2 * SESSION_STORAGE_READ_MS);
        before.manager.saveHistoriesForQuit();
        const kept = files();

        history.choice = "not read";
        onTestFinished(() => {
          history.choice = true;
        });
        const after = await launch(722);
        open(after, other, 722);
        await after.manager.browser.closeTarget(first);
        await vi.advanceTimersByTimeAsync(2 * SESSION_STORAGE_READ_MS);
        after.manager.saveHistoriesForQuit();
        expect(files()).toEqual(kept);

        // Clearing site data still reaches what the file has.
        await after.manager.forgetSessionStorage();
        expect(
          fs.existsSync(
            path.join(workspaceBrowserDir(), TAB_SESSION_STORAGE_FILE),
          ),
        ).toBe(false);
      });
    });

    it("gives a page a tab steps back to the history it left with, whole", async () => {
      const host = hostWith(321);
      const manager = getBrowserViewManager();
      const [targetId, as] = [StoreId.newTabId(), StoreId.newTabId()].map(
        (id) => browserTargetOf(id),
      );
      if (!targetId || !as) {
        throw new Error("no targets");
      }
      const open = (id: typeof targetId, url?: string) =>
        void manager.browser
          .createTarget(id, partition, { webContentsId: 321 }, url)
          .catch(() => undefined);
      open(targetId);
      attachGuest(host, targetId, 3210, visited);
      const url = "https://b.example/";
      await manager.keepHistoryFor({ as, leaving: false, targetId, url });
      open(as, url);
      const { params, restore } = attachGuest(host, as, 3211);
      expect(restore.mock.calls).toEqual([
        [{ entries: visited.entries.slice(0, 2), index: 1 }],
      ]);
      // An address of the element's own would load over the history.
      expect(params).not.toHaveProperty("src");
    });

    it("loads a page on a moved file from where the file is, and no other page", async () => {
      const host = hostWith(331);
      const manager = getBrowserViewManager();
      const from = path.resolve("Garden");
      const to = path.resolve("Yard");
      const pageAt = (guestId: number, url: string) => {
        const targetId = browserTargetOf(StoreId.newTabId());
        void manager.browser
          .createTarget(targetId, partition, { webContentsId: 331 })
          .catch(() => undefined);
        return attachGuest(host, targetId, guestId, {
          entries: [{ title: "Map", url }],
        }).guest;
      };
      const page = pageAt(3310, `${fileUrlOf(path.join(from, "map.html"))}#b`);
      const other = pageAt(3311, "https://a.example/");
      vi.mocked(page.loadURL).mockClear();
      vi.mocked(other.loadURL).mockClear();

      manager.movePages((file) => pathAfterMove(file, { from, to }));

      await vi.waitFor(() => {
        expect(page.navigationHistory.clear).toHaveBeenCalled();
      });
      expect(vi.mocked(page.loadURL).mock.calls).toEqual([
        [`${fileUrlOf(path.join(to, "map.html"))}#b`],
      ]);
      expect(other.loadURL).not.toHaveBeenCalled();
    });

    it("leaves a page with unsaved input on a moved file, and sends its reload to where the file is", async () => {
      const host = hostWith(332);
      const manager = getBrowserViewManager();
      const from = path.resolve("Garden");
      const to = path.resolve("Yard");
      const url = fileUrlOf(path.join(from, "form.html"));
      const targetId = browserTargetOf(StoreId.newTabId());
      void manager.browser
        .createTarget(targetId, partition, { webContentsId: 332 })
        .catch(() => undefined);
      const { guest } = attachGuest(host, targetId, 3320, {
        entries: [{ title: "Form", url }],
      });
      Object.assign(guest.mainFrame, {
        framesInSubtree: [{ executeJavaScript: () => Promise.resolve(true) }],
      });
      vi.mocked(guest.loadURL).mockClear();

      manager.movePages((file) => pathAfterMove(file, { from, to }));
      await vi.advanceTimersByTimeAsync(0);
      expect(guest.loadURL).not.toHaveBeenCalled();

      guest.emit("did-start-navigation", {
        isMainFrame: true,
        isSameDocument: false,
        url,
      });
      await vi.advanceTimersByTimeAsync(0);
      expect(vi.mocked(guest.loadURL).mock.calls).toEqual([
        [fileUrlOf(path.join(to, "form.html"))],
      ]);
    });

    it("moves a parked guest to the window showing it, as a new guest", () => {
      hostWith(301);
      hostWith(302);
      const manager = getBrowserViewManager();
      const targetId = browserTargetOf(StoreId.newTabId());
      void manager.browser
        .createTarget(targetId, partition, { webContentsId: 301 })
        .catch(() => undefined);
      const generation = manager.getTargets(301)[0]?.generation;

      void manager.browser
        .createTarget(targetId, partition, {
          take: "parked",
          webContentsId: 302,
        })
        .catch(() => undefined);

      expect(idsIn(301)).not.toContain(targetId);
      const moved = manager.getTargets(302).find(({ id }) => id === targetId);
      expect(moved?.generation).not.toBe(generation);
    });

    it("leaves a guest where a window is showing it until asked outright, and claims it as it moves", async () => {
      hostWith(401);
      hostWith(402);
      const manager = getBrowserViewManager();
      const targetId = browserTargetOf(StoreId.newTabId());
      void manager.browser
        .createTarget(targetId, partition, { webContentsId: 401 })
        .catch(() => undefined);
      manager.setGuestShown(targetId, true);

      void manager.browser
        .createTarget(targetId, partition, {
          take: "parked",
          webContentsId: 402,
        })
        .catch(() => undefined);
      expect(idsIn(401)).toContain(targetId);

      void manager.browser
        .createTarget(targetId, partition, {
          take: "always",
          webContentsId: 402,
        })
        .catch(() => undefined);
      await vi.advanceTimersByTimeAsync(0);
      expect(idsIn(402)).toContain(targetId);

      // The window it left, still showing the tab, must not take it straight
      // back before the window it went to has reported showing it.
      void manager.browser
        .createTarget(targetId, partition, {
          take: "parked",
          webContentsId: 401,
        })
        .catch(() => undefined);
      expect(idsIn(402)).toContain(targetId);
      expect(idsIn(401)).not.toContain(targetId);
    });

    it("gives a window showing a page the window out of sight had, though an agent used it", async () => {
      hostWith(1201);
      const manager = getBrowserViewManager();
      const hidden = Object.assign(new EventEmitter(), { id: 1202 });
      manager.bindHost(hidden as unknown as WebContents, { isHidden: true });
      const targetId = browserTargetOf(StoreId.newTabId());
      void manager.browser
        .createTarget(targetId, partition, { webContentsId: 1202 })
        .catch(() => undefined);
      attachGuest(hidden, targetId, 12001);
      await manager.browser
        .sendCommand(targetId, "Input.dispatchMouseEvent", {})
        .catch(() => undefined);

      expect(manager.getTargetsElsewhere(1201)).toContainEqual({
        canTake: true,
        isInUse: false,
        targetId,
      });
      void manager.browser
        .createTarget(targetId, partition, {
          take: "parked",
          webContentsId: 1201,
        })
        .catch(() => undefined);
      expect(idsIn(1201)).toContain(targetId);

      // A window is live, so a guest nothing asked for goes there.
      const another = browserTargetOf(StoreId.newTabId());
      void manager.browser
        .createTarget(another, partition)
        .catch(() => undefined);
      expect(idsIn(1202)).not.toContain(another);
      hidden.emit("destroyed");
    });

    it("sends a judged command only while the page has the document it was judged against", async () => {
      const host = hostWith(1301);
      const manager = getBrowserViewManager();
      const targetId = browserTargetOf(StoreId.newTabId());
      void manager.browser
        .createTarget(targetId, partition, { webContentsId: 1301 })
        .catch(() => undefined);
      const { calls } = attachGuest(host, targetId, 13001);
      const judgedOn = (url?: string) =>
        manager.browser.sendCommand(
          targetId,
          "Runtime.evaluate",
          {},
          undefined,
          url === undefined ? {} : { url },
        );

      const refused = await judgedOn("https://a.example/").catch(
        (error: unknown) => error,
      );
      expect(refused).toBeInstanceOf(DocumentChangedError);
      expect(refused).toMatchObject({ documentUrl: undefined });
      expect(calls).not.toContain("Runtime.evaluate");

      await judgedOn();
      expect(calls).toContain("Runtime.evaluate");
    });

    it("notes when an agent works in a page before the page has the command, and nothing for its bookkeeping", () => {
      const host = hostWith(1311);
      const { browser } = getBrowserViewManager();
      const targetId = browserTargetOf(StoreId.newTabId());
      void browser
        .createTarget(targetId, partition, { webContentsId: 1311 })
        .catch(() => undefined);
      attachGuest(host, targetId, 13111);

      void browser
        .sendCommand(targetId, "Page.enable", {})
        .catch(() => undefined);
      expect(lastAgentWork(targetId)).toBeUndefined();
      void browser
        .sendCommand(targetId, "Page.navigate", { url: "https://a.example/" })
        .catch(() => undefined);
      expect(lastAgentWork(targetId)).toBe(Date.now());
    });

    it("opens a page's tab in front until an agent has used the page, however late the tab comes", async () => {
      const host = Object.assign(hostWith(1251), {
        isDestroyed: () => true,
        isFocused: () => false,
      });
      const { browser } = getBrowserViewManager();
      const targetId = browserTargetOf(StoreId.newTabId());
      void browser
        .createTarget(targetId, partition, { webContentsId: 1251 })
        .catch(() => undefined);
      const { guest } = attachGuest(host, targetId, 12510);
      guests.track(guest as unknown as WebContents, "webview");
      const [openFromPage] = guest.setWindowOpenHandler.mock.calls[0] ?? [];
      const opensInFront = () => {
        vi.mocked(publisher.publish).mockClear();
        openFromPage({
          disposition: "foreground-tab",
          features: "",
          frameName: "",
          url: "https://example.com/report",
        });
        return vi
          .mocked(publisher.publish)
          .mock.calls.some(([event]) => event === "browser.open-in-new-tab");
      };

      expect(opensInFront()).toBe(true);
      void browser
        .sendCommand(targetId, "DOM.focus", {})
        .catch(() => undefined);
      await vi.advanceTimersByTimeAsync(3000);
      expect(opensInFront()).toBe(false);

      // The person's click right after a command of the agent's, which is
      // theirs however close the two are.
      void browser
        .sendCommand(targetId, "DOM.focus", {})
        .catch(() => undefined);
      await vi.advanceTimersByTimeAsync(100);
      expect(opensInFront()).toBe(false);
      guest.emit("before-mouse-event", {}, { type: "mouseDown" });
      expect(opensInFront()).toBe(true);
    });

    it.each([
      { action: "deny", from: "file:///home/person/notes/page.html" },
      { action: "allow", from: "https://shop.example/cart" },
    ])(
      "answers a popup that keeps its opener with $action from $from",
      ({ action, from }) => {
        const hostId = action === "deny" ? 1252 : 1253;
        const host = Object.assign(hostWith(hostId), {
          isDestroyed: () => true,
          isFocused: () => false,
        });
        const targetId = browserTargetOf(StoreId.newTabId());
        void getBrowserViewManager()
          .browser.createTarget(targetId, partition, { webContentsId: hostId })
          .catch(() => undefined);
        const { guest } = attachGuest(host, targetId, hostId * 10);
        guests.track(guest as unknown as WebContents, "webview");
        // What Chromium reports for a page at the address.
        guest.mainFrame.origin = from.startsWith("file:")
          ? "file://"
          : new URL(from).origin;
        const [openFromPage] = guest.setWindowOpenHandler.mock.calls[0] ?? [];
        const actionFor = (url: string): unknown =>
          openFromPage({
            disposition: "new-window",
            features: "width=500,height=600",
            frameName: "popup",
            url,
          }).action;

        expect(actionFor("about:blank")).toBe(action);
        expect(actionFor("https://accounts.example.com/authorize")).toBe(
          action,
        );
      },
    );

    /** A popup shown as a tab, taken from the window that opened it by another. */
    const popupInAnotherWindow = (openedIn: number, takenBy: number) => {
      const windowOf = (hostId: number) => {
        const state = { isDestroyed: false };
        let size = [1024, 768];
        const resized: (() => void)[] = [];
        const useView = () => {
          if (state.isDestroyed) {
            throw new Error("Object has been destroyed");
          }
        };
        windowsOfHosts.set(hostId, {
          contentView: { addChildView: useView, removeChildView: useView },
          getContentBounds: () => ({ height: 768, width: 1024 }),
          getContentSize: () => size,
          isFocused: () => false,
          on: (event: string, listener: () => void) => {
            if (event === "resize") {
              resized.push(listener);
            }
          },
        });
        const host = Object.assign(hostWith(hostId), {
          isDestroyed: () => state.isDestroyed,
          isFocused: () => false,
        });
        return {
          close: () => {
            state.isDestroyed = true;
            host.emit("destroyed");
          },
          host,
          resize: (width: number, height: number) => {
            size = [width, height];
            for (const listener of resized) {
              listener();
            }
          },
        };
      };
      const opening = windowOf(openedIn);
      const taking = windowOf(takenBy);
      const manager = getBrowserViewManager();
      const openerId = browserTargetOf(StoreId.newTabId());
      void manager.browser
        .createTarget(openerId, partition, { webContentsId: openedIn })
        .catch(() => undefined);
      const { guest: opener } = attachGuest(
        opening.host,
        openerId,
        openedIn * 10,
      );
      guests.track(opener as unknown as WebContents, "webview");
      const close = vi.fn();
      let isGone = false;
      const popup = new Proxy(
        Object.assign(new EventEmitter(), {
          close,
          executeJavaScriptInIsolatedWorld: vi.fn(() => Promise.resolve()),
          debugger: {
            isAttached: () => true,
            sendCommand: () => Promise.resolve(answersAnything()),
          },
          getOSProcessId: () => openedIn,
          getURL: () => "https://accounts.example.com/authorize",
          id: openedIn * 10 + 1,
          isCrashed: () => false,
          isDestroyed: () => isGone,
          navigationHistory: {
            canGoBack: () => false,
            canGoForward: () => false,
            getActiveIndex: () => 0,
            getAllEntries: () => [],
            getEntryAtIndex: () => undefined,
            length: () => 0,
          },
        }),
        {
          get: (target, key, receiver): unknown =>
            key in target
              ? Reflect.get(target, key, receiver)
              : answersAnything(),
        },
      );
      guests.track(popup as unknown as WebContents, "popup");
      const [openFromPage] = opener.setWindowOpenHandler.mock.calls[0] ?? [];
      const answer = openFromPage({
        disposition: "new-window",
        features: "popup,width=400",
        frameName: "signin",
        url: "https://accounts.example.com/authorize",
      });
      answer.createWindow({ webContents: popup });
      const popupId = idsIn(openedIn).find((id) => id !== openerId);
      expect(popupId).toBeDefined();

      void manager.handOffGuestsOf(openedIn, takenBy, []);
      expect(idsIn(takenBy)).toContain(popupId);
      return {
        close,
        /** What the popup's page does as it goes. */
        end: () => {
          isGone = true;
          popup.emit("destroyed");
        },
        page: popup,
        manager,
        openFromPage,
        opener,
        opening,
        popupId: popupId as BrowserTargetId,
        taking,
      };
    };

    it("closes a popup's hung page with its tab, after the window it opened in has gone", async () => {
      const { close, manager, opening, popupId } = popupInAnotherWindow(
        1261,
        1262,
      );
      opening.close();
      const closed = manager.browser.closeTarget(popupId);
      expect(close).toHaveBeenLastCalledWith({ waitForBeforeUnload: true });
      // The page never answers that, so what is left is the close that does not ask.
      await vi.advanceTimersByTimeAsync(60_000);
      await closed;

      expect(close).toHaveBeenLastCalledWith();
    });

    it("knows a page's popup from the page that opened it", async () => {
      const { manager, popupId } = popupInAnotherWindow(1265, 1266);
      await vi.advanceTimersByTimeAsync(0);
      const popups = idsIn(1266).filter((id) =>
        manager.browser.isGuestPopup(id),
      );

      expect(idsIn(1266)).toHaveLength(2);
      expect(popups).toEqual([popupId]);
    });

    it("tells the extensions of the window a popup's tab went to", () => {
      const { page } = popupInAnotherWindow(1263, 1264);

      // By identity: the stand-ins answer anything, and cannot be printed.
      const [popup, window] = vi.mocked(movePopupTab).mock.lastCall ?? [];
      expect(popup === (page as unknown)).toBe(true);
      expect(window === windowsOfHosts.get(1264)).toBe(true);
    });

    it("brings a page's named popup up when the page opens it again", () => {
      const { opener, popupId } = popupInAnotherWindow(1295, 1296);
      const shown = () =>
        vi
          .mocked(publisher.publish)
          .mock.calls.flatMap(([event, sent]) =>
            event === "browser.show-page" ? [sent] : [],
          );
      vi.mocked(publisher.publish).mockClear();
      const openAgain = (name: string) => {
        opener.ipc.emit(PAGE_SCRIPT_OPEN_CHANNEL, {}, "start");
        opener.ipc.emit(PAGE_SCRIPT_OPEN_CHANNEL, {}, "end", name);
      };

      openAgain("another");
      expect(shown()).toEqual([]);
      openAgain("signin");
      expect(shown()).toEqual([{ targetId: popupId }]);
    });

    it("keeps what a page's script opens with the page, and open after it", () => {
      const { openFromPage, opener } = popupInAnotherWindow(1297, 1298);
      const asked = {
        disposition: "foreground-tab",
        features: "",
        frameName: "",
        url: "https://accounts.example.com/authorize",
      };
      opener.ipc.emit(PAGE_SCRIPT_OPEN_CHANNEL, {}, "start");
      expect(openFromPage(asked)).toMatchObject({
        action: "allow",
        outlivesOpener: true,
        // It is given the keyboard, and takes none as it loads.
        overrideBrowserWindowOptions: {
          webPreferences: { focusOnNavigation: false },
        },
      });
      opener.ipc.emit(PAGE_SCRIPT_OPEN_CHANNEL, {}, "end");
      expect(openFromPage(asked)).toMatchObject({ action: "deny" });
    });

    it("stands a popup over its whole window while its page is full screen, and back in its slot after", () => {
      const { manager, page, popupId, taking } = popupInAnotherWindow(
        1291,
        1292,
      );
      const slot = { height: 600, width: 700, x: 300, y: 80 };
      manager.placePopup(popupId, slot);
      manager.setGuestShown(popupId, true);

      page.emit("enter-html-full-screen");
      taking.resize(1920, 1080);
      expect(viewBounds.get(page)).toEqual({
        height: 1080,
        width: 1920,
        x: 0,
        y: 0,
      });
      // The slot grows with the window under the page.
      manager.placePopup(popupId, { ...slot, width: 1500 });
      expect(viewBounds.get(page)).toMatchObject({ width: 1920, x: 0 });

      page.emit("leave-html-full-screen");
      expect(viewBounds.get(page)).toEqual({ ...slot, width: 1500 });

      page.emit("enter-html-full-screen");
      manager.setGuestShown(popupId, false);
      expect(page.executeJavaScriptInIsolatedWorld).toHaveBeenCalledOnce();
    });

    it("leaves the keyboard in a popup hidden behind something of the window's, and hands it to the window as the popup's tab leaves", () => {
      const { manager, page, popupId } = popupInAnotherWindow(1275, 1276);
      onTestFinished(() => {
        keyboard.in = null;
      });
      const windowsPage = {
        focus: () => {
          keyboard.in = windowsPage;
        },
      };
      Object.assign(windowsOfHosts.get(1276) as object, {
        isDestroyed: () => false,
        isFocused: () => true,
        webContents: windowsPage,
      });
      Object.assign(page, {
        focus: () => {
          keyboard.in = page;
        },
        isFocused: () => keyboard.in === page,
      });
      manager.placePopup(popupId, { height: 600, width: 700, x: 300, y: 80 });
      manager.setGuestShown(popupId, true);
      manager.movePopupKeyboard(popupId, true);
      // By identity: the page's stand-in answers anything, and cannot be printed.
      expect(keyboard.in === page).toBe(true);

      manager.placePopup(popupId, null);
      expect(keyboard.in === page).toBe(true);

      manager.setGuestShown(popupId, false);
      manager.placePopup(popupId, null);
      expect(keyboard.in === windowsPage).toBe(true);
    });

    it.each([
      ["closing itself", 1271, undefined],
      ["ended by its window closing", 1281, "window"],
      ["ended as its window's pages close ahead of it", 1285, "pages"],
      ["ended by a crash", 1289, "crash"],
    ])(
      "says a popup closed itself only where it did: %s",
      async (_label, openedIn, closing) => {
        const { close, end, manager, page, popupId, taking } =
          popupInAnotherWindow(openedIn, openedIn + 1);
        close.mockImplementation(end);
        vi.mocked(publisher.publish).mockClear();

        if (closing === "window") {
          taking.close();
        } else if (closing === "pages") {
          await manager.closePagesOfWindow(openedIn + 1);
        } else if (closing === "crash") {
          page.emit("render-process-gone");
        } else {
          end();
        }

        expect(close).toHaveBeenCalledTimes(closing ? 1 : 0);
        // Told to the window it is in, which is not the one it opened from.
        expect(
          vi
            .mocked(publisher.publish)
            .mock.calls.flatMap(([event, sent]) =>
              event === "browser.popup-closed" ? [sent] : [],
            ),
        ).toEqual(
          closing
            ? []
            : [
                {
                  hostId: openedIn + 1,
                  openerId: expect.any(String),
                  targetId: popupId,
                },
              ],
        );
      },
    );

    it("closes the tab of a page that closed itself in an extension's window, but not as its own window closes", () => {
      const host = hostWith(1287);
      const manager = getBrowserViewManager();
      const targetId = browserTargetOf(StoreId.newTabId());
      const besideId = browserTargetOf(StoreId.newTabId());
      void manager.browser
        .createTarget(targetId, partition, { webContentsId: 1287 })
        .catch(() => undefined);
      attachGuest(host, targetId, 12870);
      const closedItself = vi
        .mocked(registerExtensionTab)
        .mock.calls.find(([, registered]) => registered === targetId)?.[2];
      vi.mocked(publisher.publish).mockClear();
      const closings = () =>
        vi
          .mocked(publisher.publish)
          .mock.calls.filter(([event]) => event === "browser.popup-closed");

      closedItself?.(besideId);
      expect(closings()).toEqual([
        [
          "browser.popup-closed",
          { hostId: 1287, openerId: besideId, targetId },
        ],
      ]);

      void manager.closePagesOfWindow(1287);
      closedItself?.(besideId);
      expect(closings()).toHaveLength(1);
    });

    it("tells the workspace once of a burst of the person's scrolling in a page, and again once it opens anew", () => {
      const host = hostWith(1401);
      const manager = getBrowserViewManager();
      const targetId = browserTargetOf(StoreId.newTabId());
      void manager.browser
        .createTarget(targetId, partition, { webContentsId: 1401 })
        .catch(() => undefined);
      const { guest } = attachGuest(host, targetId, 14001);
      vi.mocked(notePersonUsedTab).mockClear();
      vi.mocked(keptOpenerOfTab).mockClear();
      const scroll = () => {
        for (let wheel = 0; wheel < 20; wheel += 1) {
          guest.emit("input-event", {}, { type: "mouseWheel" });
        }
      };

      scroll();
      expect(notePersonUsedTab).toHaveBeenCalledOnce();
      expect(keptOpenerOfTab).toHaveBeenCalledOnce();

      // The tab's page opened again, whose use is not on record.
      guest.emit("destroyed");
      void manager.browser
        .createTarget(targetId, partition, { webContentsId: 1401 })
        .catch(() => undefined);
      attachGuest(host, targetId, 14002).guest.emit(
        "input-event",
        {},
        { type: "mouseWheel" },
      );
      expect(notePersonUsedTab).toHaveBeenCalledTimes(2);
    });

    it("opens an agent's tab behind, under an id, only where its page can't go there itself", async () => {
      const host = Object.assign(hostWith(1256), {
        isDestroyed: () => true,
        isFocused: () => false,
      });
      const { browser } = getBrowserViewManager();
      const targetId = browserTargetOf(StoreId.newTabId());
      void browser
        .createTarget(targetId, partition, { webContentsId: 1256 })
        .catch(() => undefined);
      const { guest } = attachGuest(host, targetId, 12560);
      guests.track(guest as unknown as WebContents, "webview");
      void browser
        .sendCommand(targetId, "DOM.focus", {})
        .catch(() => undefined);
      await vi.advanceTimersByTimeAsync(100);
      const [openFromPage] = guest.setWindowOpenHandler.mock.calls[0] ?? [];
      const opened = (overrides: Partial<HandlerDetails>) => {
        vi.mocked(publisher.publish).mockClear();
        openFromPage({
          disposition: "foreground-tab",
          features: "",
          frameName: "",
          ...overrides,
        });
        return vi
          .mocked(publisher.publish)
          .mock.calls.filter(([event]) => event === "browser.open-in-new-tab")
          .map(([, sent]) => sent);
      };

      expect(opened({ url: "https://example.com/report" })).toEqual([]);
      for (const overrides of [
        { url: "blob:https://example.com/1f2e" },
        {
          disposition: "new-window" as const,
          features: "noopener,width=600,height=400",
          url: "https://example.com/share",
        },
      ]) {
        expect(opened(overrides)).toEqual([
          {
            background: true,
            byAgent: true,
            tabId: expect.any(String),
            targetId,
            url: overrides.url,
          },
        ]);
      }
    });

    it.each([
      {
        case: "an agent's press on a file's page",
        by: "agent",
        opens: { asBookmark: true, background: true, byAgent: true },
        page: "file:///Users/mac-user/report.html",
        tells: true,
        url: "instrument://settings/apps",
      },
      {
        case: "an agent's press on a page with no tab",
        by: "agent",
        opens: {
          after: "chat-tab",
          asBookmark: true,
          background: true,
          byAgent: true,
        },
        page: "file:///Users/mac-user/report.html",
        place: { after: "chat-tab" },
        tells: true,
        url: "instrument://settings/apps",
      },
      {
        case: "an agent's press on a link that opens over the window",
        by: "agent",
        page: "file:///Users/mac-user/report.html",
        tells: false,
        url: "instrument://project/garden",
      },
      {
        case: "an agent's press on a website's page",
        by: "agent",
        page: "https://example.com/",
        tells: false,
        url: "instrument://settings/apps",
      },
      {
        case: "a person's click on a file's page",
        by: "person",
        opens: { asBookmark: true, background: false },
        page: "file:///Users/mac-user/report.html",
        url: "instrument://settings/apps",
      },
      {
        case: "a person's click on a website's page",
        by: "person",
        asks: true,
        page: "https://example.com/",
        url: "instrument://settings/apps",
      },
      {
        case: "a person's click on a link that starts a chat",
        by: "person",
        asks: true,
        page: "file:///Users/mac-user/report.html",
        url: "instrument://new?text=hello",
      },
    ])(
      "follows a link into the app that asks for a tab: $case",
      async ({ asks = false, by, opens, page, place = {}, tells, url }) => {
        const host = Object.assign(hostWith(1261), {
          isDestroyed: () => true,
          isFocused: () => false,
        });
        const manager = getBrowserViewManager();
        const { browser } = manager;
        manager.whenAgentPageOpens(
          () => undefined,
          () => place,
        );
        onTestFinished(() => {
          manager.whenAgentPageOpens(() => undefined);
        });
        const targetId = browserTargetOf(StoreId.newTabId());
        void browser
          .createTarget(targetId, partition, { webContentsId: 1261 })
          .catch(() => undefined);
        const { guest } = attachGuest(host, targetId, 12610);
        guests.track(guest as unknown as WebContents, "webview");
        const shows = vi.spyOn(guests, "documentOf").mockReturnValue(page);
        onTestFinished(() => {
          shows.mockRestore();
        });
        vi.mocked(publisher.publish).mockClear();
        vi.mocked(notePageFollowedLink).mockClear();
        if (by === "agent") {
          void browser
            .sendCommand(targetId, "DOM.focus", {})
            .catch(() => undefined);
          await vi.advanceTimersByTimeAsync(100);
        } else {
          guest.emit("before-mouse-event", {}, { type: "mouseDown" });
        }

        guest.loadURL.mockClear();
        const [openFromPage] = guest.setWindowOpenHandler.mock.calls[0] ?? [];
        expect(
          openFromPage({
            disposition: "foreground-tab",
            features: "",
            frameName: "",
            url,
          }),
        ).toEqual({ action: "deny" });
        expect(
          vi
            .mocked(publisher.publish)
            .mock.calls.filter(([event]) => event === "browser.open-in-new-tab")
            .map(([, sent]) => sent),
        ).toEqual(opens === undefined ? [] : [{ ...opens, targetId, url }]);
        expect(vi.mocked(notePageFollowedLink).mock.calls).toEqual(
          tells === undefined ? [] : [[targetId, { opened: tells, url }]],
        );
        // Its page following it in place is what asks the person.
        await vi.advanceTimersByTimeAsync(0);
        expect(guest.loadURL.mock.calls).toEqual(asks ? [[url]] : []);
      },
    );

    it("hands what a page with no tab opens to its place, as its session's, though no agent has used the page yet", () => {
      const host = Object.assign(hostWith(1257), {
        isDestroyed: () => true,
        isFocused: () => false,
      });
      const manager = getBrowserViewManager();
      const targetId = browserTargetOf(StoreId.newTabId());
      const session = {
        by: {
          chatId: ChatIdSchema.parse("2026-12-01-read-the-menu"),
          sessionId: StoreId.newSessionId(),
        },
      };
      notePageSession(targetId, session);
      void manager.browser
        .createTarget(targetId, partition, { webContentsId: 1257 })
        .catch(() => undefined);
      const { guest } = attachGuest(host, targetId, 12570);
      guests.track(guest as unknown as WebContents, "webview");
      const place = vi.fn<PopupPlace>();
      manager.whenAgentPageOpens((opener) =>
        opener === targetId ? place : undefined,
      );
      onTestFinished(() => {
        manager.whenAgentPageOpens(() => undefined);
      });
      vi.mocked(publisher.publish).mockClear();
      const [openFromPage] = guest.setWindowOpenHandler.mock.calls[0] ?? [];
      const url = "https://example.com/share";
      openFromPage({
        disposition: "new-window",
        features: "noopener,width=600,height=400",
        frameName: "",
        url,
      });

      expect(place.mock.calls).toEqual([
        [{ isLoaded: false, tabId: expect.any(String), url }],
      ]);
      const popup = place.mock.calls[0]?.[0].tabId;
      expect(popup && sessionOfPage(browserTargetOf(popup))).toEqual(session);
      expect(popup && openingOfPage(browserTargetOf(popup))).toEqual({
        address: url,
      });
      expect(publisher.publish).not.toHaveBeenCalledWith(
        "browser.open-in-new-tab",
        expect.anything(),
      );
    });

    it.each([
      { by: "an agent", isAgents: true },
      { by: "the person", isAgents: false },
    ])(
      "notes the folder and address of a tab $by opens from the person's page only as an agent's, and asks where it goes as theirs",
      async ({ isAgents }) => {
        const hostId = isAgents ? 1258 : 1259;
        const host = Object.assign(hostWith(hostId), {
          isDestroyed: () => true,
          isFocused: () => false,
        });
        const manager = getBrowserViewManager();
        const targetId = browserTargetOf(StoreId.newTabId());
        void manager.browser
          .createTarget(targetId, partition, { webContentsId: hostId })
          .catch(() => undefined);
        const { guest } = attachGuest(host, targetId, hostId * 10);
        guests.track(guest as unknown as WebContents, "webview");
        const folder = path.join("chat", "downloads");
        vi.mocked(agentDownloadsFolderNamed).mockReturnValue(folder);
        onTestFinished(() => {
          vi.mocked(agentDownloadsFolderNamed).mockReset();
        });
        if (isAgents) {
          void manager.browser
            .sendCommand(targetId, "DOM.focus", {})
            .catch(() => undefined);
          await vi.advanceTimersByTimeAsync(100);
        }
        vi.mocked(publisher.publish).mockClear();
        const placeOf = vi.fn(() => undefined);
        manager.whenAgentPageOpens(placeOf);
        onTestFinished(() => {
          manager.whenAgentPageOpens(() => undefined);
        });
        const [openFromPage] = guest.setWindowOpenHandler.mock.calls[0] ?? [];
        const url = "https://example.com/report.pdf";
        openFromPage({
          disposition: "new-window",
          features: "noopener,width=600,height=400",
          frameName: "",
          url,
        });

        const sent = vi
          .mocked(publisher.publish)
          .mock.calls.find(([event]) => event === "browser.open-in-new-tab");
        const { tabId } = sent?.[1] as { tabId?: StoreId.Tab };
        const popup = tabId && browserTargetOf(tabId);
        expect(sent).toBeDefined();
        expect(placeOf).toHaveBeenCalledExactlyOnceWith(targetId, {
          byAgent: isAgents,
        });
        expect(popup && openingOfPage(popup)).toEqual(
          isAgents ? { address: url } : undefined,
        );
        expect(popup && sessionOfPage(popup)).toEqual(
          isAgents ? { downloadsTo: folder } : undefined,
        );
      },
    );

    it("counts a page as opening until it shows one or is sent elsewhere", () => {
      const host = hostWith(1260);
      const manager = getBrowserViewManager();
      const targetId = browserTargetOf(StoreId.newTabId());
      void manager.browser
        .createTarget(targetId, partition, { webContentsId: 1260 })
        .catch(() => undefined);
      const { guest } = attachGuest(host, targetId, 12600);
      const address = "https://example.com/report";
      const sentTo = (url: string) => {
        void manager.browser
          .sendCommand(targetId, "Page.navigate", { url })
          .catch(() => undefined);
      };
      const opening = { address };

      notePageOpening(targetId, opening);
      sentTo(address);
      guest.emit("did-navigate", {}, "about:blank", 200);
      expect(openingOfPage(targetId)).toEqual(opening);
      guest.emit("did-navigate", {}, `${address}/`, 200);
      expect(openingOfPage(targetId)).toBeUndefined();

      notePageOpening(targetId, opening);
      sentTo("https://example.com/other");
      expect(openingOfPage(targetId)).toBeUndefined();
    });

    // A popup opened blank and written into by its opener never goes to an
    // address, and has a page for all that.
    it.each<
      [
        string,
        (page: { guest: EventEmitter; targetId: BrowserTargetId }) => void,
      ]
    >([
      [
        "a person's",
        ({ guest }) => {
          guest.emit("before-mouse-event", {}, { type: "mouseDown" });
        },
      ],
      [
        "an agent's",
        ({ targetId }) => {
          void getBrowserViewManager()
            .browser.sendCommand(targetId, "Input.dispatchMouseEvent", {})
            .catch(() => undefined);
        },
      ],
    ])("counts a blank page as opening until %s click in it", (by, click) => {
      const hostId = by === "a person's" ? 1262 : 1263;
      const host = Object.assign(hostWith(hostId), {
        isDestroyed: () => true,
        isFocused: () => false,
      });
      const targetId = browserTargetOf(StoreId.newTabId());
      void getBrowserViewManager()
        .browser.createTarget(targetId, partition, { webContentsId: hostId })
        .catch(() => undefined);
      const { guest } = attachGuest(host, targetId, hostId * 10);
      guests.track(guest as unknown as WebContents, "webview");
      notePageOpening(targetId, { address: "about:blank" });
      guest.emit("before-mouse-event", {}, { type: "mouseMove" });
      expect(openingOfPage(targetId)).toBeDefined();

      click({ guest, targetId });

      expect(openingOfPage(targetId)).toBeUndefined();
    });

    it("leaves the keyboard in a page the person comes to while an agent works in it", async () => {
      const host = Object.assign(hostWith(1261), {
        isDestroyed: () => false,
        isFocused: () => true,
      });
      const manager = getBrowserViewManager();
      const targetId = browserTargetOf(StoreId.newTabId());
      void manager.browser
        .createTarget(targetId, partition, { webContentsId: 1261 })
        .catch(() => undefined);
      attachGuest(host, targetId, 12610);
      manager.setHostFocus();
      const asksForKeyboardBack = async (byPerson: boolean) => {
        void manager.browser
          .sendCommand(targetId, "DOM.focus", {})
          .catch(() => undefined);
        await vi.advanceTimersByTimeAsync(100);
        vi.mocked(publisher.publish).mockClear();
        manager.setGuestFocus(targetId, true, { byPerson });
        await vi.advanceTimersByTimeAsync(3000);
        return vi
          .mocked(publisher.publish)
          .mock.calls.some(([event]) => event === "browser.restore-host-focus");
      };

      await expect(asksForKeyboardBack(false)).resolves.toBe(true);
      await expect(asksForKeyboardBack(true)).resolves.toBe(false);
    });

    it("gives a page both presses of the command menu's chord, and the window the keys after the second", () => {
      const host = Object.assign(hostWith(1271), {
        isDestroyed: () => false,
      });
      const targetId = browserTargetOf(StoreId.newTabId());
      const manager = getBrowserViewManager();
      void manager.browser
        .createTarget(targetId, partition, { webContentsId: 1271 })
        .catch(() => undefined);
      const { guest } = attachGuest(host, targetId, 12_710);
      // The handler reads no more of a window than this.
      const window = {
        isDestroyed: () => false,
        isFocused: () => true,
        webContents: host,
      } as unknown as BrowserWindow;
      vi.spyOn(BrowserWindow, "fromWebContents").mockReturnValue(window);
      onTestFinished(() => {
        vi.mocked(BrowserWindow.fromWebContents).mockRestore();
      });
      Object.assign(guest, { getOSProcessId: () => 1 });
      manager.setGuestShown(targetId, true);
      const isMac = process.platform === "darwin";
      const reachesPage = (key: string, { isChord = false } = {}) => {
        const event = { preventDefault: vi.fn() };
        guest.emit("before-input-event", event, {
          alt: false,
          code: `Key${key.toUpperCase()}`,
          control: isChord && !isMac,
          isAutoRepeat: false,
          key,
          meta: isChord && isMac,
          modifiers: [],
          shift: false,
          type: "keyDown",
        });
        return event.preventDefault.mock.calls.length === 0;
      };

      expect(reachesPage("k", { isChord: true })).toBe(true);
      expect(reachesPage("k", { isChord: true })).toBe(true);
      expect(reachesPage("a")).toBe(false);
    });

    it("tells a page's window that the person types there, never what, and nothing of an agent's keys", () => {
      vi.useFakeTimers();
      onTestFinished(() => {
        vi.useRealTimers();
      });
      const host = Object.assign(hostWith(1281), { isDestroyed: () => false });
      vi.spyOn(BrowserWindow, "fromWebContents").mockReturnValue({
        isDestroyed: () => false,
        isFocused: () => true,
        webContents: host,
      } as unknown as BrowserWindow);
      onTestFinished(() => {
        vi.mocked(BrowserWindow.fromWebContents).mockRestore();
      });
      const targetId = browserTargetOf(StoreId.newTabId());
      const manager = getBrowserViewManager();
      void manager.browser
        .createTarget(targetId, partition, { webContentsId: 1281 })
        .catch(() => undefined);
      const { guest } = attachGuest(host, targetId, 12_810);
      Object.assign(guest, { getOSProcessId: () => 1 });
      manager.setGuestShown(targetId, true);
      const publish = vi.mocked(publisher.publish);
      const told = (key: string) => {
        publish.mockClear();
        guest.emit(
          "before-input-event",
          { preventDefault: vi.fn() },
          { key, modifiers: [], type: "keyDown" },
        );
        vi.advanceTimersByTime(1000);
        return publish.mock.calls.filter(
          ([event]) => event === "browser.page-typed",
        );
      };

      expect(told("s")).toEqual([["browser.page-typed", { targetId }]]);
      expect(told("Meta")).toEqual([]);
      sendingAgentKeys(guest as unknown as WebContents, () => {
        expect(told("s")).toEqual([]);
      });
    });

    it("asks to leave only in a page a window shows, not one out of sight", async () => {
      const shown = hostWith(1301);
      const manager = getBrowserViewManager();
      const hidden = Object.assign(new EventEmitter(), { id: 1302 });
      manager.bindHost(hidden as unknown as WebContents, { isHidden: true });
      const onScreen = browserTargetOf(StoreId.newTabId());
      const outOfSight = browserTargetOf(StoreId.newTabId());
      void manager.browser
        .createTarget(onScreen, partition, { webContentsId: 1301 })
        .catch(() => undefined);
      attachGuest(shown, onScreen, 13001);
      void manager.browser
        .createTarget(outOfSight, partition, { webContentsId: 1302 })
        .catch(() => undefined);
      attachGuest(hidden, outOfSight, 13002);
      vi.mocked(closingPageMayAskToLeave).mockResolvedValue(true);
      vi.mocked(askBeforeClosingPage).mockClear();

      try {
        await expect(
          manager.askBeforeClosingPages({ targetIds: [onScreen, outOfSight] }),
        ).resolves.toBe(true);
        expect(
          vi
            .mocked(askBeforeClosingPage)
            .mock.calls.map(([, entry]) => entry.targetId),
        ).toEqual([onScreen]);
      } finally {
        vi.mocked(closingPageMayAskToLeave).mockResolvedValue(false);
        hidden.emit("destroyed");
      }
    });

    it("leaves a guest an agent has used where it is, until a window asks for it", async () => {
      const having = hostWith(601);
      hostWith(602);
      const manager = getBrowserViewManager();
      const targetId = browserTargetOf(StoreId.newTabId());
      void manager.browser
        .createTarget(targetId, partition, { webContentsId: 601 })
        .catch(() => undefined);
      attachGuest(having, targetId, 6001);
      await manager.browser
        .sendCommand(targetId, "Input.dispatchMouseEvent", {})
        .catch(() => undefined);

      void manager.browser
        .createTarget(targetId, partition, {
          take: "parked",
          webContentsId: 602,
        })
        .catch(() => undefined);
      expect(idsIn(601)).toContain(targetId);

      // Long after its last command, what the agent did there is still there.
      vi.advanceTimersByTime(30_001);
      void manager.browser
        .createTarget(targetId, partition, {
          take: "parked",
          webContentsId: 602,
        })
        .catch(() => undefined);
      expect(idsIn(601)).toContain(targetId);
      expect(manager.getTargetsElsewhere(602)).toContainEqual({
        canTake: false,
        isInUse: true,
        targetId,
      });

      void manager.browser
        .createTarget(targetId, partition, {
          take: "always",
          webContentsId: 602,
        })
        .catch(() => undefined);
      await vi.advanceTimersByTimeAsync(0);
      expect(idsIn(602)).toContain(targetId);
    });

    it("counts a page as used once an agent has clicked or typed in it, and not for being sent to an address", async () => {
      hostWith(701);
      const manager = getBrowserViewManager();
      const targetId = browserTargetOf(StoreId.newTabId());
      void manager.browser
        .createTarget(targetId, partition, { webContentsId: 701 })
        .catch(() => undefined);

      await manager.browser
        .sendCommand(targetId, "Page.navigate", { url: "https://example.com" })
        .catch(() => undefined);
      expect(manager.isPageUsed([targetId])).toBe(false);

      await manager.browser
        .sendCommand(targetId, "Input.dispatchMouseEvent", {})
        .catch(() => undefined);
      expect(manager.isPageUsed([targetId])).toBe(true);
    });

    it("goes on being watched when it is handed to another window, since the page goes on", async () => {
      hostWith(601);
      hostWith(602);
      const manager = getBrowserViewManager();
      const targetId = browserTargetOf(StoreId.newTabId());
      void manager.browser
        .createTarget(targetId, partition, { webContentsId: 601 })
        .catch(() => undefined);
      const gone = vi.fn();
      manager.onTargetDestroyed(targetId, gone);

      void manager.handOffGuest(targetId, 602);
      await vi.advanceTimersByTimeAsync(0);
      expect(gone).not.toHaveBeenCalled();

      void manager.browser.closeTarget(targetId).catch(() => undefined);
      await vi.advanceTimersByTimeAsync(0);
      expect(gone).toHaveBeenCalledTimes(1);
    });

    it("tells an open whose tab was closed from one whose guest went by itself", async () => {
      const host = hostWith(651);
      const { browser } = getBrowserViewManager();
      const opening = (id: number) => {
        const targetId = browserTargetOf(StoreId.newTabId());
        const opened = browser
          .createTarget(targetId, partition, { webContentsId: 651 })
          .catch((error: unknown) => error);
        return { opened, targetId, ...attachGuest(host, targetId, id) };
      };

      const closed = opening(6501);
      void browser.closeTarget(closed.targetId);
      expect(await closed.opened).toBeInstanceOf(TargetClosedError);

      const crashed = opening(6502);
      crashed.guest.emit("render-process-gone");
      const failure = await crashed.opened;
      expect(failure).toBeInstanceOf(Error);
      expect(failure).not.toBeInstanceOf(TargetClosedError);
    });

    it.each([
      { stopped: "once it is under way", first: false },
      { stopped: "before main got to it", first: true },
    ])(
      "ends a watch for its end stopped $stopped, so the call the host made of it ends too",
      async ({ first }) => {
        hostWith(641);
        const manager = getBrowserViewManager();
        const targetId = browserTargetOf(StoreId.newTabId());
        void manager.browser
          .createTarget(targetId, partition, { webContentsId: 641 })
          .catch(() => undefined);
        const stop = new AbortController();
        if (first) {
          stop.abort();
        }
        let ended: unknown;
        manager.browser.whenTargetDestroyed(targetId, stop.signal).then(
          () => {
            ended = "destroyed";
          },
          (error: unknown) => {
            ended = error;
          },
        );

        stop.abort();
        await vi.advanceTimersByTimeAsync(0);

        expect(ended).toMatchObject({ cause: stop.signal.reason });
      },
    );

    it("sends nothing to a page as it closes, so what its watchers send as they hear it go wakes nothing", async () => {
      const host = hostWith(621);
      const manager = getBrowserViewManager();
      const targetId = browserTargetOf(StoreId.newTabId());
      void manager.browser
        .createTarget(targetId, partition, { webContentsId: 621 })
        .catch(() => undefined);
      attachGuest(host, targetId, 6201);
      const sent: Promise<unknown>[] = [];
      manager.onTargetDestroyed(targetId, () => {
        sent.push(manager.browser.sendCommand(targetId, "Fetch.disable", {}));
      });

      await manager.browser.closeTarget(targetId);

      expect(sent).toHaveLength(1);
      await expect(sent[0]).rejects.toThrow("Browser target closing");
    });

    it("wakes a page resting in a covered window for an agent's command", async () => {
      const host = hostWith(623);
      const manager = getBrowserViewManager();
      const targetId = browserTargetOf(StoreId.newTabId());
      void manager.browser
        .createTarget(targetId, partition, { webContentsId: 623 })
        .catch(() => undefined);
      const { guest } = attachGuest(host, targetId, 6203);
      guests.track(guest as unknown as WebContents, "webview");
      const throttle = vi.fn();
      Object.assign(guest, {
        isAudioMuted: () => true,
        isCurrentlyAudible: () => false,
        getOSProcessId: () => 1,
        getURL: () => "https://example.com/",
        isDevToolsOpened: () => false,
        setBackgroundThrottling: throttle,
      });
      manager.setGuestShown(targetId, true);
      manager.setWindowInView(623, false);
      await vi.advanceTimersByTimeAsync(5000);
      expect(throttle.mock.calls).toEqual([[true]]);

      void manager.browser
        .sendCommand(targetId, "Runtime.evaluate", { expression: "1" })
        .catch(() => undefined);
      expect(throttle.mock.calls).toEqual([[true], [false]]);
      // The command only read the page, and still keeps it awake.
      await vi.advanceTimersByTimeAsync(20_000);
      expect(throttle.mock.calls).toEqual([[true], [false]]);
    });

    it("lets a closing tab's page run its leave handlers before its guest goes", async () => {
      const host = hostWith(631);
      const manager = getBrowserViewManager();
      const targetId = browserTargetOf(StoreId.newTabId());
      void manager.browser
        .createTarget(targetId, partition, { webContentsId: 631 })
        .catch(() => undefined);
      const { close, guest } = attachGuest(host, targetId, 6301, {
        live: true,
      });
      const gone = vi.fn();

      void manager.browser.closeTarget(targetId).then(gone);
      await vi.advanceTimersByTimeAsync(0);
      expect(close).toHaveBeenCalledWith({ waitForBeforeUnload: true });
      expect(gone).not.toHaveBeenCalled();

      guest.emit("destroyed");
      await vi.advanceTimersByTimeAsync(0);
      expect(gone).toHaveBeenCalledOnce();
    });

    it("detaches a closing page's debugger as the page closes, telling its watchers once", async () => {
      const host = hostWith(661);
      const manager = getBrowserViewManager();
      const targetId = browserTargetOf(StoreId.newTabId());
      void manager.browser
        .createTarget(targetId, partition, { webContentsId: 661 })
        .catch(() => undefined);
      const { debugger: pageDebugger, guest } = attachGuest(
        host,
        targetId,
        6601,
        { live: true, withDebugger: true },
      );
      const detached = vi.fn();
      await hearDetach(manager, targetId, detached);
      if (!("attach" in pageDebugger)) {
        throw new Error("expected a debugger that attaches");
      }
      expect(pageDebugger.isAttached()).toBe(true);
      const gone = vi.fn();

      void manager.browser.closeTarget(targetId).then(gone);
      await vi.advanceTimersByTimeAsync(0);
      // Electron's close: "close", then the guest's JS object goes.
      guest.emit("close");
      expect(pageDebugger.detach).toHaveBeenCalledOnce();
      expect(pageDebugger.isAttached()).toBe(false);

      guest.emit("destroyed");
      await vi.advanceTimersByTimeAsync(0);
      expect(gone).toHaveBeenCalledOnce();
      expect(detached).toHaveBeenCalledOnce();
      expect(pageDebugger.attach).toHaveBeenCalledOnce();
    });

    it("closes a closing window's pages, and mounts none there again", async () => {
      const closing = hostWith(651);
      const staying = hostWith(652);
      const manager = getBrowserViewManager();
      const inClosing = browserTargetOf(StoreId.newTabId());
      const inStaying = browserTargetOf(StoreId.newTabId());
      const mountedLate = browserTargetOf(StoreId.newTabId());
      for (const [targetId, webContentsId] of [
        [inClosing, 651],
        [inStaying, 652],
        [mountedLate, 651],
      ] as const) {
        void manager.browser
          .createTarget(targetId, partition, { webContentsId })
          .catch(() => undefined);
      }
      const closed = attachGuest(closing, inClosing, 6501, { live: true });
      const kept = attachGuest(staying, inStaying, 6502, { live: true });

      closed.close.mockImplementation(() => closed.guest.emit("destroyed"));
      await manager.closePagesOfWindow(651);
      expect(closed.close).toHaveBeenCalledWith({ waitForBeforeUnload: true });
      expect(kept.close).not.toHaveBeenCalled();

      const preventDefault = vi.fn();
      closing.emit(
        "will-attach-webview",
        { preventDefault },
        {},
        { partition: browserPartition(mountedLate), src: "about:blank" },
      );
      expect(preventDefault).toHaveBeenCalled();
    });

    it("brings a closed window's page back in the next one with the pages behind it, whatever the closing window asks for meanwhile", async () => {
      const closing = hostWith(654);
      const manager = getBrowserViewManager();
      const targetId = browserTargetOf(StoreId.newTabId());
      const open = (webContentsId: number) =>
        manager.browser
          .createTarget(targetId, partition, { webContentsId }, A_AND_B[1])
          .catch((error: unknown) => error);
      void open(654);
      const { close, guest } = attachGuest(closing, targetId, 6541, {
        ...visited,
        live: true,
      });
      close.mockImplementation(() => guest.emit("destroyed"));
      await manager.closePagesOfWindow(654);
      expect(await open(654)).toBeInstanceOf(TargetClosedError);
      expect(manager.keptPages()).toContain(targetId);
      closing.emit("destroyed");

      const next = hostWith(655);
      void open(655);
      const { restore } = attachGuest(next, targetId, 6551);
      expect(restore.mock.calls).toEqual([[visited]]);
    });

    it("mounts no page again once a quit closes them", async () => {
      const host = hostWith(653);
      const manager = getBrowserViewManager();
      const targetId = browserTargetOf(StoreId.newTabId());
      void manager.browser
        .createTarget(targetId, partition, { webContentsId: 653 })
        .catch(() => undefined);
      const mount = () => {
        const preventDefault = vi.fn();
        host.emit(
          "will-attach-webview",
          { preventDefault },
          {},
          { partition: browserPartition(targetId), src: "about:blank" },
        );
        return preventDefault;
      };

      void manager.closePagesForQuit();

      expect(mount()).toHaveBeenCalled();
    });

    it("drops a discarded tab's page without its leave handlers", async () => {
      const host = hostWith(641);
      const manager = getBrowserViewManager();
      const targetId = browserTargetOf(StoreId.newTabId());
      void manager.browser
        .createTarget(targetId, partition, { webContentsId: 641 })
        .catch(() => undefined);
      const { close } = attachGuest(host, targetId, 6401, { live: true });

      await manager.browser.discardTarget(targetId);

      expect(close).not.toHaveBeenCalled();
    });

    it("keeps a page the window shows by the time it would be unloaded", async () => {
      const host = hostWith(642);
      const manager = getBrowserViewManager();
      const targetId = browserTargetOf(StoreId.newTabId());
      void manager.browser
        .createTarget(targetId, partition, { webContentsId: 642 })
        .catch(() => undefined);
      attachGuest(host, targetId, 6402, { live: true });
      const isLive = () => manager.browser.getTargetMeta(targetId) !== null;

      // Brought up while its session storage was read.
      const unloaded = manager.browser.discardTarget(targetId);
      manager.setGuestShown(targetId, true);
      await unloaded;
      expect(isLive()).toBe(true);

      await manager.browser.discardTarget(targetId);
      expect(isLive()).toBe(true);

      manager.setGuestShown(targetId, false);
      await manager.browser.discardTarget(targetId);
      expect(isLive()).toBe(false);
    });

    it("tells an agent watching a page that it closed when it is handed to another window, so it attaches to the new one", async () => {
      hostWith(611);
      hostWith(612);
      const manager = getBrowserViewManager();
      const targetId = browserTargetOf(StoreId.newTabId());
      void manager.browser
        .createTarget(targetId, partition, { webContentsId: 611 })
        .catch(() => undefined);
      const detached = vi.fn();
      await hearDetach(manager, targetId, detached);

      void manager.handOffGuest(targetId, 612);
      await vi.advanceTimersByTimeAsync(0);

      expect(manager.isHostOf(612, targetId)).toBe(true);
      expect(detached).toHaveBeenCalledTimes(1);
    });

    it("hands a guest to another window even while its own shows it", async () => {
      hostWith(501);
      hostWith(502);
      const manager = getBrowserViewManager();
      const targetId = browserTargetOf(StoreId.newTabId());
      void manager.browser
        .createTarget(targetId, partition, { webContentsId: 501 })
        .catch(() => undefined);
      manager.setGuestShown(targetId, true);

      void manager.handOffGuest(targetId, 502);
      await vi.advanceTimersByTimeAsync(0);

      expect(idsIn(502)).toContain(targetId);
      expect(idsIn(501)).not.toContain(targetId);
      // The window it left is told nothing of it to show, so nothing can ask to
      // have it shown there instead.
      expect(manager.isHostOf(501, targetId)).toBe(false);
      expect(manager.isHostOf(502, targetId)).toBe(true);
    });

    /** A guest that may sleep: silent, with DevTools closed. */
    const quietGuest = (
      host: EventEmitter,
      targetId: BrowserTargetId,
      guestId: number,
      options?: { withDebugger?: boolean },
    ) => {
      const attached = attachGuest(host, targetId, guestId, options);
      guests.track(attached.guest as unknown as WebContents, "webview");
      Object.assign(attached.guest, {
        isAudioMuted: () => true,
        isCurrentlyAudible: () => false,
        isDevToolsOpened: () => false,
      });
      return attached;
    };

    it("tells what watches the guests as a guest sleeps, sounds, navigates, opens DevTools or is used by a person", () => {
      // Gone, so a person's input names no window in its log line.
      const host = Object.assign(hostWith(1461), { isDestroyed: () => true });
      const manager = getBrowserViewManager();
      const targetId = browserTargetOf(StoreId.newTabId());
      void manager.browser
        .createTarget(targetId, partition, { webContentsId: 1461 })
        .catch(() => undefined);
      const { guest } = quietGuest(host, targetId, 14601);
      const changed = vi.fn();
      const stop = manager.onGuestsChanged(changed);
      const tells = (change: () => void) => {
        changed.mockClear();
        change();
        return changed.mock.calls.length > 0;
      };

      expect({
        devTools: tells(() => guest.emit("devtools-opened")),
        loadFailed: tells(() =>
          // Called off, which asks nothing of the network.
          guest.emit("did-fail-load", {}, -3, "", "https://a.example/", true),
        ),
        movedInPage: tells(() =>
          guest.emit("did-navigate-in-page", {}, "https://a.example/#b", true),
        ),
        navigated: tells(() =>
          guest.emit(
            "did-frame-navigate",
            {},
            "https://a.example/",
            200,
            "OK",
            true,
            1,
            1,
          ),
        ),
        personInput: tells(() =>
          guest.emit(
            "before-mouse-event",
            {},
            { type: "mouseDown", x: 1, y: 1 },
          ),
        ),
        sleeps: tells(() => {
          manager.browser.sleepGuest(targetId);
        }),
        sound: tells(() =>
          guest.emit("audio-state-changed", { audible: false }),
        ),
      }).toEqual({
        devTools: true,
        loadFailed: true,
        movedInPage: true,
        navigated: true,
        personInput: true,
        sleeps: true,
        sound: true,
      });
      expect(manager.browser.isGuestAsleep(targetId)).toBe(true);

      stop();
      expect(tells(() => guest.emit("devtools-closed"))).toBe(false);
    });

    describe("a page agents were attached to", () => {
      const PUT_BACK = [
        ["Runtime.removeBinding", "frame-session"],
        ["Page.removeScriptToEvaluateOnNewDocument", undefined],
        ["Fetch.disable", undefined],
        ["Target.setAutoAttach", undefined],
      ];
      const work = path.join(os.tmpdir(), "linked-agent", "work");
      const outside = pathToFileURL(
        path.join(os.tmpdir(), "linked-agent", "elsewhere.txt"),
      ).href;
      let hostId = 1470;

      const nextWindow = () => {
        hostId += 1;
        return Object.assign(hostWith(hostId), {
          isDestroyed: () => false,
          isFocused: () => false,
        });
      };

      /** A page of a window's, as one run of the host reaches it. */
      const linkedPage = () => {
        const host = nextWindow();
        const manager = getBrowserViewManager();
        const targetId = browserTargetOf(StoreId.newTabId());
        void manager.browser
          .createTarget(targetId, partition, { webContentsId: hostId })
          .catch(() => undefined);
        const page = quietGuest(host, targetId, hostId * 10, {
          withDebugger: true,
        });
        const crash = new AbortController();
        const linked = manager.browserOverLink(crash.signal);
        // The manager's own link always has its capture rows.
        const capture = linked.capture!;
        return {
          /** Attaches an agent; answers what it sends, holds and leaves with. */
          attach: async () => {
            const attachment = randomUUID();
            const leaving = new AbortController();
            const agent = {
              hold: () => capture.hold(targetId, attachment),
              leaves: () => {
                leaving.abort();
              },
              saysFolders: () =>
                linked.setAgentFileRoots(targetId, attachment, [work]),
              send: (method: string, params: unknown, frameSession?: string) =>
                linked.sendCommand(
                  targetId,
                  method,
                  params,
                  frameSession,
                  undefined,
                  attachment,
                ),
            };
            await linked.attach(targetId, attachment, leaving.signal);
            await agent.saysFolders();
            return agent;
          },
          capture,
          crash: () => {
            crash.abort();
          },
          /** Has the guest's debugger attach a frame of the page under `sessionId`, or tell that it went. */
          frame: (change: "attached" | "detached", sessionId: string) => {
            if (!(page.debugger instanceof EventEmitter)) {
              throw new TypeError("the guest's debugger tells no events");
            }
            page.debugger.emit(
              "message",
              {},
              change === "attached"
                ? "Target.attachedToTarget"
                : "Target.detachedFromTarget",
              {
                sessionId,
                targetInfo: { targetId: `${sessionId}-id`, type: "iframe" },
              },
              "",
            );
          },
          linked,
          manager,
          targetId,
          ...page,
        };
      };
      type LinkedPage = ReturnType<typeof linkedPage>;
      type Guest = LinkedPage["guest"];

      /** Whether the page may take its tab to a file outside the agent's folders, as a link on it would. */
      const mayLeave = (guest: Guest) => {
        const preventDefault = vi.fn();
        guest.emit("will-frame-navigate", {
          isMainFrame: true,
          preventDefault,
          url: outside,
        });
        return preventDefault.mock.calls.length === 0;
      };

      /** What puts a page back of what a guest was sent, with the frame's session each went to. */
      const putBack = ({ sendCommand }: Pick<LinkedPage, "sendCommand">) =>
        sendCommand.mock.calls
          .map((call): [string, unknown] => [call[0], Reflect.get(call, 2)])
          .filter(([method]) => PUT_BACK.some(([undo]) => undo === method));

      it.each([
        { ending: "its agent leaves" },
        { ending: "the host crashes" },
        { ending: "another window takes it" },
      ])("is put back once $ending", async ({ ending }) => {
        const page = linkedPage();
        const { guest, manager, targetId } = page;
        const agent = await page.attach();
        await agent.send("Page.addScriptToEvaluateOnNewDocument", {
          source: "void 0",
        });
        await agent.send("Fetch.enable", {});
        await agent.send("Target.setAutoAttach", {
          autoAttach: true,
        });
        page.frame("attached", "frame-session");
        await agent.send(
          "Runtime.addBinding",
          { name: "toAgent" },
          "frame-session",
        );
        await agent.hold();
        const answered = withResolvers<{ identifier: string }>();
        page.sendCommand.mockImplementationOnce(() => answered.promise);
        void agent.send("Page.addScriptToEvaluateOnNewDocument", {
          source: "void 1",
        });
        await vi.advanceTimersByTimeAsync(0);
        page.sendCommand.mockClear();
        const isBusy = () => manager.browser.isGuestBusy(targetId);
        expect({ busy: isBusy(), mayLeave: mayLeave(guest) }).toEqual({
          busy: true,
          mayLeave: false,
        });

        let now: Pick<LinkedPage, "guest" | "sendCommand"> = page;
        if (ending === "its agent leaves") {
          agent.leaves();
        } else if (ending === "the host crashes") {
          page.crash();
        } else {
          const other = nextWindow();
          void manager.handOffGuest(targetId, hostId);
          await vi.advanceTimersByTimeAsync(0);
          now = quietGuest(other, targetId, hostId * 10);
          // Its answer came after the page went, to a guest it says nothing of.
          await agent.saysFolders();
        }
        await vi.advanceTimersByTimeAsync(0);

        // The other window's is a fresh guest, which nothing was left on.
        const undone = ending === "another window takes it" ? [] : PUT_BACK;
        expect(putBack(page)).toEqual(undone);
        expect({ busy: isBusy(), mayLeave: mayLeave(now.guest) }).toEqual({
          busy: false,
          mayLeave: true,
        });

        // What comes after nobody is there: an answer to a command of the
        // agent's, and a hold and a setting it asked for as it went.
        now.sendCommand.mockClear();
        answered.resolve({ identifier: "late" });
        await vi.advanceTimersByTimeAsync(0);
        expect(putBack(now)).toEqual(
          ending === "another window takes it" ? [] : [PUT_BACK[1]],
        );
        now.sendCommand.mockClear();
        await agent.hold();
        expect(isBusy()).toBe(false);
        await agent.send("Fetch.enable", {});
        await vi.advanceTimersByTimeAsync(0);
        expect(putBack(now)).toEqual([["Fetch.disable", undefined]]);
      });

      it("is sent nothing for a frame that went before its agent left", async () => {
        const page = linkedPage();
        const agent = await page.attach();
        for (const session of ["gone-session", "frame-session"]) {
          page.frame("attached", session);
          await agent.send("Fetch.enable", {}, session);
        }
        page.frame("detached", "gone-session");
        page.sendCommand.mockClear();

        agent.leaves();
        await vi.advanceTimersByTimeAsync(0);

        expect(putBack(page)).toEqual([["Fetch.disable", "frame-session"]]);
      });

      it("stays asleep as what its agent left is put back, and wakes for a command", async () => {
        const page = linkedPage();
        const { linked, manager, targetId } = page;
        const agent = await page.attach();
        await agent.send("Fetch.enable", {});
        manager.browser.sleepGuest(targetId);
        page.sendCommand.mockClear();

        agent.leaves();
        await vi.advanceTimersByTimeAsync(0);

        expect(putBack(page)).toEqual([["Fetch.disable", undefined]]);
        expect(manager.browser.isGuestAsleep(targetId)).toBe(true);
        void linked.sendCommand(targetId, "Runtime.evaluate", {
          expression: "1",
        });
        expect(manager.browser.isGuestAsleep(targetId)).toBe(false);
      });

      it("is put back as the agent that changed it leaves, with another still attached", async () => {
        const page = linkedPage();
        const { guest, manager, targetId } = page;
        const stays = await page.attach();
        const agent = await page.attach();
        await agent.send("Network.emulateNetworkConditions", { offline: true });
        await agent.hold();
        await stays.hold();
        page.sendCommand.mockClear();

        agent.leaves();
        await vi.advanceTimersByTimeAsync(0);
        expect(page.sendCommand.mock.calls).toEqual([
          [
            "Network.emulateNetworkConditions",
            expect.objectContaining({ offline: false }),
          ],
        ]);
        // The other's own folders and hold stay with it.
        expect(mayLeave(guest)).toBe(false);
        expect(manager.browser.isGuestBusy(targetId)).toBe(true);

        page.sendCommand.mockClear();
        stays.leaves();
        await vi.advanceTimersByTimeAsync(0);
        expect(page.sendCommand).not.toHaveBeenCalled();
        expect(mayLeave(guest)).toBe(true);
        expect(manager.browser.isGuestBusy(targetId)).toBe(false);
      });

      it.each([{ ending: "leaves" }, { ending: "goes with its host" }])(
        "keeps what two agents set until the last of them $ending",
        async ({ ending }) => {
          const page = linkedPage();
          const first = await page.attach();
          const second = await page.attach();
          await first.send("Fetch.enable", {});
          await second.send("Fetch.enable", {});
          page.sendCommand.mockClear();

          if (ending === "leaves") {
            first.leaves();
            first.leaves();
            await vi.advanceTimersByTimeAsync(0);
            expect(putBack(page)).toEqual([]);
            second.leaves();
          } else {
            page.crash();
          }
          await vi.advanceTimersByTimeAsync(0);
          expect(putBack(page)).toEqual([["Fetch.disable", undefined]]);
        },
      );

      it("takes the next agent while it answers nothing that puts it back", async () => {
        const page = linkedPage();
        const { guest, linked, targetId } = page;
        const agent = await page.attach();
        const answers = page.sendCommand.getMockImplementation();
        page.sendCommand.mockImplementation((method, params) =>
          method.startsWith("Fetch.")
            ? new Promise(() => undefined)
            : answers!(method, params),
        );
        void agent.send("Fetch.enable", {});
        await vi.advanceTimersByTimeAsync(0);

        agent.leaves();
        await vi.advanceTimersByTimeAsync(0);
        expect(putBack(page)).toEqual([["Fetch.disable", undefined]]);

        await page.attach();
        expect(mayLeave(guest)).toBe(false);
        await expect(
          linked.sendCommand(targetId, "Page.getLayoutMetrics", {}),
        ).resolves.toBeDefined();
      });

      it("has a late release of one agent's capture leave another's held", async () => {
        const page = linkedPage();
        const { capture, manager, targetId } = page;
        const one = await page.attach();
        const { hold: first } = await one.hold();
        one.leaves();
        const { hold: second } = await (await page.attach()).hold();
        const isBusy = () => manager.browser.isGuestBusy(targetId);

        capture.release(targetId, first);
        expect(isBusy()).toBe(true);
        capture.release(targetId, second);
        expect(isBusy()).toBe(false);
      });
    });

    it("tells what watches the guests after a link's navigation and capture holds, not after its other commands", async () => {
      const host = Object.assign(hostWith(1481), {
        isDestroyed: () => false,
        isFocused: () => false,
      });
      const manager = getBrowserViewManager();
      const targetId = browserTargetOf(StoreId.newTabId());
      void manager.browser
        .createTarget(targetId, partition, { webContentsId: 1481 })
        .catch(() => undefined);
      quietGuest(host, targetId, 14801);
      const linked = manager.browserOverLink(new AbortController().signal);
      const changed = vi.fn();
      const stop = manager.onGuestsChanged(changed);
      const tells = async (change: () => Promise<unknown> | void) => {
        changed.mockClear();
        await change();
        return changed.mock.calls.length > 0;
      };

      expect({
        evaluate: await tells(() =>
          linked.sendCommand(targetId, "Runtime.evaluate", {
            expression: "1",
          }),
        ),
        navigate: await tells(() =>
          linked.sendCommand(targetId, "Page.navigate", {
            url: "https://a.example/",
          }),
        ),
        hold: await tells(() => linked.capture?.hold(targetId, "agent")),
        release: await tells(() => linked.capture?.release(targetId, 0)),
      }).toEqual({
        evaluate: false,
        hold: true,
        navigate: true,
        release: true,
      });
      stop();
    });

    describe("keeping a spare guest for the next page tab", () => {
      beforeEach(() => {
        spareKeeping.on = true;
        spareKeeping.memory = "normal";
        vi.mocked(registerExtensionTab).mockClear();
      });
      afterEach(() => {
        spareKeeping.on = false;
      });

      const manager = getBrowserViewManager();
      /** A window with one page up, as a spare starts only once it has one. */
      const windowWithPage = (hostId: number) => {
        const host = hostWith(hostId);
        const page = browserTargetOf(StoreId.newTabId());
        void manager.browser
          .createTarget(page, partition, { webContentsId: hostId })
          .catch(() => undefined);
        attachGuest(host, page, hostId * 10);
        return { host, page };
      };
      const spareOf = (hostId: number) =>
        manager.getTargets(hostId).find((target) => target.spare)?.id;
      const listed = async () =>
        (await manager.browser.listTargets()).map((target) => target.id);

      it("starts none while switched off", async () => {
        spareKeeping.on = false;
        windowWithPage(1207);
        await vi.advanceTimersByTimeAsync(SPARE_DELAY_MS * 2);

        expect(spareOf(1207)).toBeUndefined();
        expect(vi.getTimerCount()).toBe(
          // The page's own attach deadline.
          1,
        );
      });

      it("starts one a while after a window's page comes up, and none for a spare window", async () => {
        const { page } = windowWithPage(1211);
        const spareWindow = Object.assign(new EventEmitter(), { id: 1212 });
        manager.bindHost(spareWindow as unknown as WebContents, {
          isSpare: () => true,
        });
        void manager.browser
          .createTarget(browserTargetOf(StoreId.newTabId()), partition, {
            webContentsId: 1212,
          })
          .catch(() => undefined);
        expect(spareOf(1211)).toBeUndefined();

        await vi.advanceTimersByTimeAsync(SPARE_DELAY_MS);

        const id = spareOf(1211);
        expect(id).toBeDefined();
        expect(id).not.toBe(page);
        expect(spareOf(1212)).toBeUndefined();
      });

      it("keeps a spare out of what lists the person's pages until a tab opens under its id", async () => {
        const { host } = windowWithPage(1221);
        hostWith(1222);
        await vi.advanceTimersByTimeAsync(SPARE_DELAY_MS);
        const id = spareOf(1221);
        if (id === undefined) {
          throw new Error("no spare started");
        }
        attachGuest(host, id, 12211);
        const seen = async () => ({
          askedBeforeClosing: vi
            .mocked(closingPageMayAskToLeave)
            .mock.calls.some(([guest]) => guest.id === 12211),
          elsewhere: manager
            .getTargetsElsewhere(1222)
            .some((target) => target.targetId === id),
          extensionTab: vi
            .mocked(registerExtensionTab)
            .mock.calls.some(([, targetId]) => targetId === id),
          listed: (await listed()).includes(id),
          spare: spareOf(1221) === id,
        });

        vi.mocked(closingPageMayAskToLeave).mockClear();
        await manager.askBeforeClosingPages({ hostId: 1221 });
        await manager.handOffGuestsOf(1221, 1222, []);
        // Handing the window's pages on left the spare where it was.
        expect(idsIn(1221)).toContain(id);
        expect(await seen()).toMatchInlineSnapshot(`
          {
            "askedBeforeClosing": false,
            "elsewhere": false,
            "extensionTab": false,
            "listed": false,
            "spare": true,
          }
        `);

        // The tab the window opened under the spare's id reaches main.
        await manager.browser.createTarget(id, partition, {
          webContentsId: 1221,
        });
        vi.mocked(closingPageMayAskToLeave).mockClear();
        await manager.askBeforeClosingPages({ hostId: 1221 });
        expect(await seen()).toMatchInlineSnapshot(`
          {
            "askedBeforeClosing": true,
            "elsewhere": true,
            "extensionTab": true,
            "listed": true,
            "spare": false,
          }
        `);
      });

      it("starts the next spare a while after a tab took the last", async () => {
        const { host } = windowWithPage(1231);
        await vi.advanceTimersByTimeAsync(SPARE_DELAY_MS);
        const first = spareOf(1231);
        if (first === undefined) {
          throw new Error("no spare started");
        }
        attachGuest(host, first, 12311);

        await manager.browser.createTarget(first, partition, {
          webContentsId: 1231,
        });
        expect(spareOf(1231)).toBeUndefined();
        await vi.advanceTimersByTimeAsync(SPARE_DELAY_MS);

        const next = spareOf(1231);
        expect(next).toBeDefined();
        expect(next).not.toBe(first);
        expect(idsIn(1231)).toContain(first);
      });

      it("closes a spare the window took whose tab never came, and keeps one whose tab did", async () => {
        const { host } = windowWithPage(1241);
        await vi.advanceTimersByTimeAsync(SPARE_DELAY_MS);
        const lost = spareOf(1241);
        if (lost === undefined) {
          throw new Error("no spare started");
        }
        attachGuest(host, lost, 12411);
        manager.spareTaken(lost);
        await vi.advanceTimersByTimeAsync(10_000);
        expect(idsIn(1241)).not.toContain(lost);

        await vi.advanceTimersByTimeAsync(SPARE_DELAY_MS);
        const kept = spareOf(1241);
        if (kept === undefined) {
          throw new Error("no spare started after the lost one");
        }
        attachGuest(host, kept, 12412);
        manager.spareTaken(kept);
        await manager.browser.createTarget(kept, partition, {
          webContentsId: 1241,
        });
        await vi.advanceTimersByTimeAsync(10_000);
        expect(idsIn(1241)).toContain(kept);
      });

      it("starts none while memory is short", async () => {
        spareKeeping.memory = "low";
        windowWithPage(1251);
        await vi.advanceTimersByTimeAsync(SPARE_DELAY_MS);

        expect(spareOf(1251)).toBeUndefined();
      });

      it("lets a window's spare go with it", async () => {
        const { host } = windowWithPage(1267);
        hostWith(1268);
        await vi.advanceTimersByTimeAsync(SPARE_DELAY_MS);
        const id = spareOf(1267);
        expect(id).toBeDefined();

        host.emit("destroyed");
        await vi.advanceTimersByTimeAsync(SPARE_DELAY_MS);

        expect(idsIn(1268)).not.toContain(id);
        expect(spareOf(1268)).toBeUndefined();
      });
    });

    it("brings a tab back on the next launch with the pages behind and ahead, and their state", async () => {
      const before = await launch(701);
      const targetId = browserTargetOf(StoreId.newTabId());
      const withState = {
        entries: [
          { title: "blank", url: "about:blank" },
          ...visited.entries.map((entry) => ({
            ...entry,
            pageState: "c3RhdGU=",
          })),
        ],
        index: 2,
      };
      void before.manager.browser
        .createTarget(targetId, partition, { webContentsId: 701 })
        .catch(() => undefined);
      attachGuest(before.host, targetId, 7010, withState);
      before.manager.saveHistoriesForQuit();

      const after = await launch(702);
      void after.manager.browser
        .createTarget(targetId, partition, { webContentsId: 702 }, A_AND_B[1])
        .catch(() => undefined);
      const { params, restore } = attachGuest(after.host, targetId, 7020);
      expect(restore.mock.calls).toEqual([
        [{ entries: withState.entries.slice(1), index: 1 }],
      ]);
      expect(params).not.toHaveProperty("src");
    });
  });
});
