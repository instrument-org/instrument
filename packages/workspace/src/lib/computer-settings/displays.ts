import { z } from "zod";

import {
  helperFlags,
  runHelper,
  ToolRefusal,
  type ToolContext,
} from "../mac-apps/tool";
import {
  type Arrangement,
  type DisplaysChange,
  type Resolution,
  type ScreenMode,
} from "./backend";
import { type SettingContext, type SettingWay, windowsCalls } from "./setting";

/** How long the person has to keep a change to the displays before it goes back. */
export const KEEP_DISPLAYS_SECONDS = 20;

const ScreenModeSchema = z.object({
  height: z.number(),
  hz: z.number(),
  pixelWidth: z.number(),
  width: z.number(),
});

const DisplaysSchema = z.object({
  arrangement: z.enum(["extend", "mirror", "mixed", "one"]),
  connected: z.number(),
  mode: ScreenModeSchema.nullable(),
  modes: z.array(ScreenModeSchema),
});

/** The same resolution, whatever its refresh rate. */
const sameSize = (one: ScreenMode, other: ScreenMode) =>
  one.width === other.width &&
  one.height === other.height &&
  one.pixelWidth === other.pixelWidth;

/**
 * A resolution as a setting's value: `1920x1080`, with `low resolution` for
 * the blurrier of two that share a size on a Mac, as System Settings says it.
 */
function sizeName(mode: ScreenMode, modes: readonly ScreenMode[]): string {
  const isLow = modes.some(
    (other) =>
      other.width === mode.width &&
      other.height === mode.height &&
      other.pixelWidth > mode.pixelWidth,
  );
  return `${mode.width}x${mode.height}${isLow ? " low resolution" : ""}`;
}

/** A resolution with its refresh rate too, where its screen offers more than one, so setting it again brings back both. */
function modeName(mode: ScreenMode, modes: readonly ScreenMode[]): string {
  const rates = new Set(
    modes.flatMap((other) => (sameSize(other, mode) ? [other.hz] : [])),
  );
  const size = sizeName(mode, modes);
  return rates.size > 1 ? `${size} ${rateName(mode)}` : size;
}

const rateName = ({ hz }: ScreenMode) => `${Number(hz.toFixed(2))} Hz`;

const RATE = / (?<rate>[\d.]+ Hz)$/;
const withoutRate = (name: string) => name.replace(RATE, "");
const rateOf = (name: string) => RATE.exec(name)?.groups?.rate;

/** The mode `name` names: at its rate, or with none named the one in use, or else the fastest. */
function modeNamed(
  name: string,
  { mode: now, modes }: Resolution,
): ScreenMode | undefined {
  const rate = rateOf(name) ?? (now && rateName(now));
  const sized = modes
    .filter((mode) => sizeName(mode, modes) === withoutRate(name))
    .sort((one, other) => other.hz - one.hz);
  return (
    sized.find((mode) => rateName(mode) === rate) ??
    (rateOf(name) === undefined ? sized[0] : undefined)
  );
}

/** How one system reads the displays, and changes them. */
interface System {
  arrangement: (on: SettingContext) => Promise<Arrangement>;
  resolution: (on: SettingContext) => Promise<Resolution>;
  /** Makes a change that goes back unless the person keeps it, and answers whether they did. */
  tryChange: (on: SettingContext, change: DisplaysChange) => Promise<boolean>;
}

const readMac = (on: ToolContext) =>
  runHelper(on, ["displays"], DisplaysSchema);

const SYSTEMS = {
  mac: {
    arrangement: readMac,
    resolution: readMac,
    tryChange: async (on, change) => {
      const { kept } = await runHelper(
        on,
        [
          "try-displays",
          ...helperFlags({
            ...("arrangement" in change
              ? { arrangement: change.arrangement }
              : {
                  height: change.mode.height,
                  hz: change.mode.hz,
                  "pixel-width": change.mode.pixelWidth,
                  width: change.mode.width,
                }),
            app: on.computer.appPid,
            seconds: KEEP_DISPLAYS_SECONDS,
          }),
        ],
        z.object({ kept: z.boolean() }),
      );
      return kept;
    },
  },
  windows: {
    arrangement: async (on) => windowsCalls(on).arrangement(),
    resolution: async (on) => windowsCalls(on).resolution(),
    tryChange: async ({ computer, signal }, change) => {
      if (computer.tryDisplays === undefined) {
        throw new ToolRefusal("This build can't change the displays.");
      }
      return computer.tryDisplays(change, signal);
    },
  },
} satisfies Record<string, System>;

async function changeDisplays(
  { tryChange }: System,
  on: SettingContext,
  change: DisplaysChange,
): Promise<string> {
  if (!(await tryChange(on, change))) {
    throw new ToolRefusal(
      "The person didn't keep it, so it went back by itself. Set it again only if they ask.",
    );
  }
  return "The person was asked and kept the displays' change, so it stays.";
}

/** The value a resolution is one of the choices by. */
export const resolutionChoice = withoutRate;

/** Whether what was read is the resolution asked for, at its rate where one was named. */
export function isResolution(read: string, wanted: string): boolean {
  const [one, other] = [rateOf(read), rateOf(wanted)];
  return (
    withoutRate(read) === withoutRate(wanted) &&
    (one === undefined || other === undefined || one === other)
  );
}

/** `1920 × 1080 (low resolution) at 60 Hz`, from the value. */
export function resolutionLabel(value: string): string {
  const rate = rateOf(value);
  const size = withoutRate(value)
    .replace("x", " × ")
    .replace("low resolution", "(low resolution)");
  return rate === undefined ? size : `${size} at ${rate}`;
}

function resolutionOn(system: System): SettingWay<string> {
  return {
    choices: async (on) => {
      const { modes } = await system.resolution(on);
      return [...new Set(modes.map((mode) => sizeName(mode, modes)))];
    },
    read: async (on) => {
      const { mode, modes } = await system.resolution(on);
      return mode === null ? undefined : { value: modeName(mode, modes) };
    },
    title: "Resolution",
    write: async (on, value) => {
      const mode = modeNamed(value, await system.resolution(on));
      if (mode === undefined) {
        throw new ToolRefusal(`The main display has no ${value}.`);
      }
      return changeDisplays(system, on, { mode });
    },
  };
}

export const ARRANGEMENT_LABELS: Record<Arrangement["arrangement"], string> = {
  extend: "Extended",
  mirror: "Mirrored",
  mixed: "Some mirrored",
  one: "One screen only",
};

function arrangementOn(system: System): SettingWay<Arrangement["arrangement"]> {
  return {
    read: async (on) => {
      const { arrangement: value, connected } = await system.arrangement(on);
      if (connected < 2) {
        return undefined;
      }
      return value === "extend" || value === "mirror"
        ? { value }
        : {
            afterChange:
              "The displays were neither all mirrored nor all extended before, which can't be undone here; the person sets it in the Displays settings.",
            restorable: false,
            value,
          };
    },
    title: "Displays",
    write: async (on, value) => {
      if (value === "extend" || value === "mirror") {
        return changeDisplays(system, on, { arrangement: value });
      }
      return undefined;
    },
  };
}

export const RESOLUTION = {
  mac: resolutionOn(SYSTEMS.mac),
  windows: resolutionOn(SYSTEMS.windows),
};

export const ARRANGEMENT = {
  mac: arrangementOn(SYSTEMS.mac),
  windows: arrangementOn(SYSTEMS.windows),
};
