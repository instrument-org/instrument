import { type AppWait } from "../../schemas/app-wait";
import { APP_COMMAND } from "../commands/app-command";

/**
 * The sentences a call's result ends with when its app calls waited before
 * they were sent, so the agent does not read a slow run as a slow app, and
 * knows how to send one at once.
 */
export function appWaitLines(waits: readonly AppWait[]): string[] {
  if (waits.length === 0) {
    return [];
  }
  return [
    ...waits.map(({ app, calls, longestMs, why }) => {
      const seconds = Math.round(longestMs / 1000);
      const waited = `${calls === 1 ? `1 call to ${app}` : `${calls} calls to ${app}`} waited ${calls === 1 ? "" : "up to "}${seconds} seconds`;
      return why === "paused"
        ? `${waited}, because it refused more requests for a while (HTTP 429).`
        : `${waited} in line, because calls to one app run 8 at a time across every chat and task.`;
    }),
    `\`${APP_COMMAND.name} call --no-wait\` sends one without waiting (in a script, \`instrument.app(slug, wait=False)\` in Python or \`instrument.app(slug, { wait: false })\` in Node).`,
  ];
}
