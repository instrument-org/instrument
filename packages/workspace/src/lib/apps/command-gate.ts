import { APP_COMMAND } from "../../model-text/commands/app-command";
import { TOOL_NAMES } from "../../tools/name";
import { catalogEntryCli, getAppCatalog } from "./catalog";
import { isConnected, readConnection } from "./connection";
import { listApps } from "./store";

/**
 * Why a program may not run yet, for one that is an app's own command line:
 * the app it belongs to is not connected, or the directory reaches a service
 * by it and no app is set up. Connecting the app is the person's go-ahead
 * for a chat to work in it, so the command waits on that. Undefined for any
 * other program, and for a connected app's.
 */
export async function appCommandRefusal(
  name: string,
): Promise<string | undefined> {
  return (asksElsewhere ?? appCommandRefusalHere)(name);
}

let asksElsewhere: typeof appCommandRefusalHere | undefined;

/**
 * Sends the question to where the apps can be read: the bash worker has no
 * apps of its own, and asks the main thread.
 */
export function setAppCommandGate(ask: typeof appCommandRefusalHere): void {
  asksElsewhere = ask;
}

/** `appCommandRefusal`, answered from this thread's own apps. */
export async function appCommandRefusalHere(
  name: string,
): Promise<string | undefined> {
  const { apps } = await listApps();
  const app = apps.find(
    (each) => each.manifest.type === "cli" && each.manifest.command === name,
  );
  if (app !== undefined) {
    return isConnected(await readConnection(app.slug), app.manifestHash)
      ? undefined
      : `\`${name}\` is ${app.name}'s command line, and ${app.name} is not connected yet. Ask with ${TOOL_NAMES.connectApp} for "${app.slug}": its card walks the user through what is left, and you are woken once it is connected. Do not look for its files on disk instead.`;
  }
  const entry = getAppCatalog().find(
    (each) => catalogEntryCli(each)?.command === name,
  );
  return entry === undefined
    ? undefined
    : `\`${name}\` is ${entry.name}'s command line, and ${entry.name} is not set up as an app yet: \`${APP_COMMAND.name} catalog ${entry.slug}\` has the set-up line, and ${TOOL_NAMES.connectApp} connects it. Do not look for its files on disk instead.`;
}
