import { type BrowserTargetId } from "@instrument-org/workspace/electron";
import { browserTargetOf, StoreId } from "@instrument-org/workspace/electron";
import { type Session, type WebContents } from "electron";
import { EventEmitter } from "node:events";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { publisher } from "@/electron-main/rpc/publisher";

import {
  enableBrowserExtensions,
  registerExtensionTab,
  selectExtensionTab,
} from "./extensions";
import { guests } from "./guest-registry";

/** What the app answers the library with, as it hands it over. */
type Answers = {
  createWindow: (details: object) => Promise<unknown>;
};

const library = vi.hoisted(() => ({ answers: undefined as unknown }));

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
      fromWebContents: () => null,
      getFocusedWindow: () => ({}),
    },
    ipcMain: { handle: () => {}, removeHandler: () => {} },
    Menu: { getApplicationMenu: () => null },
    nativeTheme: new Emitter(),
    session: {},
    webContents: { fromId: () => undefined },
    WebContentsView: class {},
  };
});
vi.mock("electron-chrome-extensions", () => ({
  ElectronChromeExtensions: class {
    constructor(answers: unknown) {
      library.answers = answers;
    }
    addTab() {}
    handleApiCall() {}
    removeTab() {}
    selectTab() {}
  },
  setSessionPartitionResolver: () => {},
}));
vi.mock("electron-chrome-web-store", () => ({
  installChromeWebStore: () => Promise.resolve(),
}));
// What the app keeps and shows, which none of these asks for.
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
vi.mock("./extension-side-panels", () => ({ answerSidePanelCalls: () => {} }));
vi.mock("./log", () => ({
  log: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));
vi.mock("@/electron-main/rpc/publisher", () => ({
  publisher: { publish: vi.fn(), subscribe: vi.fn() },
}));

const guestSession = {
  extensions: Object.assign(new EventEmitter(), {
    getAllExtensions: () => [],
    getExtension: () => null,
  }),
  serviceWorkers: new EventEmitter(),
};
enableBrowserExtensions(guestSession as unknown as Session, "/no-extensions");
const answers = library.answers as Answers;

let nextId = 1;
/** A page as far as the extensions ask of one, tracked as its tab's guest. */
function makePage(targetId = browserTargetOf(StoreId.newTabId())) {
  const page = Object.assign(new EventEmitter(), {
    hostWebContents: null,
    id: nextId++,
    isDestroyed: () => false,
    session: guestSession,
  }) as unknown as WebContents;
  return { page, targetId };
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
    vi.spyOn(guests, "get").mockReturnValue({
      entry: { targetId: beside.targetId },
    } as ReturnType<typeof guests.get>);
    selectExtensionTab(beside.page);
    const opened = answers.createWindow({ url: "https://example.com/unlock" });
    const [asked] = published("browser.open-in-new-tab") as {
      tabId: StoreId.Tab;
    }[];
    const { page, targetId } = makePage(browserTargetOf(asked!.tabId));
    const closedItself = vi.fn<(besideId: BrowserTargetId) => void>();
    // As the manager does: its listener on the page's close, added before the
    // page is registered, runs what registering it answered.
    let letGo = () => {};
    (page as unknown as EventEmitter).on("close", () => {
      letGo();
    });
    letGo = registerExtensionTab(page, targetId, closedItself);
    await opened;

    (page as unknown as EventEmitter).emit("close");

    expect(closedItself.mock.calls).toEqual([[beside.targetId]]);
  });
});
