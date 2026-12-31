import { ModelChoiceSchema } from "@instrument-org/ai-gateway/schemas";
import { z } from "zod";

import { type DeviceId } from "../records/device-id";
import { heldStore } from "../synced-store/held-stores";
import { type SyncedStore } from "../synced-store/synced-store";
import { withUnknownFieldsOf } from "../synced-store/synced-record";

/**
 * What the person chose for how the agent works, in a synced store
 * (`docs/architecture/synced-stores.md`). A key is a setting's name, whose
 * newest value is the choice on every computer sharing the workspace, or,
 * for a model, the setting's name and a device's id, whose value is that
 * computer's alone (`ModelPickSchema`). What a value may hold is a schema of
 * its own below; a key this build does not know, or a value it cannot read,
 * is left as it is.
 */
const SETTINGS = {
  /** Whether a chat that settles offers what the person might send next. */
  "suggest-next-message": z.object({ on: z.boolean() }),
};

/**
 * The model one computer uses, under its kind and the computer's device id
 * (`chat-model/<device>`), as somebody chose it there. Everyone sharing the
 * workspace can read it.
 */
export const ModelPickSchema = z.object({
  /** Who chose it: the person, a sign-in they made to use its plan, or nobody can say. */
  by: z.enum(["person", "sign-in", "unknown"]).catch("unknown"),
  /** Its effort and Fast, for a chat model. */
  choice: ModelChoiceSchema.optional().catch(undefined),
  /** The model's whole URI, as plain text: a build that doesn't know its kind of connection passes over it. */
  model: z.string().min(1),
});
export type ModelPick = z.output<typeof ModelPickSchema>;

/**
 * The kinds of model a computer has one of: the one new chats start with,
 * and the ones every chat makes images and videos with.
 */
export type ModelKind = "chat-model" | "image-model" | "video-model";

/** The key of a computer's own model. */
export function modelPickKey(kind: ModelKind, device: DeviceId): string {
  return `${kind}/${device}`;
}

/**
 * The key that says the workspace's Update memories chat was made once, on
 * any computer, so the app makes no other by itself (`update-memories.ts`).
 * It is there or it isn't: its value is an empty object.
 */
export const UPDATE_MEMORIES_MADE = "update-memories";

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

/** The model a computer chose for itself, answered as `settingIn` answers. */
export function modelPickIn(
  store: SyncedStore,
  key: string,
): "unreadable" | "unset" | ModelPick {
  const value = store.get(key);
  if (value === undefined) {
    return "unset";
  }
  const parsed = ModelPickSchema.safeParse(value);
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
  when: { at?: number } = {},
): Promise<void> {
  await save(store, name, value, SETTINGS[name].shape, when);
}

/** Sets a computer's own model, as `saveSetting` sets a setting. */
export async function saveModelPick(
  store: SyncedStore,
  key: string,
  pick: ModelPick,
  when: { at?: number } = {},
): Promise<void> {
  await save(store, key, pick, ModelPickSchema.shape, when);
}

async function save(
  store: SyncedStore,
  key: string,
  value: Record<string, unknown>,
  known: Record<string, unknown>,
  { at }: { at?: number },
): Promise<void> {
  await store.apply([
    {
      ...(at !== undefined && { at }),
      key,
      t: "set",
      value: withUnknownFieldsOf(store.get(key), value, known),
    },
  ]);
}
