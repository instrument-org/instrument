import { type RunResult } from "../mac-apps/backend";

/**
 * What the computer settings' tools run on beside a Mac app's scripts. The
 * client bundle reaches the tools' definitions, so what needs Node or
 * Windows' own libraries is handed to them here, and a test hands them its
 * own.
 */
export interface ComputerBackend {
  /** One of the Mac's own programs, answering in English whatever the Mac's language. */
  program: (
    file: string,
    args: string[],
    signal?: AbortSignal,
  ) => Promise<RunResult>;
  stayAwake: StayAwake;
  /** None on a Mac. */
  windows?: WindowsCalls;
}

/** Keeping the computer awake until a time, which a process of its own does. */
export interface StayAwake {
  start: (until: Date) => Promise<void>;
  stop: () => Promise<void>;
  /** When it ends, or undefined while nothing keeps the computer awake. */
  until: () => Promise<Date | undefined>;
}

/** The calls into Windows the settings are read and set with. */
export interface WindowsCalls {
  defaultPrinter: () => string | undefined;
  /** Tells every Explorer window that how files are shown changed. */
  explorerChanged: () => void;
  printers: () => string[];
  /** A number under the person's own part of the registry. */
  registryNumber: (key: string, name: string) => number | undefined;
  setDefaultPrinter: (name: string) => void;
  setMuted: (muted: boolean) => void;
  setRegistryNumber: (key: string, name: string, value: number) => void;
  /** Tells every window that a setting changed, by the name Windows has for it. */
  settingChanged: (area: string) => void;
  setTaskbarState: (state: number) => void;
  setVolume: (level: number) => void;
  setWallpaper: (picture: string) => void;
  /** The taskbar's state as SHAppBarMessage has it: 1 hides it automatically, 2 is kept from older versions. */
  taskbarState: () => number;
  /** The speakers' volume from 0 to 1 and whether they are muted, or undefined with no speakers. */
  volume: () => undefined | { level: number; muted: boolean };
  wallpaper: () => string;
}
