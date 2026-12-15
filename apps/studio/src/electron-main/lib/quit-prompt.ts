import { APP_NAME } from "@instrument-org/shared";
import { listRunningBackgroundProcesses } from "@instrument-org/workspace/electron";

/** Jobs or downloads named one per line before the rest are counted. */
const NAMED_MAX = 5;

/** How much of a command stands in for a job the agent gave no label. */
const COMMAND_PREVIEW_MAX = 60;

/**
 * What each job still running in any chat is called: the agent's own label
 * for the call that started it, or the start of its command when it wrote
 * none.
 */
export function runningJobNames(): string[] {
  return listRunningBackgroundProcesses().map(
    ({ command, explanation }) =>
      explanation?.trim() ||
      (command.length > COMMAND_PREVIEW_MAX
        ? `${command.slice(0, COMMAND_PREVIEW_MAX).trimEnd()}…`
        : command),
  );
}

/** A lead line, then the first names, one per line, and a count of the rest. */
function namedList(lead: string, names: string[]): string {
  const named = names.slice(0, NAMED_MAX);
  const rest = names.length - named.length;
  return [lead, ...named, ...(rest > 0 ? [`and ${rest} more`] : [])].join("\n");
}

/**
 * The quit alert's words and its button, or nothing when quitting stops
 * nothing: the chats with an agent at work, counted, and every job a chat
 * left running and every download still running, named so the person knows
 * what goes with the app, and the private chats, which go with it whether
 * or not they are at work.
 */
export function quitPrompt({
  chatCount,
  downloadNames,
  hasPrivateChats = false,
  jobNames,
}: {
  chatCount: number;
  downloadNames: string[];
  hasPrivateChats?: boolean;
  jobNames: string[];
}): { confirm: string; detail: string; message: string } | undefined {
  if (
    chatCount === 0 &&
    jobNames.length === 0 &&
    downloadNames.length === 0 &&
    !hasPrivateChats
  ) {
    return undefined;
  }
  const parts: string[] = [];
  if (chatCount > 0) {
    parts.push(
      chatCount === 1
        ? "Quitting stops what it's working on."
        : "Quitting stops what they're working on.",
    );
  }
  if (jobNames.length > 0) {
    const also = chatCount > 0 ? " also" : "";
    const lead =
      jobNames.length === 1
        ? `Quitting${also} stops this command, which is still running:`
        : `Quitting${also} stops these commands, which are still running:`;
    parts.push(namedList(lead, jobNames));
  }
  if (downloadNames.length > 0) {
    const also = parts.length > 0 ? " also" : "";
    const lead =
      downloadNames.length === 1
        ? `Quitting${also} cancels this download:`
        : `Quitting${also} cancels these downloads:`;
    parts.push(namedList(lead, downloadNames));
  }
  if (hasPrivateChats) {
    parts.push(
      parts.length > 0
        ? "Quitting also deletes your private chats."
        : "Quitting deletes your private chats.",
    );
  }
  return chatCount > 0
    ? {
        confirm: "Stop and Quit",
        detail: parts.join("\n\n"),
        message: `Stop ${chatCount.toString()} ${chatCount === 1 ? "chat" : "chats"} and quit?`,
      }
    : {
        confirm: "Quit",
        detail: parts.join("\n\n"),
        message: `Quit ${APP_NAME}?`,
      };
}
