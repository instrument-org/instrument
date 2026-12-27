import { z } from "zod";

import { heldStore } from "../synced-store/held-stores";
import { type SyncedStore } from "../synced-store/synced-store";
import { withUnknownFieldsOf } from "../synced-store/synced-record";

/**
 * What the person chose for how the agent works, in a synced store
 * (`docs/architecture/synced-stores.md`). A key is a setting's name, whose
 * newest value is the choice on every computer sharing the workspace. What
 * a value may hold is a schema of its own below; a key this build does not
 * know, or a value it cannot read, is left as it is.
 */
const SETTINGS = {
  /** Whether a chat that settles offers what the person might send next. */
  "suggest-next-message": z.object({ on: z.boolean() }),
};

type SettingName = keyof typeof SETTINGS;
type SettingValue<Name extends SettingName> = z.output<(typeof SETTINGS)[Name]>;

/** The running workspace's store of settings. */
export function settingsStore(): Promise<SyncedStore> {
  return heldStore("settings");
}

/**
 * What a setting is set to on any computer: `unset` where no file read here
 * sets it, and `unreadable` for a value this build cannot read, which
 * someone chose all the same.
 */
export function settingIn<Name extends SettingName>(
  store: SyncedStore,
  name: Name,
): "unreadable" | "unset" | SettingValue<Name> {
  const value = store.get(name);
  if (value === undefined) {
    return "unset";
  }
  const parsed = SETTINGS[name].safeParse(value);
  return parsed.success ? parsed.data : "unreadable";
}

/**
 * Sets a setting on every computer, keeping any field a newer build added to
 * the stored value. `at`, in ms, is when it was chosen, where that was
 * before now: a newer choice then stands.
 */
export async function saveSetting<Name extends SettingName>(
  store: SyncedStore,
  name: Name,
  value: SettingValue<Name>,
  { at }: { at?: number } = {},
): Promise<void> {
  await store.apply([
    {
      ...(at !== undefined && { at }),
      key: name,
      t: "set",
      value: withUnknownFieldsOf(store.get(name), value, SETTINGS[name].shape),
    },
  ]);
}
