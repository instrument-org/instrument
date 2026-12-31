import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { type RunResult } from "../mac-apps/backend";
import * as callList from "../mac-apps/call-list";
import * as mailAttachments from "../mac-apps/mail-attachments";
import * as messagesHistory from "../mac-apps/messages-history";
import * as safari from "../mac-apps/safari-library";
import * as voiceMemos from "../mac-apps/voice-memos-library";
import { MacosRefused } from "../mac-apps/tool";
import {
  COMPUTER_SETTINGS_APPS,
  ListSettingsAnswerSchema,
  SetSettingsAnswerSchema,
} from "./apps";
import { type ComputerBackend, type WindowsCalls } from "./backend";

const ok = (stdout: string): RunResult => ({ exitCode: 0, stderr: "", stdout });
const REFUSED: RunResult = {
  exitCode: 1,
  stderr: "execution error: Not authorized to send Apple events. (-1743)",
  stdout: "",
};

/** Calls the tools of one system's app on a computer that is all stand-ins. */
function computer(
  server: string,
  {
    script = () => ok(""),
    ...backend
  }: Partial<ComputerBackend> & {
    script?: (script: string, values: string[]) => RunResult;
  },
) {
  const app = COMPUTER_SETTINGS_APPS.find((each) => each.server === server);
  if (app === undefined) {
    throw new Error(`no ${server}`);
  }
  const call = async (name: string, args: Record<string, unknown>) => {
    const answer = app.tools
      .find((tool) => tool.name === name)
      ?.call(args, {
        app,
        backend: {
          computer: {
            program: () => Promise.resolve(ok("")),
            stayAwake: {
              start: () => Promise.resolve(),
              stop: () => Promise.resolve(),
              until: () => Promise.resolve(undefined),
            },
            ...backend,
          },
          callHistoryDatabase: "",
          callList,
          mailAttachments,
          mailSource: () => import("../mac-apps/mail-source"),
          messagesDatabase: "",
          messagesHistory,
          safari,
          safariFolder: "",
          voiceMemos,
          voiceMemosRecordings: "",
          script: (text, values) => Promise.resolve(script(text, values)),
        },
      });
    // A setting that doesn't take is read again until its time is up.
    const [answered] = await Promise.all([
      answer,
      vi.advanceTimersByTimeAsync(20_000),
    ]);
    return answered?.structured;
  };
  return {
    list: async (only: string[]) =>
      ListSettingsAnswerSchema.parse(await call("list_settings", { only }))
        .settings,
    set: async (args: Record<string, unknown>) =>
      SetSettingsAnswerSchema.parse(await call("set_settings", args)),
  };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("a Mac's settings", () => {
  it("say what changed only once it reads back", async () => {
    let dark = "false";
    const mac = computer("system-settings", {
      script: (script, [value]) => {
        if (value === undefined) {
          return ok(`${dark}\n`);
        }
        if (script.includes("dark mode")) {
          dark = value;
        }
        return ok("");
      },
    });
    expect(await mac.set({ dark_mode: true, hide_dock: false })).toEqual({
      changed: [
        {
          after: { label: "On", value: "true" },
          before: { label: "Off", value: "false" },
          id: "dark_mode",
          title: "Dark mode",
          undoable: true,
        },
      ],
      // Never written: this stand-in reads every switch as dark mode.
      notChanged: [
        {
          id: "hide_dock",
          why: "The computer accepted it and still says On.",
        },
      ],
    });
  });

  it("take a volume that settles on a step near it, and none from an output without one", async () => {
    let volume = "62 false";
    const mac = computer("system-settings", {
      script: (_script, [value]) => {
        if (value !== undefined) {
          volume = "31 false";
        }
        return ok(volume);
      },
    });
    expect((await mac.set({ volume: 30 })).changed).toMatchObject([
      { after: { value: "31" }, before: { value: "62" } },
    ]);
    // Near what is asked for, and never moved.
    expect((await mac.set({ volume: 30 })).notChanged).toMatchObject([
      { why: "The computer accepted it and still says 31%." },
    ]);
    volume = "missing value missing value";
    expect((await mac.set({ volume: 30 })).changed).toEqual([]);
    expect(await mac.list(["volume"])).toMatchObject([
      { unavailable: "This computer has none to set.", value: null },
    ]);
  });

  it("say a wallpaper changed that macOS names seconds later", async () => {
    let picture = "/a/old.jpg";
    const mac = computer("system-settings", {
      script: (_script, [next]) => {
        if (next !== undefined) {
          setTimeout(() => {
            picture = next;
          }, 4000);
        }
        return ok(JSON.stringify([picture]));
      },
    });
    expect((await mac.set({ wallpaper: "/a/new.jpg" })).changed).toMatchObject([
      { after: { label: "new.jpg" }, undoable: true },
    ]);
  });

  it("raise Finder's own refusal, but say it once something changed", async () => {
    let dark = "false";
    const refusedFor = (name: string) =>
      computer("system-settings", {
        script: (script, [value]) => {
          if (value === undefined) {
            return ok(dark);
          }
          if (script.includes(name)) {
            return REFUSED;
          }
          dark = value;
          return ok("");
        },
      });
    const refused = refusedFor("Finder").set({
      dark_mode: true,
      show_file_extensions: true,
    });
    await expect(refused).rejects.toMatchObject({
      app: { bundleId: "com.apple.finder", name: "Finder" },
    });
    await expect(refused).rejects.toBeInstanceOf(MacosRefused);
    expect(dark).toBe("false");

    const partly = await refusedFor("autohide").set({
      dark_mode: true,
      hide_dock: false,
    });
    expect(partly.changed).toHaveLength(1);
    expect(partly.notChanged).toMatchObject([
      { id: "hide_dock", why: expect.stringContaining("macOS keeps") },
    ]);
  });

  it.each([
    ["one picture on every screen", ["/a/one.jpg", "/a/one.jpg"], true],
    ["a different one on each", ["/a/one.jpg", "/a/two.jpg"], false],
    ["a folder it shuffles", ["/a/Pictures"], false],
    [
      "macOS's own moving one",
      ["/System/Library/CoreServices/DefaultDesktop.heic"],
      false,
    ],
  ])("undo a wallpaper only from %s", async (_case, before, undoable) => {
    let pictures = before;
    const mac = computer("system-settings", {
      script: (_script, [picture]) => {
        if (picture !== undefined) {
          // As macOS names it: with the folder a link leads to.
          pictures = [`/private${picture}`];
        }
        return ok(JSON.stringify(pictures));
      },
    });
    const { changed, notes } = await mac.set({ wallpaper: "/tmp/new.png" });
    expect(changed).toMatchObject([{ after: { label: "new.png" }, undoable }]);
    expect(notes === undefined).toBe(undoable);
  });

  it("refuse a printer that isn't here", async () => {
    let printer = "Office";
    const mac = computer("system-settings", {
      program: async (file, [flag, name = ""]) => {
        if (file.endsWith("lpoptions")) {
          printer = name;
        }
        return ok(
          flag === "-e"
            ? "Home\nOffice\n"
            : `system default destination: ${printer}\n`,
        );
      },
    });
    expect((await mac.set({ default_printer: "Den" })).notChanged).toEqual([
      { id: "default_printer", why: 'Not one of ["Home","Office"].' },
    ]);
    expect((await mac.set({ default_printer: "Home" })).changed).toMatchObject([
      { after: { value: '"Home"' }, before: { value: '"Office"' } },
    ]);
  });

  it("refuse a time to stay awake until that has passed", async () => {
    const start = vi.fn(() => Promise.resolve());
    const mac = computer("system-settings", {
      stayAwake: {
        start,
        stop: () => Promise.resolve(),
        until: () => Promise.resolve(undefined),
      },
    });
    const { notChanged } = await mac.set({
      stay_awake_until: "2020-01-01T15:00",
    });
    expect(notChanged).toMatchObject([{ id: "stay_awake_until" }]);
    expect(start).not.toHaveBeenCalled();
  });
});

describe("a PC's settings", () => {
  /** A PC whose registry, taskbar and wallpaper are kept here. */
  function pc(registry: Record<string, number>, taskbar = 0) {
    const state = { picture: "C:\\old.jpg", registry, taskbar };
    const told: string[] = [];
    const windows: WindowsCalls = {
      defaultPrinter: () => undefined,
      explorerChanged: () => told.push("explorer"),
      printers: () => [],
      registryNumber: (_key, name) => state.registry[name],
      setDefaultPrinter: () => {},
      setMuted: () => {},
      setRegistryNumber: (_key, name, value) => {
        state.registry[name] = value;
      },
      setTaskbarState: (next) => {
        state.taskbar = next;
      },
      setVolume: () => {},
      setWallpaper: (picture) => {
        state.picture = picture;
        state.registry.EnabledState = 0;
      },
      settingChanged: (area) => told.push(area),
      taskbarState: () => state.taskbar,
      volume: () => undefined,
      wallpaper: () => state.picture,
    };
    return { ...computer("windows-settings", { windows }), state, told };
  }

  it("darken the apps and the taskbar together, and tell the windows", async () => {
    const both = pc({ AppsUseLightTheme: 1, SystemUsesLightTheme: 1 });
    expect((await both.set({ dark_mode: true })).changed).toMatchObject([
      { undoable: true },
    ]);
    expect(both.state.registry).toEqual({
      AppsUseLightTheme: 0,
      SystemUsesLightTheme: 0,
    });
    expect(both.told).toEqual(["ImmersiveColorSet"]);

    const mixed = pc({ AppsUseLightTheme: 1, SystemUsesLightTheme: 0 });
    expect((await mixed.set({ dark_mode: true })).changed).toMatchObject([
      { undoable: false },
    ]);
  });

  it("show file extensions where Windows has never been told to", async () => {
    const { set, state, told } = pc({});
    expect((await set({ show_file_extensions: true })).changed).toMatchObject([
      { after: { label: "On" }, before: { label: "Off" } },
    ]);
    expect(state.registry.HideFileExt).toBe(0);
    expect(told).toEqual(["explorer"]);
  });

  it("hide the taskbar without touching the rest of its state", async () => {
    const { set, state } = pc({}, 2);
    await set({ hide_taskbar: true });
    expect(state.taskbar).toBe(3);
  });

  it("offer no undo for a wallpaper that turned Windows Spotlight off", async () => {
    const plain = await pc({ EnabledState: 0 }).set({ wallpaper: "C:\\n.jpg" });
    expect(plain).toMatchObject({ changed: [{ undoable: true }] });
    expect(plain.notes).toBeUndefined();

    const spotlight = await pc({ EnabledState: 1 }).set({
      wallpaper: "C:\\n.jpg",
    });
    expect(spotlight).toMatchObject({
      changed: [{ undoable: false }],
      notes: [expect.stringContaining("Windows Spotlight")],
    });
  });
});
