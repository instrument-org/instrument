import { APP_NAME } from "@instrument-org/shared";

/** Jobs or downloads named one per line before the rest are counted. */
const NAMED_MAX = 5;

/** How much of a command stands in for a job the agent gave no label. */
const COMMAND_PREVIEW_MAX = 60;

/**
 * What each job still running in any chat (`quit.runningJobs`) is called:
 * the agent's own label for the call that started it, or the start of its
 * command when it wrote none.
 */
export function jobNamesOf(
  jobs: readonly { command: string; explanation?: string }[],
): string[] {
  return jobs.map(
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
 * nothing: the files whose changes are not saved, named first since those
 * changes are lost (`areSavesUnderWay` where one may be only slow to save),
 * the chats with an agent at work, counted, an
 * upgrade of the workspace folder running (`updating`), which the next launch
 * finishes, every job a chat left running and every download still running,
 * named so the person knows what goes with the app, the scheduled chats whose
 * run waits to start (`waitingCount`), counted, and those this computer runs,
 * counted, which wait for the next launch.
 */
export function quitPrompt({
  areSavesUnderWay = false,
  chatCount,
  downloadNames,
  jobNames,
  scheduledCount = 0,
  unsavedFileNames = [],
  updating = false,
  waitingCount = 0,
}: {
  areSavesUnderWay?: boolean;
  chatCount: number;
  downloadNames: string[];
  jobNames: string[];
  scheduledCount?: number;
  unsavedFileNames?: string[];
  updating?: boolean;
  waitingCount?: number;
}): { confirm: string; detail: string; message: string } | undefined {
  if (
    chatCount === 0 &&
    jobNames.length === 0 &&
    downloadNames.length === 0 &&
    scheduledCount === 0 &&
    waitingCount === 0 &&
    unsavedFileNames.length === 0 &&
    !updating
  ) {
    return undefined;
  }
  const parts: string[] = [];
  if (unsavedFileNames.length > 0) {
    const files = unsavedFileNames.length === 1 ? "this file" : "these files";
    parts.push(
      namedList(
        `Your changes to ${files} ${areSavesUnderWay ? "haven’t been saved yet" : "couldn’t be saved"} and will be lost:`,
        unsavedFileNames,
      ),
    );
    if (chatCount > 0) {
      parts.push(
        chatCount === 1
          ? "Quitting also stops what 1 chat is working on."
          : `Quitting also stops what ${chatCount.toString()} chats are working on.`,
      );
    }
  }
  if (updating) {
    const finishes = `If you quit, the update finishes the next time you open ${APP_NAME}.`;
    parts.push(
      chatCount > 0 || parts.length > 0
        ? `Your ${APP_NAME} folder is also being updated. ${finishes}`
        : finishes,
    );
  }
  if (jobNames.length > 0) {
    const also = parts.length > 0 ? " also" : "";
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
  if (waitingCount > 0) {
    parts.push(
      waitingCount === 1
        ? "1 scheduled chat is about to run."
        : `${waitingCount.toString()} scheduled chats are about to run.`,
    );
  }
  if (scheduledCount > 0) {
    parts.push(
      `${scheduledCount.toString()} ${scheduledCount === 1 ? "scheduled chat" : "scheduled chats"} won’t run until you open ${APP_NAME} again.`,
    );
  }
  if (unsavedFileNames.length > 0) {
    return {
      confirm: "Discard and Quit",
      detail: parts.join("\n\n"),
      message: "Discard changes and quit?",
    };
  }
  return chatCount > 0
    ? {
        confirm: "Stop and Quit",
        detail: parts.join("\n\n"),
        message: `Stop ${chatCount.toString()} ${chatCount === 1 ? "chat" : "chats"} and quit?`,
      }
    : updating
      ? {
          confirm: "Quit Anyway",
          detail: parts.join("\n\n"),
          message: `${APP_NAME} is updating your ${APP_NAME} folder`,
        }
      : {
          confirm: "Quit",
          detail: parts.join("\n\n"),
          message: `Quit ${APP_NAME}?`,
        };
}
