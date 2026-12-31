import { DeviceIdSchema } from "@instrument-org/workspace/device";
import { beforeEach, describe, expect, it, vi } from "vitest";

/** A window of the app's, as the icon reads it: up or not, with its events. */
interface FakeWindow {
  emit: (event: string) => void;
  hide: () => void;
  isDestroyed: () => boolean;
  isMinimized: () => boolean;
  isVisible: () => boolean;
  on: (event: string, listener: () => void) => void;
  shown: boolean;
}

const state = vi.hoisted(() => ({
  backgroundChanged: [] as (() => void)[],
  /** Whether the Mac's Dock icon is there. */
  inDock: true,
  icons: [] as { destroyed: boolean }[],
  keepsRunning: true,
  /** How many times a person's quit was asked for. */
  quits: 0,
  /** The notifications put up, as the system was handed them. */
  notices: [] as { body: string; title: string }[],
  /** How many chats this computer runs on a schedule. */
  scheduled: 0,
  stoppedForGood: [] as (() => void)[],
  windows: [] as FakeWindow[],
}));

function fakeWindow(shown: boolean): FakeWindow {
  const listeners = new Map<string, (() => void)[]>();
  const window: FakeWindow = {
    emit: (event) => {
      for (const listener of listeners.get(event) ?? []) {
        listener();
      }
    },
    hide: () => {
      window.shown = false;
    },
    isDestroyed: () => false,
    isMinimized: () => false,
    isVisible: () => window.shown,
    on: (event, listener) => {
      listeners.set(event, [...(listeners.get(event) ?? []), listener]);
    },
    shown,
  };
  return window;
}

vi.mock("electron", () => {
  class Tray {
    readonly icon = { destroyed: false };
    constructor() {
      state.icons.push(this.icon);
    }
    destroy() {
      this.icon.destroyed = true;
    }
    isDestroyed() {
      return this.icon.destroyed;
    }
    on() {}
    popUpContextMenu() {}
    setContextMenu() {}
    setImage() {}
    setToolTip() {}
  }
  const image = {
    addRepresentation: () => {},
    setTemplateImage: () => {},
    toPNG: () => Buffer.alloc(0),
  };
  return {
    app: {
      dock: {
        hide: () => {
          state.inDock = false;
        },
        isVisible: () => state.inDock,
        show: async () => {
          state.inDock = true;
        },
      },
      focus: () => {},
      getName: () => "Instrument",
      isHidden: () => false,
      on: () => {},
    },
    BrowserWindow: { getAllWindows: () => state.windows },
    Menu: { buildFromTemplate: () => ({ on: () => {}, popup: () => {} }) },
    nativeImage: { createFromPath: () => image },
    nativeTheme: { on: () => {}, shouldUseDarkColors: false },
    Notification: class {
      static isSupported = () => true;
      constructor(readonly options: { body: string; title: string }) {}
      on() {}
      show() {
        state.notices.push(this.options);
      }
    },
    Tray,
  };
});
vi.mock("../../../resources/menu-bar/idle-black.png?asset", () => ({
  default: "idle-black.png",
}));
vi.mock("../../../resources/menu-bar/idle-black@2x.png?asset", () => ({
  default: "idle-black@2x.png",
}));
vi.mock("../../../resources/menu-bar/idle-white.png?asset", () => ({
  default: "idle-white.png",
}));
vi.mock("../../../resources/menu-bar/idle-white@2x.png?asset", () => ({
  default: "idle-white@2x.png",
}));
vi.mock("../../../resources/menu-bar/working-black.png?asset", () => ({
  default: "working-black.png",
}));
vi.mock("../../../resources/menu-bar/working-black@2x.png?asset", () => ({
  default: "working-black@2x.png",
}));
vi.mock("../../../resources/menu-bar/working-white.png?asset", () => ({
  default: "working-white.png",
}));
vi.mock("../../../resources/menu-bar/working-white@2x.png?asset", () => ({
  default: "working-white@2x.png",
}));
vi.mock("@/electron-main/lib/electron-logger", () => ({
  logger: { scope: () => ({ info: () => {}, warn: () => {} }) },
}));
vi.mock("@/electron-main/lib/quit", () => ({
  isQuitApproved: () => false,
  requestQuitByPerson: async () => {
    state.quits += 1;
  },
}));
vi.mock("@/electron-main/lib/follow-host", () => ({ followHost: () => {} }));
vi.mock("@/electron-main/lib/workspace-host-client", () => ({
  hostClient: () => ({}),
}));
vi.mock("@/electron-main/lib/workspace-host-runs", () => ({
  onHostStoppedForGood: (listener: () => void) => {
    state.stoppedForGood.push(listener);
  },
}));
vi.mock("@/electron-main/stores/machine/preferences", () => ({
  getMachinePreferences: () => ({ onDidChange: () => {} }),
}));
vi.mock("@/electron-main/schedules/scheduled-here", () => ({
  countScheduledHere: () => state.scheduled,
}));
vi.mock("@/electron-main/stores/machine/state", () => ({
  getMachineState: () => ({ get: () => true, set: () => {} }),
}));
vi.mock("@/electron-main/windows/app-window", () => ({
  getAppWindows: () => state.windows,
  openAppNewScheduledChat: () => {},
  openAppScreen: () => {},
}));
vi.mock("@/electron-main/windows/ensure-foreground-visible", () => ({
  ensureForegroundWindowVisible: () => {},
}));
vi.mock("@/electron-main/windows/on-screen", () => ({
  isHeldOffScreen: () => false,
  keepsOffScreen: () => false,
  showHeldWindows: () => false,
}));
vi.mock("./keeps-running", () => ({
  keepsRunning: () => state.keepsRunning,
  onMayRunInBackgroundChange: (listener: () => void) => {
    state.backgroundChanged.push(listener);
  },
}));
// The desktop has a tray host at once, so the icon is made on Linux too.
vi.mock("./tray-host", () => ({
  trayHostPresent: async () => true,
  watchTrayHost: ({
    onFound,
    setShowing,
  }: {
    onFound: () => void;
    setShowing: (showing: boolean) => void;
  }) => ({
    check: async () => {
      setShowing(true);
      onFound();
      return true;
    },
    stop: () => {},
  }),
}));
vi.mock("./tray-view", () => ({
  trayView: () => ({ icon: "idle", sections: [] }),
}));

const { settleDock, startTray } = await import("./tray");
const { quitFromAppMenu, setChatsStopped } = await import("./tray-up");
const { noteStarting } = await import("@/electron-main/lib/workspace-run");

beforeEach(() => {
  vi.useFakeTimers();
  state.inDock = true;
});

// First, before a test starts the icon: whether it is up is the module's.
describe.runIf(process.platform === "darwin")(
  "the Dock icon at a launch whose windows wait hidden",
  () => {
    it("goes once the workspace's start has put the menu bar icon up", async () => {
      state.windows = [fakeWindow(false)];
      let started = () => {};
      noteStarting(
        new Promise<void>((resolve) => {
          started = resolve;
        }),
      );
      // The launch restores its windows while the workspace starts.
      const settled = settleDock();
      await vi.advanceTimersByTimeAsync(10_000);
      expect(state.inDock).toBe(true);

      startTray({
        deviceId: DeviceIdSchema.parse("dev_00000001"),
        revealChat: () => {},
      });
      started();
      await settled;
      await vi.advanceTimersByTimeAsync(10_000);
      expect(state.inDock).toBe(false);
    });
  },
);

describe("the menu bar icon", () => {
  it("stays while no window is up as the last scheduled chat goes, and goes once one comes up", async () => {
    const closed = fakeWindow(false);
    state.windows = [closed];
    startTray({
      deviceId: DeviceIdSchema.parse("dev_00000001"),
      revealChat: () => {},
    });
    await vi.waitFor(() => {
      expect(state.icons.at(-1)?.destroyed).toBe(false);
    });
    const icon = state.icons.at(-1);

    state.keepsRunning = false;
    for (const changed of state.backgroundChanged) {
      changed();
    }
    expect(icon?.destroyed).toBe(false);

    closed.shown = true;
    closed.emit("show");
    expect(icon?.destroyed).toBe(true);
  });

  it.runIf(process.platform === "darwin")(
    "quits on Cmd+Q once no chat can run until a restart, and puts the windows away before that",
    () => {
      const window = fakeWindow(true);
      state.windows = [window];
      state.keepsRunning = true;
      startTray({
        deviceId: DeviceIdSchema.parse("dev_00000001"),
        revealChat: () => {},
      });

      quitFromAppMenu();
      expect([state.quits, window.shown]).toEqual([0, false]);

      window.shown = true;
      setChatsStopped(true);
      quitFromAppMenu();
      expect([state.quits, window.shown]).toEqual([1, true]);
      setChatsStopped(false);
    },
  );

  it("says the scheduled chats can't run once the workspace's process stops for good with no window up", () => {
    const window = fakeWindow(true);
    state.windows = [window];
    state.scheduled = 1;
    startTray({
      deviceId: DeviceIdSchema.parse("dev_00000001"),
      revealChat: () => {},
    });
    // This start's own listener: the test before started the icon too.
    const stopForGood = () => {
      state.stoppedForGood.at(-1)?.();
    };

    stopForGood();
    expect(state.notices).toEqual([]);

    window.shown = false;
    state.scheduled = 0;
    stopForGood();
    expect(state.notices).toEqual([]);

    state.scheduled = 1;
    stopForGood();
    expect(state.notices).toEqual([
      {
        body: "Instrument ran into a problem and can’t run your scheduled chats until it restarts.",
        title: "Instrument needs to restart",
      },
    ]);
  });
});
