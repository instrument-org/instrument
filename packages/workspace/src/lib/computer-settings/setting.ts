import { type z } from "zod";

import { type ToolContext } from "../mac-apps/tool";
import { type ComputerBackend } from "./backend";

/** A tool's context with the calls a computer setting is read and set by. */
export type SettingContext = ToolContext & { computer: ComputerBackend };

/** A setting's value now. */
interface Reading<T> {
  /** What the agent is told once the setting was changed away from this value. */
  afterChange?: string;
  /** False where setting this value again would not bring back what is there now. */
  restorable?: false;
  value: T;
}

/** How one system reads and sets a setting. */
export interface SettingWay<T> {
  /** The values it takes, where only the computer knows them. */
  choices?: (on: SettingContext) => Promise<string[]>;
  /** The value now, or undefined where this computer has nothing to set. */
  read: (on: SettingContext) => Promise<Reading<T> | undefined>;
  /** The setting's name on this system, as its card shows it. */
  title: string;
  write: (on: SettingContext, value: T) => Promise<void> | void;
}

/** A value as a card shows it, with the JSON that sets it again. */
interface SettingValue {
  label: string;
  value: string;
}

/** What setting one setting came to. */
type SettingOutcome =
  | {
      after: SettingValue;
      before: SettingValue;
      note?: string;
      state: "changed";
      undoable: boolean;
    }
  | { state: "unchanged"; why: string };

/** A setting as one system has it. */
export interface SettingHere {
  change: (on: SettingContext, wanted: unknown) => Promise<SettingOutcome>;
  choices?: (on: SettingContext) => Promise<string[]>;
  title: string;
  /** The value now, or undefined where this computer has nothing to set. */
  value: (
    on: SettingContext,
  ) => Promise<undefined | { label: string; value: unknown }>;
}

/** One setting a chat may read and set. */
export interface ComputerSetting {
  /** The argument of `set_settings` it is set by, and its id everywhere. */
  id: string;
  /** Whether its value names a file to read, which the chat's folder rules hold. */
  isFile: boolean;
  mac?: SettingHere;
  /** What it takes, described for the agent. */
  takes: z.ZodType;
  windows?: SettingHere;
}

/**
 * How long a setting that was just set is read again for before it counts as
 * not changed. macOS can name the picture before for over two seconds after
 * a new wallpaper is up.
 */
const SETTLE_MS = 10_000;
const SETTLE_POLL_MS = 100;

interface SettingSpec<T> {
  id: string;
  isFile?: boolean;
  label: (value: T) => string;
  mac?: SettingWay<T>;
  /** Whether what was read is what was asked for, where equal values aren't the test. */
  matches?: (read: T, wanted: T) => boolean;
  takes: z.ZodType<T>;
  windows?: SettingWay<T>;
}

/** A row of the table, its value's type kept to itself. */
export function defineSetting<T>({
  id,
  isFile = false,
  label,
  mac,
  matches = Object.is,
  takes,
  windows,
}: SettingSpec<T>): ComputerSetting {
  const shown = (value: T): SettingValue => ({
    label: label(value),
    value: JSON.stringify(value),
  });
  const here = (way: SettingWay<T>): SettingHere => ({
    change: async (on, raw) => {
      const wanted = takes.parse(raw);
      const before = await way.read(on);
      if (before === undefined) {
        return { state: "unchanged", why: "This computer has none to set." };
      }
      // A level near the one asked for is still another level.
      if (
        typeof wanted === "number"
          ? Object.is(before.value, wanted)
          : matches(before.value, wanted)
      ) {
        return { state: "unchanged", why: `Already ${label(before.value)}.` };
      }
      const choices = await way.choices?.(on);
      if (choices !== undefined && !choices.some((each) => each === wanted)) {
        return {
          state: "unchanged",
          why: `Not one of ${JSON.stringify(choices)}.`,
        };
      }
      await way.write(on, wanted);
      const isSet = (value: T) =>
        matches(value, wanted) && !Object.is(value, before.value);
      const now = await settled(way, on, isSet);
      if (now === undefined || !isSet(now)) {
        return {
          state: "unchanged",
          why: `The computer accepted it and still says ${now === undefined ? "nothing" : label(now)}.`,
        };
      }
      return {
        after: shown(now),
        before: shown(before.value),
        ...(before.afterChange !== undefined && { note: before.afterChange }),
        state: "changed",
        undoable: before.restorable !== false,
      };
    },
    ...(way.choices && { choices: way.choices }),
    title: way.title,
    value: async (on) => {
      const reading = await way.read(on);
      return reading && { label: label(reading.value), value: reading.value };
    },
  });
  return {
    id,
    isFile,
    ...(mac && { mac: here(mac) }),
    takes,
    ...(windows && { windows: here(windows) }),
  };
}

/** The setting's value once it is what was asked for, or as it last read when that never came. */
async function settled<T>(
  way: SettingWay<T>,
  on: SettingContext,
  isThere: (value: T) => boolean,
): Promise<T | undefined> {
  const until = Date.now() + SETTLE_MS;
  for (;;) {
    const now = (await way.read(on))?.value;
    if ((now !== undefined && isThere(now)) || Date.now() >= until) {
      return now;
    }
    await new Promise((resolve) => setTimeout(resolve, SETTLE_POLL_MS));
  }
}
