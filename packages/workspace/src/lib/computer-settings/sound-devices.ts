import { z } from "zod";

import {
  helperFlags,
  runHelper,
  type ToolContext,
  ToolRefusal,
} from "../mac-apps/tool";
import { type SettingWay } from "./setting";

const SoundDevicesSchema = z.object({
  devices: z.array(z.object({ name: z.string(), uid: z.string() })),
  /** The one in use, by its uid. */
  now: z.string().nullable(),
});

/**
 * Each device's name as a choice, by its uid. Two of one name (a pair of the
 * same monitor) are numbered by their uids' order, which stays the same while
 * both are connected.
 */
function choiceNames(
  devices: z.output<typeof SoundDevicesSchema>["devices"],
): Map<string, string> {
  return new Map(
    devices.map(({ name, uid }) => {
      const same = devices
        .flatMap((each) => (each.name === name ? [each.uid] : []))
        .sort();
      return [
        uid,
        same.length > 1 ? `${name} (${same.indexOf(uid) + 1})` : name,
      ];
    }),
  );
}

/** The device sound goes out of or comes in by on a Mac, through the helper. */
export function soundDevice(
  direction: "input" | "output",
  title: string,
): SettingWay<string> {
  const devices = async (on: ToolContext) => {
    const { devices: all, now } = await runHelper(
      on,
      ["sound-devices", ...helperFlags({ direction })],
      SoundDevicesSchema,
    );
    return { names: choiceNames(all), now };
  };
  return {
    choices: async (on) => [...(await devices(on)).names.values()],
    read: async (on) => {
      const { names, now } = await devices(on);
      const name = now === null ? undefined : names.get(now);
      return name === undefined ? undefined : { value: name };
    },
    title,
    write: async (on, value) => {
      const { names } = await devices(on);
      const uid = [...names].find(([, name]) => name === value)?.[0];
      if (uid === undefined) {
        throw new ToolRefusal(`${value} is no longer connected.`);
      }
      await runHelper(
        on,
        ["set-sound-device", ...helperFlags({ direction, uid })],
        SoundDevicesSchema,
      );
    },
  };
}
