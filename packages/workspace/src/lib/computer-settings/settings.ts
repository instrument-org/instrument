import { shownName } from "@instrument-org/shared";
import { z } from "zod";

import { runScript, ToolRefusal } from "../mac-apps/tool";
import {
  ARRANGEMENT,
  ARRANGEMENT_LABELS,
  isResolution,
  KEEP_DISPLAYS_SECONDS,
  RESOLUTION,
  resolutionChoice,
  resolutionLabel,
} from "./displays";
import {
  type ComputerSetting,
  defineSetting,
  type SettingContext,
  type SettingWay,
  windowsCalls,
} from "./setting";
import { soundDevice } from "./sound-devices";

export const FINDER = { bundleId: "com.apple.finder", name: "Finder" };

/** The answer of an AppleScript, its values handed over as `argv`. */
function script(
  on: SettingContext,
  body: string,
  values: string[] = [],
): Promise<string> {
  return runScript(on, `on run argv\n${body}\nend run`, values);
}

/** An on or off preference System Events has, read and set by it. */
function scriptedSwitch(title: string, property: string): SettingWay<boolean> {
  return {
    read: async (on) => ({
      value:
        (await script(
          on,
          `tell application "System Events" to return (${property}) as text`,
        )) === "true",
    }),
    title,
    write: async (on, value) => {
      await script(
        on,
        `tell application "System Events" to set ${property} to ((item 1 of argv) is "true")`,
        [String(value)],
      );
    },
  };
}

/** One of the Mac's programs' answer, or its own words for why it failed. */
async function program(
  on: SettingContext,
  file: string,
  args: string[],
): Promise<string> {
  const { exitCode, stderr, stdout } = await on.computer.program(
    file,
    args,
    on.signal,
  );
  if (exitCode !== 0) {
    throw new ToolRefusal(stderr.trim() || `${file} failed.`);
  }
  return stdout.trim();
}

const onOff = (value: boolean) => (value ? "On" : "Off");
const percent = (value: number) => `${value}%`;
const switchTakes = (what: string) => z.boolean().describe(what);
const percentTakes = (what: string) =>
  z.number().int().min(0).max(100).describe(what);

/** A level the system keeps in steps of its own, so it reads back near what was asked for. */
const isNear = (read: number, wanted: number) => Math.abs(read - wanted) <= 3;

/** The volume and mute as AppleScript has them, undefined where the output has neither (a monitor with its own). */
async function macVolume(on: SettingContext) {
  const answer = await script(
    on,
    `set now to get volume settings
return ((output volume of now) as text) & " " & ((output muted of now) as text)`,
  );
  const read = /^(?<level>\d+) (?<muted>true|false)$/.exec(answer)?.groups;
  return read && { level: Number(read.level), muted: read.muted === "true" };
}

const PERSONALIZE = String.raw`Software\Microsoft\Windows\CurrentVersion\Themes\Personalize`;
const EXPLORER = String.raw`Software\Microsoft\Windows\CurrentVersion\Explorer\Advanced`;
const SPOTLIGHT = String.raw`Software\Microsoft\Windows\CurrentVersion\DesktopSpotlight\Settings`;

const TASKBAR_HIDES = 1;

/** Every screen's picture, the main one's first, `null` for one with none. */
const READ_WALLPAPER = `ObjC.import("AppKit");
function run() {
  const workspace = $.NSWorkspace.sharedWorkspace;
  return JSON.stringify($.NSScreen.screens.js.map((screen) => {
    const picture = workspace.desktopImageURLForScreen(screen);
    return picture.isNil() ? null : picture.path.js;
  }));
}`;

const SET_WALLPAPER = `ObjC.import("AppKit");
function run([picture]) {
  const workspace = $.NSWorkspace.sharedWorkspace;
  for (const screen of $.NSScreen.screens.js) {
    const problem = $();
    if (!workspace.setDesktopImageURLForScreenOptionsError($.NSURL.fileURLWithPath(picture), screen, $({}), problem)) {
      throw new Error(problem.localizedDescription.js);
    }
  }
}`;

/** A picture of its own, not the folder or the moving wallpaper macOS names in place of one. */
function isOnePicture(file: string): boolean {
  return (
    /\.(?:avif|bmp|gif|heic|jpe?g|png|tiff?|webp)$/i.test(file) &&
    !file.startsWith("/System/Library/CoreServices/")
  );
}

/** macOS names one folder with and without `/private` ahead of it. */
const samePicture = (one: string, other: string) =>
  one.replace(/^\/private\//, "/").toLowerCase() ===
  other.replace(/^\/private\//, "/").toLowerCase();

const NO_PRINTER = "";

/** The same moment, however each time is written. */
const sameTime = (one: false | string, other: false | string) =>
  one === false || other === false
    ? one === other
    : Date.parse(one) === Date.parse(other);

/** Keeping the computer awake, which works alike on both systems. */
const stayAwake: SettingWay<false | string> = {
  read: async ({ computer }) => ({
    value: (await computer.stayAwake.until())?.toISOString() ?? false,
  }),
  title: "Stay awake",
  write: async ({ computer }, value) => {
    if (value === false) {
      await computer.stayAwake.stop();
      return;
    }
    const until = new Date(value);
    if (until.getTime() <= Date.now()) {
      throw new ToolRefusal(`${value} has passed.`);
    }
    await computer.stayAwake.start(until);
  },
};

const GOES_BACK = `the computer asks the person to keep it and it goes back by itself after ${KEEP_DISPLAYS_SECONDS} seconds unless they do`;

/**
 * Every setting a chat may change on this computer, in the order
 * `set_settings` changes them: the ones macOS may refuse come first, so a
 * refusal finds nothing changed yet. Never here: passwords, accounts, the
 * firewall, antivirus, encryption, privacy permissions, updates, remote
 * access, Wi-Fi, or anything that needs an administrator.
 */
export const COMPUTER_SETTINGS: readonly ComputerSetting[] = [
  defineSetting<boolean>({
    id: "show_file_extensions",
    label: onOff,
    mac: {
      read: async (on) => {
        const { exitCode, stdout } = await on.computer.program(
          "/usr/bin/defaults",
          ["read", "-g", "AppleShowAllExtensions"],
          on.signal,
        );
        // Nothing is written there until the person first turns it on.
        return { value: exitCode === 0 && stdout.trim() === "1" };
      },
      title: "Show file extensions",
      write: async (on, value) => {
        await script(
          { ...on, app: FINDER },
          `tell application "Finder" to set all name extensions showing of Finder preferences to ((item 1 of argv) is "true")`,
          [String(value)],
        );
      },
    },
    takes: switchTakes("true shows the extension on every file's name"),
    windows: {
      read: async (on) => ({
        value: windowsCalls(on).registryNumber(EXPLORER, "HideFileExt") === 0,
      }),
      title: "Show file extensions",
      write: (on, value) => {
        const windows = windowsCalls(on);
        windows.setRegistryNumber(EXPLORER, "HideFileExt", value ? 0 : 1);
        windows.explorerChanged();
      },
    },
  }),
  defineSetting<boolean>({
    id: "dark_mode",
    label: onOff,
    mac: scriptedSwitch("Dark mode", "dark mode of appearance preferences"),
    takes: switchTakes("true for dark, false for light"),
    windows: {
      read: async (on) => {
        const windows = windowsCalls(on);
        const [apps, taskbar] = [
          "AppsUseLightTheme",
          "SystemUsesLightTheme",
        ].map((name) => windows.registryNumber(PERSONALIZE, name) === 0);
        return {
          // One of the two alone is a mix this setting can't bring back.
          ...(apps !== taskbar && { restorable: false }),
          value: apps === true,
        };
      },
      title: "Dark mode",
      write: (on, value) => {
        const windows = windowsCalls(on);
        for (const name of ["AppsUseLightTheme", "SystemUsesLightTheme"]) {
          windows.setRegistryNumber(PERSONALIZE, name, value ? 0 : 1);
        }
        windows.settingChanged("ImmersiveColorSet");
      },
    },
  }),
  defineSetting<boolean>({
    id: "hide_dock",
    label: onOff,
    mac: scriptedSwitch("Hide the Dock", "autohide of dock preferences"),
    takes: switchTakes("true hides the Dock until the pointer reaches it"),
  }),
  defineSetting<boolean>({
    id: "hide_taskbar",
    label: onOff,
    takes: switchTakes("true hides the taskbar until the pointer reaches it"),
    windows: {
      read: async (on) => ({
        value: (windowsCalls(on).taskbarState() & TASKBAR_HIDES) !== 0,
      }),
      title: "Hide the taskbar",
      write: (on, value) => {
        const windows = windowsCalls(on);
        const others = windows.taskbarState() & ~TASKBAR_HIDES;
        windows.setTaskbarState(value ? others | TASKBAR_HIDES : others);
      },
    },
  }),
  defineSetting<number>({
    id: "dock_size",
    label: percent,
    mac: {
      read: async (on) => ({
        value: Number(
          await script(
            on,
            `tell application "System Events" to return (round (100 * (dock size of dock preferences))) as text`,
          ),
        ),
      }),
      title: "Dock size",
      write: async (on, value) => {
        // A whole number, since AppleScript reads a decimal point by the
        // Mac's region.
        await script(
          on,
          `tell application "System Events" to set dock size of dock preferences to ((item 1 of argv) as integer) / 100`,
          [String(value)],
        );
      },
    },
    matches: isNear,
    takes: percentTakes("0 is the smallest Dock, 100 the largest"),
  }),
  defineSetting<string>({
    id: "wallpaper",
    isFile: true,
    label: (file) => (file === "" ? "None" : shownName(file)),
    mac: {
      read: async (on) => {
        const pictures = z
          .array(z.string().nullable())
          .parse(
            JSON.parse(
              await runScript(on, READ_WALLPAPER, [], {}, "JavaScript"),
            ),
          );
        const [main = null, ...others] = pictures;
        const screensDiffer = others.some((each) => each !== main);
        return {
          ...(screensDiffer && { screensDiffer: true }),
          ...(main === null || !isOnePicture(main) || screensDiffer
            ? {
                afterChange:
                  "The wallpaper before was not one picture on every screen (a moving, shuffled or built-in one), so it can't be undone here; the person picks it again in Wallpaper settings.",
                restorable: false,
              }
            : {}),
          value: main ?? "",
        };
      },
      title: "Wallpaper",
      write: async (on, value) => {
        await runScript(on, SET_WALLPAPER, [value], {}, "JavaScript");
      },
    },
    matches: samePicture,
    takes: z
      .string()
      .min(1)
      .describe(
        "path of a picture this chat may read, set on every screen (on a Mac, for the desktop space in front)",
      ),
    windows: {
      read: async (on) => {
        const windows = windowsCalls(on);
        const picture = windows.wallpaper();
        return {
          ...(windows.registryNumber(SPOTLIGHT, "EnabledState") === 1
            ? {
                afterChange:
                  "Windows Spotlight, which showed a new picture each day, was on, and setting a wallpaper turned it off. That can't be undone here; the person turns it on again in Personalization > Background.",
                restorable: false,
              }
            : picture === "" && { restorable: false }),
          value: picture,
        };
      },
      title: "Wallpaper",
      write: (on, value) => {
        windowsCalls(on).setWallpaper(value);
      },
    },
  }),
  // Ahead of the volume and mute, which are each device's own.
  defineSetting<string>({
    id: "sound_output",
    label: (name) => name,
    mac: soundDevice("output", "Sound output"),
    takes: z
      .string()
      .min(1)
      .describe(
        "the speakers or headphones sound plays through, one of the choices list_settings gives",
      ),
  }),
  defineSetting<string>({
    id: "sound_input",
    label: (name) => name,
    mac: soundDevice("input", "Sound input"),
    takes: z
      .string()
      .min(1)
      .describe(
        "the microphone in use, one of the choices list_settings gives",
      ),
  }),
  defineSetting<number>({
    id: "volume",
    label: percent,
    mac: {
      read: async (on) => {
        const now = await macVolume(on);
        return now && { value: now.level };
      },
      title: "Volume",
      write: async (on, value) => {
        // Named beside the volume, since setting a volume alone unmutes the Mac.
        await script(
          on,
          "set volume output volume ((item 1 of argv) as integer) output muted (output muted of (get volume settings))",
          [String(value)],
        );
      },
    },
    matches: isNear,
    takes: percentTakes("the speakers' volume, 0 to 100"),
    windows: {
      read: async (on) => {
        const now = windowsCalls(on).volume();
        return now && { value: Math.round(now.level * 100) };
      },
      title: "Volume",
      write: (on, value) => {
        windowsCalls(on).setVolume(value / 100);
      },
    },
  }),
  defineSetting<boolean>({
    id: "mute",
    label: onOff,
    mac: {
      read: async (on) => {
        const now = await macVolume(on);
        return now && { value: now.muted };
      },
      title: "Mute",
      write: async (on, value) => {
        await script(
          on,
          `set volume output muted ((item 1 of argv) is "true")`,
          [String(value)],
        );
      },
    },
    takes: switchTakes("true mutes the speakers, keeping their volume"),
    windows: {
      read: async (on) => {
        const now = windowsCalls(on).volume();
        return now && { value: now.muted };
      },
      title: "Mute",
      write: (on, value) => {
        windowsCalls(on).setMuted(value);
      },
    },
  }),
  defineSetting<string>({
    id: "default_printer",
    label: (name) => name || "None",
    mac: {
      choices: async (on) =>
        (await program(on, "/usr/bin/lpstat", ["-e"]))
          .split("\n")
          .filter((name) => name !== ""),
      read: async (on) => {
        // oxlint-disable-next-line studio/no-word-matching -- CUPS' own answer in the C locale, which has no other form
        const name = /^system default destination: (?<name>.+)$/m.exec(
          await program(on, "/usr/bin/lpstat", ["-d"]),
        )?.groups?.name;
        return name === undefined
          ? { restorable: false, value: NO_PRINTER }
          : { value: name };
      },
      title: "Default printer",
      write: async (on, value) => {
        await program(on, "/usr/bin/lpoptions", ["-d", value]);
      },
    },
    takes: z
      .string()
      .min(1)
      .describe("a printer's name, one of the choices list_settings gives"),
    windows: {
      choices: async (on) => windowsCalls(on).printers(),
      read: async (on) => {
        const name = windowsCalls(on).defaultPrinter();
        return name === undefined
          ? { restorable: false, value: NO_PRINTER }
          : { value: name };
      },
      title: "Default printer",
      write: (on, value) => {
        windowsCalls(on).setDefaultPrinter(value);
      },
    },
  }),
  defineSetting<false | string>({
    id: "stay_awake_until",
    label: (until) => (until === false ? "Off" : `Until ${timeWords(until)}`),
    mac: stayAwake,
    matches: sameTime,
    takes: z
      .union([z.literal(false), z.iso.datetime({ local: true, offset: true })])
      .describe(
        "an ISO time, such as 2026-05-04T15:00, until which the computer and its screen stay awake (it ends early if Instrument quits), or false to let it sleep",
      ),
    windows: stayAwake,
  }),
  // Last, since each waits for the person, and the arrangement first of the
  // two, since it can change the main screen's resolution.
  defineSetting<keyof typeof ARRANGEMENT_LABELS>({
    id: "display_arrangement",
    label: (value) => ARRANGEMENT_LABELS[value],
    ...ARRANGEMENT,
    takes: z
      .enum(["mirror", "extend"])
      .describe(
        `mirror shows the same on every display, extend gives each its own part of the desktop; ${GOES_BACK}`,
      ),
  }),
  defineSetting<string>({
    choiceOf: resolutionChoice,
    id: "screen_resolution",
    label: resolutionLabel,
    ...RESOLUTION,
    matches: isResolution,
    takes: z
      .string()
      .min(1)
      .describe(
        `the main display's resolution, one of the choices list_settings gives, such as 1920x1080, which keeps the refresh rate where it can, or 1920x1080 60 Hz; ${GOES_BACK}`,
      ),
  }),
];

/** `3:00 PM`, with its day where that isn't today. */
function timeWords(iso: string): string {
  const time = new Date(iso);
  const isToday = time.toDateString() === new Date().toDateString();
  return time.toLocaleString(undefined, {
    ...(!isToday && { day: "numeric", month: "short" }),
    hour: "numeric",
    minute: "2-digit",
  });
}
