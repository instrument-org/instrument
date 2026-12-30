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
import {
  type ComputerBackend,
  type ScreenMode,
  type WindowsCalls,
} from "./backend";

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
    helper,
    script = () => ok(""),
    undoing,
    ...backend
  }: Partial<ComputerBackend> & {
    helper?: (args: string[]) => RunResult;
    script?: (script: string, values: string[]) => RunResult;
    undoing?: true;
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
            appPid: 42,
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
          ...(helper && { helper: (words) => Promise.resolve(helper(words)) }),
          messagesDatabase: "",
          messagesHistory,
          safari,
          safariFolder: "",
          voiceMemos,
          voiceMemosRecordings: "",
          script: (text, values) => Promise.resolve(script(text, values)),
        },
        ...(undoing && { undoing }),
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

/** The value after `--<name>` in a helper command's words. */
const valueOf = (words: string[], name: string) =>
  words[words.indexOf(`--${name}`) + 1] ?? "";

const mode = (width: number, height: number, hz = 60, pixelWidth = width) => ({
  height,
  hz,
  pixelWidth,
  width,
});

/** A Mac whose displays are kept here, and the person's answer to keeping a change to them. */
function macDisplays({
  arrangement = "extend",
  connected = 2,
  keeps = true,
  modes,
}: {
  arrangement?: string;
  connected?: number;
  keeps?: boolean;
  modes: ScreenMode[];
}) {
  const state = { arrangement, mode: modes[0], tried: [] as string[][] };
  const helper = (words: string[]) => {
    if (words[0] === "displays") {
      const { mode: now } = state;
      return ok(
        JSON.stringify({
          arrangement: state.arrangement,
          connected,
          mode: now,
          modes,
        }),
      );
    }
    state.tried.push(words);
    if (keeps && words.includes("--arrangement")) {
      state.arrangement = valueOf(words, "arrangement");
    } else if (keeps) {
      state.mode = mode(
        Number(valueOf(words, "width")),
        Number(valueOf(words, "height")),
        Number(valueOf(words, "hz")),
        Number(valueOf(words, "pixel-width")),
      );
    }
    return ok(JSON.stringify({ kept: keeps }));
  };
  return { ...computer("system-settings", { helper }), state };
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

  it("tell two sound devices of one name apart", async () => {
    let now = "display-b";
    const { list, set } = computer("system-settings", {
      helper: (words) => {
        if (words[0] === "set-sound-device") {
          now = valueOf(words, "uid");
        }
        return ok(
          JSON.stringify({
            devices: [
              { name: "Display", uid: "display-b" },
              { name: "Headset", uid: "headset" },
              { name: "Display", uid: "display-a" },
            ],
            now,
          }),
        );
      },
    });
    expect(await list(["sound_output"])).toMatchObject([
      {
        choices: ["Display (2)", "Headset", "Display (1)"],
        value: "Display (2)",
      },
    ]);
    expect((await set({ sound_output: "Display (1)" })).changed).toHaveLength(
      1,
    );
    expect(now).toBe("display-a");
    expect((await set({ sound_output: "Display" })).changed).toEqual([]);
    expect(now).toBe("display-a");
  });

  it.each([
    [undefined, ["speakers", "volume"]],
    [true as const, ["volume", "speakers"]],
  ])(
    "go to the new speakers before their volume, and back after it (undoing: %s)",
    async (undoing, order) => {
      const done: string[] = [];
      let now = "old";
      let volume = "20 false";
      const { set } = computer("system-settings", {
        helper: (words) => {
          if (words[0] === "set-sound-device") {
            done.push("speakers");
            now = valueOf(words, "uid");
          }
          const devices = ["old", "new"].map((name) => ({ name, uid: name }));
          return ok(JSON.stringify({ devices, now }));
        },
        script: (_script, [value]) => {
          if (value !== undefined) {
            done.push("volume");
            volume = `${value} false`;
          }
          return ok(volume);
        },
        ...(undoing && { undoing }),
      });
      await set({ sound_output: "new", volume: 50 });
      expect(done).toEqual(order);
    },
  );

  it("name a resolution by its size, and by its rate where there are several", async () => {
    const { list, set, state } = macDisplays({
      modes: [
        mode(1512, 982, 60, 3024),
        mode(1512, 982, 120, 3024),
        mode(1512, 982, 60),
        mode(1800, 1169, 120, 3600),
        mode(1800, 1169, 60, 3600),
        mode(1920, 1080, 30),
      ],
    });
    expect(await list(["screen_resolution"])).toMatchObject([
      {
        choices: [
          "1512x982",
          "1512x982 low resolution",
          "1800x1169",
          "1920x1080",
        ],
        value: "1512x982 60 Hz",
      },
    ]);
    // Keeps the rate in use, so Undo comes back to the same one.
    expect((await set({ screen_resolution: "1800x1169" })).changed).toEqual([
      {
        after: {
          label: "1800 × 1169 at 60 Hz",
          value: '"1800x1169 60 Hz"',
        },
        before: { label: "1512 × 982 at 60 Hz", value: '"1512x982 60 Hz"' },
        id: "screen_resolution",
        title: "Resolution",
        undoable: true,
      },
    ]);
    // The agent hears that the person kept it, so it doesn't say it may go back.
    expect((await set({ screen_resolution: "1512x982 120 Hz" })).notes).toEqual(
      [expect.stringContaining("kept")],
    );
    expect(state.mode).toEqual(mode(1512, 982, 120, 3024));
    expect(
      (await set({ screen_resolution: "1512x982 low resolution" })).changed,
    ).toMatchObject([{ after: { label: "1512 × 982 (low resolution)" } }]);
    // At the one rate it has.
    await set({ screen_resolution: "1920x1080" });
    expect(state.mode).toEqual(mode(1920, 1080, 30));
    state.tried = [];
    expect(
      (await set({ screen_resolution: "1800x1169 75 Hz" })).notChanged,
    ).toMatchObject([{ why: "The main display has no 1800x1169 75 Hz." }]);
    expect(
      (await set({ screen_resolution: "640x480" })).notChanged,
    ).toMatchObject([{ why: expect.stringContaining("Not one of") }]);
    expect(state.tried).toEqual([]);
  });

  it("say a change to the displays the person didn't keep went back", async () => {
    const { set, state } = macDisplays({
      keeps: false,
      modes: [mode(2560, 1440), mode(1920, 1080)],
    });
    expect(
      await set({
        display_arrangement: "mirror",
        screen_resolution: "1920x1080",
      }),
    ).toEqual({
      changed: [],
      notChanged: ["display_arrangement", "screen_resolution"].map((id) => ({
        id,
        why: expect.stringContaining("went back by itself"),
      })),
    });
    expect(state.tried[1]).toEqual(
      expect.arrayContaining(["--app", "42", "--seconds", "20"]),
    );
  });

  it("mirror displays only where there are two, with Undo where all were extended", async () => {
    const modes = [mode(2560, 1440)];
    const both = macDisplays({ modes });
    expect((await both.set({ display_arrangement: "mirror" })).changed).toEqual(
      [
        {
          after: { label: "Mirrored", value: '"mirror"' },
          before: { label: "Extended", value: '"extend"' },
          id: "display_arrangement",
          title: "Displays",
          undoable: true,
        },
      ],
    );
    const some = macDisplays({ arrangement: "mixed", connected: 3, modes });
    expect(await some.set({ display_arrangement: "mirror" })).toMatchObject({
      changed: [{ undoable: false }],
      notes: [expect.stringContaining("Displays settings")],
    });
    const one = macDisplays({ arrangement: "one", connected: 1, modes });
    expect(await one.list(["display_arrangement"])).toMatchObject([
      { unavailable: "This computer has none to set.", value: null },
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
  const MODES = [mode(1920, 1080, 144), mode(1280, 720, 60)];

  /** A PC whose registry, taskbar and wallpaper are kept here. */
  function pc(registry: Record<string, number>, taskbar = 0) {
    const state = {
      mode: MODES[0] ?? null,
      picture: "C:\\old.jpg",
      registry,
      taskbar,
    };
    const told: string[] = [];
    const windows: WindowsCalls = {
      arrangement: () => ({ arrangement: "one", connected: 1 }),
      defaultPrinter: () => undefined,
      explorerChanged: () => told.push("explorer"),
      printers: () => [],
      registryNumber: (_key, name) => state.registry[name],
      resolution: () => ({ mode: state.mode, modes: MODES }),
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
    const tryDisplays: ComputerBackend["tryDisplays"] = async (change) => {
      if ("mode" in change) {
        state.mode = change.mode;
      }
      return true;
    };
    return {
      ...computer("windows-settings", { tryDisplays, windows }),
      state,
      told,
    };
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

  it("change the resolution once the person keeps it", async () => {
    const { set } = pc({});
    expect(
      (await set({ screen_resolution: "1280x720" })).changed,
    ).toMatchObject([
      { after: { label: "1280 × 720" }, before: { value: '"1920x1080"' } },
    ]);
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
