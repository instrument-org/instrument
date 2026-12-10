import { type BrowserTargetId } from "@instrument-org/workspace/electron";
import { type Session } from "electron";
import { type ElectronChromeExtensions } from "electron-chrome-extensions";
import { beforeEach, describe, expect, it, vi } from "vitest";

interface FakeTab {
  id: number;
  isDestroyed: () => boolean;
  once: () => void;
  targetId: BrowserTargetId;
  windowId: number;
}

const tabs = new Map<number, FakeTab>();

vi.mock("electron", () => ({
  BrowserWindow: { fromId: () => ({ once: vi.fn() }) },
  webContents: { fromId: (id: number) => tabs.get(id) },
}));
vi.mock("@/electron-main/rpc/publisher", () => ({
  publisher: { publish: vi.fn() },
}));
vi.mock("@/electron-main/stores/workspace/browser-extensions", () => ({
  extensionRecord: () => ({ sidePanel: { openOnActionClick: true } }),
  updateExtensionRecord: vi.fn(),
}));
vi.mock("./log", () => ({ log: { info: vi.fn(), warn: vi.fn() } }));
vi.mock("./guest-registry", () => ({
  guests: {
    entryOf: (id: number) => {
      const tab = tabs.get(id);
      return tab ? { targetId: tab.targetId } : undefined;
    },
    records: () =>
      [...tabs.values()].map((tab) => ({
        contents: tab,
        entry: { targetId: tab.targetId },
      })),
  },
}));

const {
  answerSidePanelCalls,
  closeExtensionSidePanel,
  isExtensionSidePanelAt,
  listExtensionSidePanels,
} = await import("./extension-side-panels");

const EXTENSION = {
  id: "ext",
  manifest: { side_panel: { default_path: "panel.html" } },
  name: "Notes",
};
const PANEL_URL = "chrome-extension://ext/panel.html";

type Handler = (call: { extension: typeof EXTENSION }, asked?: unknown) => void;
const calls = new Map<string, Handler>();
const call = (name: string, asked: unknown) => {
  calls.get(name)?.({ extension: EXTENSION }, asked);
};

function addTab(id: number, windowId: number): BrowserTargetId {
  const targetId = `target-${id}` as BrowserTargetId;
  tabs.set(id, {
    id,
    isDestroyed: () => false,
    once: vi.fn(),
    targetId,
    windowId,
  });
  return targetId;
}

const extensions = {
  getTabDetails: (tab: FakeTab) => ({ windowId: tab.windowId }),
  handleApiCall: (name: string, handler: Handler) => {
    calls.set(name, handler);
  },
  sendExtensionEvent: vi.fn(),
  setActionClickHandler: vi.fn(),
};
// Fakes with only the members the module calls.
answerSidePanelCalls(
  extensions as unknown as ElectronChromeExtensions,
  {
    extensions: { getExtension: () => EXTENSION, on: vi.fn() },
  } as unknown as Session,
);

describe("extension side panels", () => {
  let a: BrowserTargetId;
  let b: BrowserTargetId;
  let other: BrowserTargetId;
  beforeEach(() => {
    for (const targetId of [a, b, other]) {
      if (targetId) {
        closeExtensionSidePanel(targetId);
      }
    }
    tabs.clear();
    a = addTab(1, 10);
    b = addTab(2, 10);
    other = addTab(3, 20);
  });

  it("keeps a panel opened in a tab beside every tab of its window", () => {
    call("sidePanel.open", { tabId: 1 });
    expect(isExtensionSidePanelAt(b, PANEL_URL)).toBe(true);
    expect(isExtensionSidePanelAt(other, PANEL_URL)).toBe(false);
    expect(listExtensionSidePanels(20)).toEqual([]);
    closeExtensionSidePanel(b);
    expect(isExtensionSidePanelAt(a, PANEL_URL)).toBe(false);
  });

  it("leaves out a tab the extension turned its panel off in", () => {
    call("sidePanel.open", { windowId: 10 });
    call("sidePanel.setOptions", { enabled: false, tabId: 2 });
    expect(listExtensionSidePanels(10)).toMatchObject([
      { hiddenIn: [b], key: "window:10", targetId: null },
    ]);
    expect(isExtensionSidePanelAt(a, PANEL_URL)).toBe(true);
  });

  it("opens a tab with options of its own for that tab alone", () => {
    call("sidePanel.open", { tabId: 1 });
    call("sidePanel.setOptions", { path: "other.html", tabId: 2 });
    call("sidePanel.open", { tabId: 2 });
    expect(isExtensionSidePanelAt(b, "chrome-extension://ext/other.html")).toBe(
      true,
    );
    closeExtensionSidePanel(b);
    expect(isExtensionSidePanelAt(b, PANEL_URL)).toBe(false);
    expect(isExtensionSidePanelAt(a, PANEL_URL)).toBe(true);
  });
});
