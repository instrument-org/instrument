// The settings Windows keeps, read and set through the calls Microsoft
// documents for them, in this process through koffi. The calls are declared
// as they are first used, and only on Windows.
import { createRequire } from "node:module";
import { APP_NAME } from "@instrument-org/shared";
import type * as Koffi from "koffi";

import {
  type Arrangement,
  type DisplaysChange,
  type ScreenMode,
  type WindowsCalls,
} from "./backend";

/** The person's own part of the registry, as a handle. */
const CURRENT_USER = -2_147_483_647;
const REG_DWORD = 4;
/** RegGetValue's flags: a number, or a text. */
const ONLY_DWORD = 0x10;
const KEY_READ = 0x2_00_19;
const PRINTERS = String.raw`Software\Microsoft\Windows NT\CurrentVersion\Devices`;

const SPI_SETDESKWALLPAPER = 0x14;
const SPI_GETDESKWALLPAPER = 0x73;
/** Keep the change, and tell every window. */
const UPDATE_AND_SEND = 3;

const EVERY_WINDOW = 0xff_ff;
const WM_SETTINGCHANGE = 0x1a;
/** Leave out a window that has stopped answering. */
const ABORT_IF_HUNG = 2;
const TELL_TIMEOUT_MS = 3000;

const ABM_GETSTATE = 4;
const ABM_SETSTATE = 10;

const SHCNE_ASSOCCHANGED = 0x08_00_00_00;

const ES_CONTINUOUS = 0x80_00_00_00;
const ES_SYSTEM_REQUIRED = 1;
const ES_DISPLAY_REQUIRED = 2;

/** A DEVMODEW, with the places of the fields a screen's resolution is in. */
const MODE_BYTES = 220;
const MODE_SIZE_AT = 68;
const MODE_FIXED_OUTPUT_AT = 88;
const MODE_BITS_AT = 168;
const MODE_WIDTH_AT = 172;
const MODE_HEIGHT_AT = 176;
const MODE_FLAGS_AT = 180;
const MODE_HZ_AT = 184;
const INTERLACED = 2;
const MODE_IN_USE = -1;

const CDS_UPDATEREGISTRY = 1;
const CDS_FULLSCREEN = 4;

/** A DISPLAYCONFIG_PATH_INFO and a DISPLAYCONFIG_MODE_INFO, with the places of the path's fields. */
const PATH_BYTES = 72;
const PATH_MODE_BYTES = 64;
const PATH_SOURCE = [0, 12] as const;
const PATH_TARGET = [20, 32] as const;
const PATH_IS_AVAILABLE_AT = 60;
const QDC_ALL_PATHS = 1;
const QDC_ONLY_ACTIVE_PATHS = 2;

const SDC_TOPOLOGY_CLONE = 2;
const SDC_TOPOLOGY_EXTEND = 4;
const SDC_USE_SUPPLIED_DISPLAY_CONFIG = 0x20;
const SDC_APPLY = 0x80;
const SDC_SAVE_TO_DATABASE = 0x2_00;
const SDC_ALLOW_CHANGES = 0x4_00;

/**
 * A question with Yes and No, No the one Return presses. Over every window by
 * being system modal: Windows 11 opens a merely topmost one (`MB_TOPMOST`)
 * from a process in the background behind the window in front.
 */
const ASK_YES_OR_NO = 0x4 + 0x20 + 0x1_00 + 0x10_00 + 0x1_00_00 + 0x4_00_00;
const YES = 6;

/** The longest a path or a name comes back as here, in characters. */
const LONGEST = 1024;

let koffi: typeof Koffi | undefined;

// A CommonJS package with a native addon.
function loaded(): typeof Koffi {
  koffi ??= createRequire(import.meta.url)("koffi") as typeof Koffi;
  return koffi;
}

/** One call of one of Windows' libraries, answering a number. */
type NumberCall = (...args: unknown[]) => number;

const declared = new Map<string, NumberCall>();

function call(library: string, declaration: string): NumberCall {
  let found = declared.get(declaration);
  if (found === undefined) {
    // koffi types every function it declares as answering `any`.
    found = loaded().load(library).func(declaration) as NumberCall;
    declared.set(declaration, found);
  }
  return found;
}

/** Text as Windows' calls take it in a buffer, with its end marked. */
const wide = (text: string) => Buffer.from(`${text}\0`, "utf16le");

/** The text in a buffer one of the calls filled. */
function fromWide(buffer: Buffer): string {
  const text = buffer.toString("utf16le");
  const end = text.indexOf("\0");
  return end === -1 ? text : text.slice(0, end);
}

function check(what: string, isDone: boolean): void {
  if (!isDone) {
    throw new Error(`Windows refused ${what}.`);
  }
}

/** The taskbar's message, whose one argument is an APPBARDATA of 48 bytes on 64-bit Windows. */
function taskbarMessage(message: number, state = 0): number {
  const data = Buffer.alloc(48);
  data.writeUInt32LE(data.length, 0);
  data.writeBigInt64LE(BigInt(state), 40);
  return call(
    "shell32.dll",
    "uintptr_t __stdcall SHAppBarMessage(uint32_t message, void *data)",
  )(message, data);
}

/** A GUID's 16 bytes, its first three groups turned as Windows keeps them. */
function guid(text: string): Buffer {
  const bytes = Buffer.from(text.replaceAll("-", ""), "hex");
  bytes.subarray(0, 4).reverse();
  bytes.subarray(4, 6).reverse();
  bytes.subarray(6, 8).reverse();
  return bytes;
}

const DEVICE_ENUMERATOR = guid("bcde0395-e52f-467c-8e3d-c4579291692e");
const IID_DEVICE_ENUMERATOR = guid("a95664d2-9614-4f35-a746-de8db63617e6");
const IID_ENDPOINT_VOLUME = guid("5cdf2c82-841e-4546-9722-0cf74078229a");
const CLSCTX_ALL = 23;
const SPEAKERS = 0;
const MULTIMEDIA = 1;
/** GetDefaultAudioEndpoint's answer with nothing to play through. */
const NOT_FOUND = 0x80_07_04_90 | 0;

/** Each method's place in its interface, IUnknown's three first. */
const RELEASE = 2;
const GET_DEFAULT_ENDPOINT = 4;
const ACTIVATE = 3;
const SET_LEVEL = 7;
const GET_LEVEL = 9;
const SET_MUTE = 14;
const GET_MUTE = 15;

/** Calls one method of a COM object by its place in the object's table. */
function method(
  object: unknown,
  place: number,
  types: string,
  ...args: unknown[]
): number {
  const { call: callPointer, decode, proto } = loaded();
  const table = decode(object, "void *") as unknown;
  const pointer = decode(table, place * 8, "void *") as unknown;
  return callPointer(
    pointer,
    proto(`int32_t __stdcall (void *self${types && `, ${types}`})`),
    object,
    ...args,
  ) as number;
}

/** Runs `use` with the default speakers' volume, or answers undefined with no speakers. */
function withSpeakers<T>(use: (speakers: unknown) => T): T | undefined {
  call(
    "ole32.dll",
    "int32_t __stdcall CoInitializeEx(void *reserved, uint32_t mode)",
  )(null, 0);
  const held: unknown[] = [];
  const kept = (out: unknown[]): unknown => {
    held.push(out[0]);
    return out[0];
  };
  try {
    const enumerator: unknown[] = [null];
    check(
      "the list of speakers",
      call(
        "ole32.dll",
        "int32_t __stdcall CoCreateInstance(void *class_id, void *outer, uint32_t context, void *interface_id, _Out_ void **object)",
      )(
        DEVICE_ENUMERATOR,
        null,
        CLSCTX_ALL,
        IID_DEVICE_ENUMERATOR,
        enumerator,
      ) >= 0,
    );
    const device: unknown[] = [null];
    const found = method(
      kept(enumerator),
      GET_DEFAULT_ENDPOINT,
      "int flow, int role, _Out_ void **device",
      SPEAKERS,
      MULTIMEDIA,
      device,
    );
    if (found === NOT_FOUND) {
      return undefined;
    }
    check("the speakers", found >= 0);
    const volume: unknown[] = [null];
    check(
      "the speakers' volume",
      method(
        kept(device),
        ACTIVATE,
        "void *interface_id, uint32_t context, void *params, _Out_ void **object",
        IID_ENDPOINT_VOLUME,
        CLSCTX_ALL,
        null,
        volume,
      ) >= 0,
    );
    return use(kept(volume));
  } finally {
    for (const object of held.reverse()) {
      method(object, RELEASE, "");
    }
  }
}

/** Runs `use` with the speakers' volume, failing where there are none. */
function setSpeakers(what: string, use: (speakers: unknown) => number): void {
  const answer = withSpeakers(use);
  check(what, answer !== undefined && answer >= 0);
}

/** Every value's name under one of the person's registry keys. */
function registryNames(key: string): string[] {
  const handle: unknown[] = [null];
  const opened = call(
    "advapi32.dll",
    "int32_t __stdcall RegOpenKeyExW(intptr_t root, const char16_t *key, uint32_t options, uint32_t access, _Out_ void **handle)",
  )(CURRENT_USER, key, 0, KEY_READ, handle);
  if (opened !== 0) {
    return [];
  }
  const names: string[] = [];
  try {
    const next = call(
      "advapi32.dll",
      "int32_t __stdcall RegEnumValueW(void *handle, uint32_t index, void *name, _Inout_ uint32_t *length, void *reserved, void *type, void *data, void *size)",
    );
    for (;;) {
      const name = Buffer.alloc(LONGEST * 2);
      if (
        next(
          handle[0],
          names.length,
          name,
          [LONGEST],
          null,
          null,
          null,
          null,
        ) !== 0
      ) {
        return names;
      }
      names.push(fromWide(name));
    }
  } finally {
    call(
      "advapi32.dll",
      "int32_t __stdcall RegCloseKey(void *handle)",
    )(handle[0]);
  }
}

/** One of the main screen's modes as Windows has it, or undefined past the last. */
function deviceMode(index: number): Buffer | undefined {
  const mode = Buffer.alloc(MODE_BYTES);
  mode.writeUInt16LE(MODE_BYTES, MODE_SIZE_AT);
  return call(
    "user32.dll",
    "int __stdcall EnumDisplaySettingsW(const char16_t *device, uint32_t index, void *mode)",
  )(null, index >>> 0, mode) === 0
    ? undefined
    : mode;
}

function screenMode(mode: Buffer): ScreenMode {
  const hz = mode.readUInt32LE(MODE_HZ_AT);
  const width = mode.readUInt32LE(MODE_WIDTH_AT);
  return {
    height: mode.readUInt32LE(MODE_HEIGHT_AT),
    // 1 is the screen's own rate, whichever that is.
    hz: hz === 1 ? 0 : hz,
    pixelWidth: width,
    width,
  };
}

/** Every mode the main screen's desktop can have, those that fill the screen the usual way first. */
function deviceModes(): Buffer[] {
  const now = deviceMode(MODE_IN_USE);
  const modes: Buffer[] = [];
  for (let index = 0; ; index += 1) {
    const mode = deviceMode(index);
    if (mode === undefined) {
      break;
    }
    if (
      mode.readUInt32LE(MODE_BITS_AT) === now?.readUInt32LE(MODE_BITS_AT) &&
      (mode.readUInt32LE(MODE_FLAGS_AT) & INTERLACED) === 0
    ) {
      modes.push(mode);
    }
  }
  return modes.sort(
    (one, other) =>
      one.readUInt32LE(MODE_FIXED_OUTPUT_AT) -
      other.readUInt32LE(MODE_FIXED_OUTPUT_AT),
  );
}

function changeMode(mode: Buffer | null, flags: number): void {
  check(
    "that resolution",
    call(
      "user32.dll",
      "int32_t __stdcall ChangeDisplaySettingsExW(const char16_t *device, void *mode, void *window, uint32_t flags, void *more)",
    )(null, mode, null, flags, null) === 0,
  );
}

/** The paths from the desktop to the screens, with the modes they name. */
function displayPaths(which: number): { modes: Buffer; paths: Buffer } {
  const [pathCount, modeCount] = [[0], [0]];
  check(
    "to count the displays",
    call(
      "user32.dll",
      "int32_t __stdcall GetDisplayConfigBufferSizes(uint32_t which, _Out_ uint32_t *paths, _Out_ uint32_t *modes)",
    )(which, pathCount, modeCount) === 0,
  );
  const paths = Buffer.alloc((pathCount[0] ?? 0) * PATH_BYTES);
  const modes = Buffer.alloc((modeCount[0] ?? 0) * PATH_MODE_BYTES);
  check(
    "to list the displays",
    call(
      "user32.dll",
      "int32_t __stdcall QueryDisplayConfig(uint32_t which, _Inout_ uint32_t *path_count, void *paths, _Inout_ uint32_t *mode_count, void *modes, void *topology)",
    )(which, pathCount, paths, modeCount, modes, null) === 0,
  );
  return {
    modes: modes.subarray(0, (modeCount[0] ?? 0) * PATH_MODE_BYTES),
    paths: paths.subarray(0, (pathCount[0] ?? 0) * PATH_BYTES),
  };
}

function setDisplayPaths(
  flags: number,
  supplied?: { modes: Buffer; paths: Buffer },
): void {
  check(
    "that arrangement of the displays",
    call(
      "user32.dll",
      "int32_t __stdcall SetDisplayConfig(uint32_t path_count, void *paths, uint32_t mode_count, void *modes, uint32_t flags)",
    )(
      (supplied?.paths.length ?? 0) / PATH_BYTES,
      supplied?.paths ?? null,
      (supplied?.modes.length ?? 0) / PATH_MODE_BYTES,
      supplied?.modes ?? null,
      SDC_APPLY + flags,
    ) === 0,
  );
}

/** How many different sources or targets some paths have, each named by its adapter and id. */
function countEnds(paths: Buffer[], [from, to]: readonly [number, number]) {
  return new Set(paths.map((each) => each.subarray(from, to).toString("hex")))
    .size;
}

const eachPath = ({ paths }: { paths: Buffer }) =>
  Array.from({ length: paths.length / PATH_BYTES }, (_, index) =>
    paths.subarray(index * PATH_BYTES, (index + 1) * PATH_BYTES),
  );

/** The arrangement a set of active paths makes: each shows one source's picture on one screen. */
export function arrangementOf(paths: Buffer[]): Arrangement["arrangement"] {
  if (paths.length < 2) {
    return "one";
  }
  const sources = countEnds(paths, PATH_SOURCE);
  return sources === 1
    ? "mirror"
    : sources === paths.length
      ? "extend"
      : "mixed";
}

/** The change to the displays that the process trying one makes, saves or takes back. */
export interface DisplaysTrial {
  /** Puts the displays back as they were when this was made. */
  goBack: () => void;
  keep: () => void;
  start: () => void;
}

export function windowsDisplaysTrial(change: DisplaysChange): DisplaysTrial {
  if ("arrangement" in change) {
    const before = displayPaths(QDC_ONLY_ACTIVE_PATHS);
    return {
      goBack: () => {
        setDisplayPaths(
          SDC_USE_SUPPLIED_DISPLAY_CONFIG +
            SDC_SAVE_TO_DATABASE +
            SDC_ALLOW_CHANGES,
          before,
        );
      },
      // Windows saves an arrangement as it is made.
      keep: () => {},
      start: () => {
        setDisplayPaths(
          change.arrangement === "mirror"
            ? SDC_TOPOLOGY_CLONE
            : SDC_TOPOLOGY_EXTEND,
        );
      },
    };
  }
  const { height, hz, width } = change.mode;
  const mode = deviceModes().find((each) => {
    const one = screenMode(each);
    return one.width === width && one.height === height && one.hz === hz;
  });
  if (mode === undefined) {
    throw new Error("The main display has no such resolution.");
  }
  return {
    // Back to what the registry has, which only `keep` writes.
    goBack: () => {
      changeMode(null, 0);
    },
    keep: () => {
      changeMode(mode, CDS_UPDATEREGISTRY);
    },
    start: () => {
      changeMode(mode, CDS_FULLSCREEN);
    },
  };
}

/** Asks the person whether to keep a change to the displays, and holds this process until they answer. */
export function askToKeepDisplays(seconds: number): boolean {
  return (
    call(
      "user32.dll",
      "int __stdcall MessageBoxW(void *owner, const char16_t *text, const char16_t *title, uint32_t type)",
    )(
      null,
      `Do you want to keep these display settings?\n\nReverting to previous display settings in ${seconds} seconds.`,
      APP_NAME,
      ASK_YES_OR_NO,
    ) === YES
  );
}

const SYSTEM_PARAMETERS =
  "int __stdcall SystemParametersInfoW(uint32_t action, uint32_t size, void *value, uint32_t flags)";

export const windowsCalls: WindowsCalls = {
  arrangement: () => ({
    arrangement: arrangementOf(eachPath(displayPaths(QDC_ONLY_ACTIVE_PATHS))),
    connected: countEnds(
      eachPath(displayPaths(QDC_ALL_PATHS)).filter(
        (each) => each.readUInt32LE(PATH_IS_AVAILABLE_AT) !== 0,
      ),
      PATH_TARGET,
    ),
  }),
  defaultPrinter: () => {
    const name = Buffer.alloc(LONGEST * 2);
    return call(
      "winspool.drv",
      "int __stdcall GetDefaultPrinterW(void *name, _Inout_ uint32_t *length)",
    )(name, [LONGEST]) === 0
      ? undefined
      : fromWide(name);
  },
  explorerChanged: () => {
    call(
      "shell32.dll",
      "void __stdcall SHChangeNotify(int32_t event, uint32_t flags, void *one, void *two)",
    )(SHCNE_ASSOCCHANGED, 0, null, null);
  },
  printers: () => registryNames(PRINTERS),
  registryNumber: (key, name) => {
    const value = Buffer.alloc(4);
    return call(
      "advapi32.dll",
      "int32_t __stdcall RegGetValueW(intptr_t root, const char16_t *key, const char16_t *name, uint32_t flags, void *type, void *value, _Inout_ uint32_t *size)",
    )(CURRENT_USER, key, name, ONLY_DWORD, null, value, [value.length]) === 0
      ? value.readUInt32LE(0)
      : undefined;
  },
  resolution: () => {
    const now = deviceMode(MODE_IN_USE);
    return {
      mode: now ? screenMode(now) : null,
      modes: deviceModes().map(screenMode),
    };
  },
  setDefaultPrinter: (name) => {
    check(
      "that printer",
      call(
        "winspool.drv",
        "int __stdcall SetDefaultPrinterW(const char16_t *name)",
      )(name) !== 0,
    );
  },
  setMuted: (muted) => {
    setSpeakers("to mute", (speakers) =>
      method(
        speakers,
        SET_MUTE,
        "int muted, void *context",
        muted ? 1 : 0,
        null,
      ),
    );
  },
  setRegistryNumber: (key, name, number) => {
    const value = Buffer.alloc(4);
    value.writeUInt32LE(number, 0);
    check(
      "the setting",
      call(
        "advapi32.dll",
        "int32_t __stdcall RegSetKeyValueW(intptr_t root, const char16_t *key, const char16_t *name, uint32_t type, void *value, uint32_t size)",
      )(CURRENT_USER, key, name, REG_DWORD, value, value.length) === 0,
    );
  },
  setTaskbarState: (state) => {
    taskbarMessage(ABM_SETSTATE, state);
  },
  setVolume: (level) => {
    setSpeakers("that volume", (speakers) =>
      method(speakers, SET_LEVEL, "float level, void *context", level, null),
    );
  },
  setWallpaper: (picture) => {
    check(
      "that picture",
      call("user32.dll", SYSTEM_PARAMETERS)(
        SPI_SETDESKWALLPAPER,
        0,
        wide(picture),
        UPDATE_AND_SEND,
      ) !== 0,
    );
  },
  settingChanged: (area) => {
    call(
      "user32.dll",
      "intptr_t __stdcall SendMessageTimeoutW(intptr_t window, uint32_t message, uintptr_t one, const char16_t *two, uint32_t flags, uint32_t timeout, void *answer)",
    )(
      EVERY_WINDOW,
      WM_SETTINGCHANGE,
      0,
      area,
      ABORT_IF_HUNG,
      TELL_TIMEOUT_MS,
      null,
    );
  },
  taskbarState: () => taskbarMessage(ABM_GETSTATE),
  volume: () =>
    withSpeakers((speakers) => {
      const level = [0];
      const muted = [0];
      check(
        "to say its volume",
        method(speakers, GET_LEVEL, "_Out_ float *level", level) >= 0 &&
          method(speakers, GET_MUTE, "_Out_ int *muted", muted) >= 0,
      );
      return { level: level[0] ?? 0, muted: muted[0] !== 0 };
    }),
  wallpaper: () => {
    const picture = Buffer.alloc(LONGEST * 2);
    check(
      "to name the wallpaper",
      call("user32.dll", SYSTEM_PARAMETERS)(
        SPI_GETDESKWALLPAPER,
        LONGEST,
        picture,
        0,
      ) !== 0,
    );
    return fromWide(picture);
  },
};

/** Keeps Windows and its screen awake for as long as this thread asks, until what it answers is called. */
export function keepWindowsAwake(): () => void {
  const ask = call(
    "kernel32.dll",
    "uint32_t __stdcall SetThreadExecutionState(uint32_t state)",
  );
  check(
    "to stay awake",
    ask(ES_CONTINUOUS + ES_SYSTEM_REQUIRED + ES_DISPLAY_REQUIRED) !== 0,
  );
  return () => {
    ask(ES_CONTINUOUS);
  };
}
