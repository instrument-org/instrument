import { APP_NAME } from "@instrument-org/shared";

import { hostClient } from "./workspace-host-client";

/** Jobs or downloads named one per line before the rest are counted. */
const NAMED_MAX = 5;

/** How much of a command stands in for a job the agent gave no label. */
const COMMAND_PREVIEW_MAX = 60;

/**
 * What each job still running in any chat is called: the agent's own label
 * for the call that started it, or the start of its command when it wrote
 * none.
 */
export async function runningJobNames(): Promise<string[]> {
  return (await hostClient().internal.control.quit.runningJobs()).map(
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
 * nothing: the chats with an agent at work, counted, every job a chat left
 * running and every download still running, named so the person knows what
 * goes with the app, and the scheduled chats this computer runs, counted,
 * which wait for the next launch.
 */
export function quitPrompt({
  chatCount,
  downloadNames,
  jobNames,
  scheduledCount = 0,
}: {
  chatCount: number;
  downloadNames: string[];
  jobNames: string[];
  scheduledCount?: number;
}): { confirm: string; detail: string; message: string } | undefined {
  if (
    chatCount === 0 &&
    jobNames.length === 0 &&
    downloadNames.length === 0 &&
    scheduledCount === 0
  ) {
    return undefined;
  }
  const parts: string[] = [];
  if (chatCount > 0) {
    parts.push(
      chatCount === 1
        ? "Quitting stops what it’s working on."
        : "Quitting stops what they’re working on.",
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
  if (scheduledCount > 0) {
    parts.push(
      `${scheduledCount.toString()} ${scheduledCount === 1 ? "scheduled chat" : "scheduled chats"} won’t run until you open ${APP_NAME} again.`,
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
