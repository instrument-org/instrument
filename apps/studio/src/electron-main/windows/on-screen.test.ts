import type { BrowserWindow } from "electron";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const toolkit = vi.hoisted(() => ({ is: { dev: false } }));
vi.mock("@electron-toolkit/utils", () => toolkit);
vi.mock("electron", () => ({ default: {} }));

// How a window comes on screen decides whether booting or relaunching the app
// takes the keyboard from whatever the person is typing in. A development run
// relaunches on every main-process rebuild, and an agent's instance boots
// beside the person's own work, so neither may take focus; only a packaged
// build comes forward with it.

function fakeWindow() {
  const calls: string[] = [];
  const heard = new Map<string, () => void>();
  return {
    calls,
    focus: () => heard.get("focus")?.(),
    restore: () => heard.get("restore")?.(),
    window: {
      isDestroyed: () => false,
      maximize: () => calls.push("maximize"),
      minimize: () => calls.push("minimize"),
      moveTop: () => calls.push("moveTop"),
      once: (event: string, listener: () => void) => {
        calls.push(`once ${event}`);
        heard.set(event, listener);
      },
      setAlwaysOnTop: (flag: boolean, level?: string, relative?: number) => {
        calls.push(
          flag
            ? `setAlwaysOnTop ${String(level)} ${String(relative)}`
            : "setAlwaysOnTop off",
        );
      },
      show: () => calls.push("show"),
      showInactive: () => calls.push("showInactive"),
    },
  };
}

async function load({
  dev,
  env = {},
}: {
  dev: boolean;
  env?: Record<string, string>;
}) {
  toolkit.is.dev = dev;
  for (const [key, value] of Object.entries(env)) {
    vi.stubEnv(key, value);
  }
  return import("./on-screen");
}

beforeEach(() => {
  vi.resetModules();
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("putting a window on screen", () => {
  it("brings a packaged build's window forward with focus", async () => {
    const { putOnScreen } = await load({ dev: false });
    const { calls, window } = fakeWindow();
    putOnScreen(window);
    expect(calls).toEqual(["show"]);
  });

  it("brings a window up behind the other app in use when asked", async () => {
    const { putOnScreen } = await load({ dev: false });
    const { calls, window } = fakeWindow();
    putOnScreen(window, { behindOtherApps: true });
    expect(calls).not.toContain("show");
    expect(calls).toContain("showInactive");
  });

  it.runIf(process.platform === "darwin")(
    "lifts every window left behind other apps as one of them is focused, that one last",
    async () => {
      const { comeBackAsLeft, expectRestoredWindows, putOnScreen } = await load(
        { dev: false },
      );
      comeBackAsLeft("front");
      expectRestoredWindows(2);
      const order: string[] = [];
      const [first, second] = ["first", "second"].map((name) => {
        const fake = fakeWindow();
        fake.window.moveTop = () => order.push(name);
        putOnScreen(fake.window);
        return fake;
      });
      first?.focus();
      second?.focus();
      expect(order).toEqual(["second", "first"]);
      expect(second?.calls.at(-1)).toBe("setAlwaysOnTop off");
    },
  );

  it("brings a development run's window up without focus", async () => {
    const { putOnScreen } = await load({ dev: true });
    const { calls, window } = fakeWindow();
    putOnScreen(window, { maximized: true });
    expect(calls).toEqual(["maximize", "showInactive"]);
  });

  it("holds an agent's instance off screen until its Dock icon is clicked", async () => {
    const { isDrivenInstance, isHeldOffScreen, putOnScreen, showHeldWindows } =
      await load({ dev: true, env: { STUDIO_DRIVE_PURPOSE: "hotkeys" } });
    const { calls, window } = fakeWindow();
    putOnScreen(window, { maximized: true });
    expect(isDrivenInstance()).toBe(true);
    expect(calls).toEqual([]);
    expect(isHeldOffScreen(window)).toBe(true);

    expect(showHeldWindows()).toBe(true);
    expect(calls).toEqual(["maximize", "show"]);
    expect(isHeldOffScreen(window)).toBe(false);
    expect(showHeldWindows()).toBe(false);
  });

  it("puts an agent's instance booted with --visible up without focus", async () => {
    const { putOnScreen } = await load({
      dev: true,
      env: { STUDIO_DRIVE_PURPOSE: "hotkeys", STUDIO_DRIVE_VISIBLE: "1" },
    });
    const { calls, window } = fakeWindow();
    putOnScreen(window);
    expect(calls).toEqual(["showInactive"]);
  });

  it.each([
    [
      "darwin",
      [
        "maximize",
        "setAlwaysOnTop normal -1",
        "once focus",
        "showInactive",
        "setAlwaysOnTop off",
        "moveTop",
      ],
    ],
    ["win32", ["maximize", "showInactive"]],
  ] as const)(
    "brings a window left in view back on %s without focus, behind the app in use",
    async (platform, expected) => {
      const real = process.platform;
      Object.defineProperty(process, "platform", { value: platform });
      try {
        const { comeBackAsLeft, putOnScreen } = await load({ dev: false });
        comeBackAsLeft("front");
        const { calls, focus, window } = fakeWindow();
        putOnScreen(window, { maximized: true });
        // The first focus puts it back at the normal level, in front.
        focus();
        expect(calls).toEqual(expected);
      } finally {
        Object.defineProperty(process, "platform", { value: real });
      }
    },
  );

  it.each([
    ["minimized", ["once restore", "minimize"], false],
    ["hidden", [], true],
  ] as const)(
    "brings a packaged build's window back %s after an automatic restart",
    async (view, expected, held) => {
      const { comeBackAsLeft, isHeldOffScreen, putOnScreen } = await load({
        dev: false,
      });
      comeBackAsLeft(view);
      const first = fakeWindow();
      putOnScreen(first.window, { maximized: true });
      expect(first.calls).toEqual(expected);
      expect(isHeldOffScreen(first.window)).toBe(held);

      // Only the first window: a later one opens as on any launch.
      const later = fakeWindow();
      putOnScreen(later.window);
      expect(later.calls).toEqual(["show"]);
    },
  );

  it("maximizes a window brought back minimized as the person restores it", async () => {
    const { comeBackAsLeft, putOnScreen } = await load({ dev: false });
    comeBackAsLeft("minimized");
    const { calls, restore, window } = fakeWindow();
    putOnScreen(window, { maximized: true });
    restore();
    expect(calls).toEqual(["once restore", "minimize", "maximize"]);
  });

  it("ignores the agent's variables in a packaged build", async () => {
    const { isDrivenInstance, putOnScreen } = await load({
      dev: false,
      env: { STUDIO_DRIVE_PURPOSE: "hotkeys" },
    });
    const { calls, window } = fakeWindow();
    putOnScreen(window);
    expect(isDrivenInstance()).toBe(false);
    expect(calls).toEqual(["show"]);
  });
});

describe("whether a window has the keyboard", () => {
  const windowThat = ({
    childFocused = false,
    focused = false,
  }: {
    childFocused?: boolean;
    focused?: boolean;
  }) => {
    const child: Pick<BrowserWindow, "isFocused"> = {
      isFocused: () => childFocused,
    };
    return {
      // Only its focus is asked for.
      getChildWindows: () => [child as BrowserWindow],
      isFocused: () => focused,
    };
  };

  it("counts a window of its own over it, and nothing else", async () => {
    const { hasKeyboard } = await load({ dev: false });
    expect(
      [
        windowThat({ focused: true }),
        windowThat({ childFocused: true }),
        windowThat({}),
      ].map(hasKeyboard),
    ).toEqual([true, true, false]);
  });

  it("shows a window held off screen as one that has it", async () => {
    const { hasKeyboard } = await load({
      dev: true,
      env: { STUDIO_DRIVE_PURPOSE: "hotkeys" },
    });
    expect(hasKeyboard(windowThat({}))).toBe(true);
  });
});

describe("why a window is out of sight", () => {
  const windowThat = ({
    isMinimized = false,
    isVisible = true,
  }: {
    isMinimized?: boolean;
    isVisible?: boolean;
  }) => ({ isMinimized: () => isMinimized, isVisible: () => isVisible });

  it("says minimized, hidden, or nothing for a window on screen", async () => {
    const { outOfSightOf } = await load({ dev: false });
    expect(
      [
        windowThat({ isMinimized: true, isVisible: true }),
        windowThat({ isVisible: false }),
        windowThat({}),
      ].map(outOfSightOf),
    ).toEqual(["minimized", "hidden", undefined]);
  });

  it("counts an agent's instance's window held off screen as on screen, and not one minimized", async () => {
    const { outOfSightOf } = await load({
      dev: true,
      env: { STUDIO_DRIVE_PURPOSE: "hotkeys" },
    });
    expect(
      [windowThat({ isVisible: false }), windowThat({ isMinimized: true })].map(
        outOfSightOf,
      ),
    ).toEqual([undefined, "minimized"]);
  });
});
