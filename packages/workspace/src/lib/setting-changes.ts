import { type SessionMessageDataPart } from "../schemas/session/message-data-part";
import { type AppSettings } from "./app-settings";
import { type TurnKey, TurnTrackers } from "./turn-context";
import { getWorkspaceConfig } from "./workspace-config";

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
  const before =
    first?.after.value === change.before.value ? first.before : change.before;
  changes.set(change.id, { ...change, before });
}

/** What the turn's commands set, less what ended where it began. Ends the tracking. */
export function consumeSettingChanges(turn: TurnKey): SettingChange[] {
  const changes = TURNS.take(turn);
  return [...(changes?.values() ?? [])].filter(
    (change) => change.before.value !== change.after.value,
  );
}

/** The app's settings, or why there are none to reach. */
export function appSettings(): AppSettings {
  const settings = getWorkspaceConfig().appSettings;
  if (!settings) {
    throw new Error("the app's settings cannot be reached here.");
  }
  return settings;
}

/**
 * Sets each setting back to what it held before, skipping one that no longer
 * holds what the change set: the person has changed it since, and theirs
 * stands. Answers how many went back.
 */
export async function undoSettingChanges(
  changes: readonly SettingChange[],
): Promise<{
  skipped: number;
  undone: number;
  /** The changes taken back, each now at its value from before. */
  undoneChanges: SettingChange[];
}> {
  const settings = appSettings();
  const now = new Map(
    (await settings.list()).map((each) => [each.id, each.value.value]),
  );
  const undoneChanges: SettingChange[] = [];
  for (const change of changes) {
    if (now.get(change.id) !== change.after.value) {
      continue;
    }
    try {
      await settings.set(change.id, change.before.value);
      undoneChanges.push(change);
    } catch {
      // A value that is gone, such as a microphone since unplugged. Not
      // captured: the error names the computer's microphones.
    }
  }
  return {
    skipped: changes.length - undoneChanges.length,
    undone: undoneChanges.length,
    undoneChanges,
  };
}
