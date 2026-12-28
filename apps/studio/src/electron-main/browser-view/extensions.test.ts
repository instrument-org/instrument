import {
  type BrowserTargetId,
  browserTargetOf,
  StoreId,
} from "@instrument-org/workspace/electron";
import { type BaseWindow, type Session, type WebContents } from "electron";
import { EventEmitter } from "node:events";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { publisher } from "@/electron-main/rpc/publisher";
import { commandWindow } from "@/electron-main/windows/window-command";

import {
  enableBrowserExtensions,
  listenForExtensionCommands,
  registerExtensionTab,
  registerPopupTab,
  selectExtensionTab,
} from "./extensions";
import { guests } from "./guest-registry";

/** What the app answers the library with, as it hands it over. */
type Answers = {
  createWindow: (details: object) => Promise<unknown>;
  removeTab: (tab: WebContents) => void;
  selectTab: (tab: WebContents) => void;
};

const library = vi.hoisted(() => ({
  answers: undefined as unknown,
  /** The app window an extension's sign-in window goes with, read as one opens. */
  parentWindow: undefined as unknown,
}));
/** Each app window's page, by its id. */
const hosts = vi.hoisted(() => new Map<number, unknown>());

vi.mock("electron", async () => {
  const { EventEmitter: Emitter } = await import("node:events");
  class BaseWindow extends Emitter {
    destroy() {}
    isDestroyed = () => false;
  }
  return {
    app: new Emitter(),
    BaseWindow,
    BrowserWindow: {
      fromWebContents: ({ id }: { id: number }) =>
        hosts.has(id) ? { showing: id } : null,
      getFocusedWindow: () => ({ showing: "focused" }),
    },
    ipcMain: { handle: () => {}, removeHandler: () => {} },
    Menu: { getApplicationMenu: () => null },
    nativeTheme: new Emitter(),
    session: {},
    webContents: { fromId: (id: number) => hosts.get(id) },
    WebContentsView: class {},
  };
});
vi.mock("electron-chrome-extensions", () => ({
  ElectronChromeExtensions: class {
    constructor(answers: unknown) {
      library.answers = answers;
    }
    addTab() {}
    getActiveTab() {}
    getTabDetails() {
      return {};
    }
    handleApiCall() {}
    removeTab() {}
    selectTab() {}
  },
  setSessionPartitionResolver: () => {},
}));
vi.mock("electron-chrome-web-store", () => ({
  installChromeWebStore: () => Promise.resolve(),
}));
// What the app keeps and shows, and answers other calls with.
vi.mock("@/electron-main/stores/workspace/browser-extensions", () => ({
  extensionRecord: () => undefined,
}));
vi.mock("@/electron-main/stores/workspace/preferences", () => ({
  getWorkspacePreferences: () => ({ get: () => [] }),
}));
vi.mock("@/electron-main/windows/steps-window", () => ({}));
vi.mock("@/electron-main/windows/window-command", () => ({
  commandWindow: vi.fn(),
}));
vi.mock("@/electron-main/lib/actions", () => ({}));
vi.mock("./extension-bookmark-calls", () => ({
  answerBookmarkCalls: () => {},
}));
vi.mock("./extension-download-calls", () => ({
  answerDownloadCalls: () => {},
}));
vi.mock("./extension-history-calls", () => ({ answerHistoryCalls: () => {} }));
vi.mock("./extension-identity", () => ({
  answerIdentityCalls: (
    _extensions: unknown,
    _session: unknown,
    parentWindow: unknown,
  ) => {
    library.parentWindow = parentWindow;
  },
}));
vi.mock("./extension-side-panels", () => ({ answerSidePanelCalls: () => {} }));
vi.mock("./log", () => ({
  log: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));
vi.mock("@/electron-main/rpc/publisher", () => ({
  publisher: { publish: vi.fn(), subscribe: vi.fn() },
}));

/** An extension whose button has a shortcut. */
const vault = {
  id: "a".repeat(32),
  manifest: {
    commands: {
      _execute_action: { suggested_key: { default: "Alt+Shift+K" } },
    },
  },
  name: "Vault",
  version: "1",
};
const guestSession = {
  extensions: Object.assign(new EventEmitter(), {
    getAllExtensions: () => [],
    getExtension: (id: string) => (id === vault.id ? vault : null),
  }),
  serviceWorkers: new EventEmitter(),
};
enableBrowserExtensions(guestSession as unknown as Session, "/no-extensions");
const answers = library.answers as Answers;

/** The guest registry's record of each page. */
const records = new Map<number, unknown>();
vi.spyOn(guests, "get").mockImplementation(
  (id) => records.get(id) as ReturnType<typeof guests.get>,
);

/**
 * A page as far as the extensions ask of one, with no embedder, as a popup
 * shown as a tab has none: in the window its tab's entry names.
 */
function makePage({
  hostId = null,
  targetId = browserTargetOf(StoreId.newTabId()),
}: { hostId?: null | number; targetId?: BrowserTargetId } = {}) {
  const events = Object.assign(new EventEmitter(), {
    hostWebContents: null,
    id: records.size + 1,
    isDestroyed: () => false,
    session: guestSession,
  });
  records.set(events.id, { entry: { hostId, targetId } });
  return { events, page: events as unknown as WebContents, targetId };
}

/** What main published under an event's name. */
const published = (name: string) =>
  vi
    .mocked(publisher.publish)
    .mock.calls.flatMap(([event, sent]) => (event === name ? [sent] : []));

beforeEach(() => {
  vi.mocked(publisher.publish).mockClear();
});

describe("a page in a window an extension opened", () => {
  it("says it closed itself, though its tab is let go of as it closes", async () => {
    const beside = makePage();
    selectExtensionTab(beside.page);
    const opened = answers.createWindow({ url: "https://example.com/unlock" });
    const [asked] = published("browser.open-in-new-tab") as {
      tabId: StoreId.Tab;
    }[];
    const { events, page, targetId } = makePage({
      targetId: browserTargetOf(asked!.tabId),
    });
    const closedItself = vi.fn<(besideId: BrowserTargetId) => void>();
    // As the manager does: its listener on the page's close, added before the
    // page is registered, runs what registering it answered.
    let letGo = () => {};
    events.on("close", () => {
      letGo();
    });
    letGo = registerExtensionTab(page, targetId, closedItself);
    await opened;

    events.emit("close");

    expect(closedItself.mock.calls).toEqual([[beside.targetId]]);
  });
});

describe("a popup shown as a tab", () => {
  it("is shown and closed in its window as an extension asks", () => {
    const { page, targetId } = makePage();
    // The library alone reads the window.
    registerPopupTab(page, {} as BaseWindow, targetId);

    answers.selectTab(page);
    expect(published("browser.show-page")).toEqual([{ targetId }]);
    answers.removeTab(page);
    expect(published("browser.close-page")).toEqual([{ targetId }]);
  });

  it("has an extension's button and its sign-in open in the popup's window", () => {
    guestSession.extensions.emit("extension-loaded", {}, vault);
    hosts.set(901, { id: 901, isDestroyed: () => false });
    const popup = makePage({ hostId: 901 });
    listenForExtensionCommands(popup.page);
    selectExtensionTab(popup.page);

    popup.events.emit(
      "before-input-event",
      { preventDefault: () => {} },
      {
        alt: true,
        code: "KeyK",
        control: false,
        key: "K",
        meta: false,
        shift: true,
        type: "keyDown",
      },
    );

    expect(vi.mocked(commandWindow).mock.calls).toEqual([
      [{ showing: 901 }, { extensionId: vault.id, type: "openExtensionPopup" }],
    ]);
    const parentWindow = library.parentWindow as () => unknown;
    expect(parentWindow()).toEqual({ showing: 901 });
  });
});
