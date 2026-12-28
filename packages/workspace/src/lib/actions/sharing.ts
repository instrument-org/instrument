import { type PreferenceReads } from "../settings/preference-reads";

type SharingChoice = Pick<PreferenceReads, "mayShareActions">;

/**
 * Whether the person lets the chat's agent hear what they did in the app,
 * read fresh each time: off, or not read, no message carries the note and
 * `instrument activity` refuses.
 */
export function mayShareActions(preferences: SharingChoice): boolean {
  return whyActionsNotShared(preferences) === undefined;
}

/** Why `instrument activity`, `window history` and `window sites` refuse, or undefined while the person shares what they do. */
export function whyActionsNotShared(
  preferences: SharingChoice,
): string | undefined {
  const mayShare = preferences.mayShareActions?.();
  if (mayShare === true) {
    return undefined;
  }
  return mayShare === false ? TURNED_OFF : NOT_READ;
}

const TURNED_OFF =
  'the user turned off "Share recent activity with chats" in Settings › History, so what they do in the app is not shared. They can turn it back on there.';

const NOT_READ =
  'Instrument could not read whether the user shares what they do in the app with chats ("Share recent activity with chats" in Settings › History), so it is not shared. That is not the user turning it off: go on without it, and say so only if they ask.';
