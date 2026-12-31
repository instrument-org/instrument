import { APP_NAME_SLUG } from "@instrument-org/shared";
import { omit } from "radashi";

import { type DeviceId } from "../schemas/device-id";
import { type SessionMessageDataPart } from "../schemas/session/message-data-part";
import {
  computerSettingValues,
  isComputerSetting,
  undoComputerSettings,
} from "./computer-settings/host";
import { type AppSetting, type AppSettings } from "./app-settings";
import { thisDevice } from "./chat/asks";
import { type PreferenceReads } from "./settings/preference-reads";
import {
  setSuggestsNextMessage,
  suggestsNextMessage,
} from "./settings/suggest-next-message";
import { WORKSPACE_SETTINGS } from "./settings/workspace-settings";
import { type TurnKey, TurnTrackers } from "./turn-context";

export type SettingChange = SessionMessageDataPart.SettingChange;

/** What each turn's `settings` commands set, by chat and session, then by setting. */
const TURNS = new TurnTrackers<Map<string, SettingChange>>();

export function beginSettingChangeTracking(turn: TurnKey): void {
  TURNS.begin(turn, new Map());
}

/**
 * Records a setting the turn running now set. A second change to the same
 * setting keeps the value from before the first, so the card says what the
 * turn did as a whole and Undo goes back to before it, unless the person set
 * it in between, whose value Undo goes back to.
 */
export function recordSettingChange(change: SettingChange): void {
  const changes = TURNS.current();
  if (!changes) {
    return;
  }
  const first = changes.get(change.id);
  // One that goes on from the turn's first change goes back past both, where
  // the first can.
  changes.set(
    change.id,
    first?.after.value === change.before.value
      ? {
          ...omit(change, ["undoable"]),
          before: first.before,
          ...(first.undoable === false && { undoable: false }),
        }
      : change,
  );
}

/** What the turn's commands set, less what ended where it began. Ends the tracking. */
export function consumeSettingChanges(turn: TurnKey): SettingChange[] {
  const changes = TURNS.take(turn);
  return [...(changes?.values() ?? [])].filter(
    (change) => change.before.value !== change.after.value,
  );
}

const ON = { label: "On", value: "on" };
const OFF = { label: "Off", value: "off" };

/** The workspace's own setting, as `instrument settings` lists it. */
function nextMessageSetting(): AppSetting {
  const id = "suggest-next-message";
  return {
    ...WORKSPACE_SETTINGS[id],
    choices: [ON, OFF],
    id,
    link: `${APP_NAME_SLUG}://settings/${id}`,
    value: suggestsNextMessage() ? ON : OFF,
  };
}

/** Every setting a chat reads and sets: the app's, where there is one, and the workspace's own. */
export function appSettings({
  appSettings: app,
}: Pick<PreferenceReads, "appSettings">): AppSettings {
  return {
    list: async () => [...((await app?.list()) ?? []), nextMessageSetting()],
    set: async (id, value) => {
      if (id === nextMessageSetting().id) {
        const asked = value.toLowerCase();
        if (asked !== "on" && asked !== "off") {
          throw new Error(`${id} takes on, off, not "${value}".`);
        }
        await setSuggestsNextMessage(asked === "on");
      } else if (app) {
        await app.set(id, value);
      } else {
        throw new Error(`no setting "${id}" here.`);
      }
    },
  };
}

/**
 * Whether the settings `ids`, which a turn on the computer `device` changed,
 * can be set back from this one: on that computer, and anywhere where every
 * one of them is the workspace's own, which all its computers share.
 */
export function canSetBackHere(
  ids: readonly string[],
  device: DeviceId | undefined,
): boolean {
  return (
    device === thisDevice() ||
    ids.every((id) => Object.hasOwn(WORKSPACE_SETTINGS, id))
  );
}

/**
 * What each setting holds now, by id: every one of the app's and the
 * workspace's own, and of `ids` the ones that are this computer's, which are
 * read only when asked for.
 */
export async function settingValues(
  preferences: Pick<PreferenceReads, "appSettings">,
  ids: readonly string[],
): Promise<Map<string, string>> {
  const [own, computer] = await Promise.all([
    appSettings(preferences).list(),
    // A computer that can't say what it holds offers no Undo.
    computerSettingValues(ids).catch(() => new Map<string, string>()),
  ]);
  return new Map([
    ...own.map((each) => [each.id, each.value.value] as const),
    ...computer,
  ]);
}

/**
 * Sets each setting back to what it held before, skipping one that no longer
 * holds what the change set: the person has changed it since, and theirs
 * stands. Answers how many went back, and which still hold what the change
 * set: one whose value from before can't be set again, or that didn't take
 * it, as displays the person didn't keep.
 */
export async function undoSettingChanges(
  preferences: Pick<PreferenceReads, "appSettings">,
  changes: readonly SettingChange[],
): Promise<{
  /** The ids of the settings still as the change set them. */
  left: string[];
  skipped: number;
  undone: number;
  /** The changes taken back, each now at its value from before. */
  undoneChanges: SettingChange[];
}> {
  const settings = appSettings(preferences);
  const now = await settingValues(
    preferences,
    changes.map(({ id }) => id),
  );
  const standing = changes.filter(
    (change) =>
      change.undoable !== false && now.get(change.id) === change.after.value,
  );
  const undoneChanges = await undoComputerSettings(
    standing.filter(({ id }) => isComputerSetting(id)),
  );
  for (const change of standing.filter(({ id }) => !isComputerSetting(id))) {
    try {
      await settings.set(change.id, change.before.value);
      undoneChanges.push(change);
    } catch {
      // A value that is gone, such as a microphone since unplugged. Not
      // captured: the error names the computer's microphones.
    }
  }
  const back = new Set(undoneChanges.map(({ id }) => id));
  return {
    left: changes.flatMap(({ after, id }) =>
      now.get(id) === after.value && !back.has(id) ? [id] : [],
    ),
    skipped: changes.length - undoneChanges.length,
    undone: undoneChanges.length,
    undoneChanges,
  };
}
