import { shownName, withoutWww } from "@instrument-org/shared";

import { type PermissionAsk } from "../../schemas/chat-state";

/**
 * Where Voice Memos keeps its recordings, from the home folder. macOS opens
 * it to an app only when the person chooses it in that app's folder panel:
 * it has no switch in System Settings, and adding it there opens nothing.
 */
export const VOICE_MEMOS_FOLDER =
  "Library/Group Containers/group.com.apple.VoiceMemos.shared";

export function isVoiceMemosFolder(hostPath: string): boolean {
  return hostPath.endsWith(`/${VOICE_MEMOS_FOLDER}`);
}

/**
 * The folder or app an ask is about, as a line names it: a folder's name in
 * curly quotes, as a name the person chose, and an app's name as the app
 * calls itself.
 */
export function askTargetName(
  kind: PermissionAsk["kind"],
  target: string,
): string {
  if (kind !== "folder") {
    return target;
  }
  return `“${isVoiceMemosFolder(target) ? "Voice Memos" : shownName(target)}”`;
}

/** A page's site as a line names it, its host without `www.`; undefined for no address or one with no host. */
export function siteOf(url: string | undefined): string | undefined {
  if (!url) {
    return undefined;
  }
  try {
    return withoutWww(new URL(url).hostname) || undefined;
  } catch {
    return undefined;
  }
}
