// The settings Windows keeps, read and set through the calls Microsoft
// documents for them, in this process through koffi. The calls are declared
// as they are first used, and only on Windows.
import { createRequire } from "node:module";
import type * as Koffi from "koffi";

import { type WindowsCalls } from "./backend";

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

const SYSTEM_PARAMETERS =
  "int __stdcall SystemParametersInfoW(uint32_t action, uint32_t size, void *value, uint32_t flags)";

export const windowsCalls: WindowsCalls = {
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
