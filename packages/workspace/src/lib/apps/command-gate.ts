import nodePath from "node:path";

import { APP_COMMAND } from "../../model-text/commands/app-command";
import { TOOL_NAMES } from "../../tools/name";
import { commandWaitsOnApp } from "../../model-text/commands/command-sign-in-model-text";
import { catalogEntryCli, catalogEntryForApp, getAppCatalog } from "./catalog";
import {
  canGiveSignIn,
  type CommandSignIn,
  commandSignIn,
} from "./command-sign-ins";
import { type WorkspaceAppsConfig } from "../../types";
import { REACHABLE_APPS } from "../permissions/apps";
import { isConnected } from "./connection";
import { listApps } from "./store";

/**
 * What an app says of running its command line: refused until the app is
 * connected, for a command whose sign-in the sandbox hides
 * (`commandSignIn`), run with that sign-in or without it, or, for a program
 * that acts through a Mac app (`REACHABLE_APPS`), the connected app whose
 * tools do its work.
 */
export type AppCommandGate =
  | { connectedAs: string }
  | { refusal: string }
  | { signIn: "declined" | "use" | "unsupported" };

/**
 * How a shell asks `appCommandGate` of a program: where it runs in the bash
 * worker, which has no apps, of the host.
 */
export type AskAppCommandGate = (
  name: string,
) => Promise<AppCommandGate | undefined>;

/**
 * Whether a program may run yet, for one that is an app's own command line:
 * the app it belongs to is not connected, or the directory reaches a service
 * by it and no app is set up. Connecting the app is the person's go-ahead
 * for a chat to work in it, so the command waits on that. Undefined for any
 * other program, and for a connected app's that needs nothing more. A Mac
 * app in `REACHABLE_APPS` is asked about by its server's name as well.
 */
export async function appCommandGate(
  apps: Pick<WorkspaceAppsConfig, "connections">,
  name: string,
): Promise<AppCommandGate | undefined> {
  const signIn = commandSignIn(name);
  if (signIn !== undefined) {
    return signInGate(apps, signIn);
  }
  const { apps: present } = await listApps();
  const reachable = REACHABLE_APPS.find(
    ({ programs, server }) =>
      server === name ||
      programs.some((program) => nodePath.posix.basename(program) === name),
  );
  if (reachable !== undefined) {
    for (const { manifest, manifestHash, slug } of present) {
      if (
        manifest.type === "mcp-local" &&
        manifest.runtime === "bundled" &&
        manifest.package === reachable.server &&
        isConnected(await apps.connections.get(slug), manifestHash)
      ) {
        return { connectedAs: slug };
      }
    }
    return undefined;
  }
  const app = present.find(
    (each) => each.manifest.type === "cli" && each.manifest.command === name,
  );
  if (app !== undefined) {
    return isConnected(await apps.connections.get(app.slug), app.manifestHash)
      ? undefined
      : {
          refusal: `\`${name}\` is ${app.name}'s command line, and ${app.name} is not connected yet. Ask with ${TOOL_NAMES.connectApp} for "${app.slug}": its card walks the user through what is left, and you are woken once it is connected. Do not look for its files on disk instead.`,
        };
  }
  const entry = getAppCatalog().find(
    (each) => catalogEntryCli(each)?.command === name,
  );
  return entry === undefined
    ? undefined
    : {
        refusal: `\`${name}\` is ${entry.name}'s command line, and ${entry.name} is not set up as an app yet: \`${APP_COMMAND.name} catalog ${entry.slug}\` has the set-up line, and ${TOOL_NAMES.connectApp} connects it. Do not look for its files on disk instead.`,
      };
}

async function signInGate(
  apps: Pick<WorkspaceAppsConfig, "connections">,
  signIn: CommandSignIn,
): Promise<AppCommandGate> {
  if (!canGiveSignIn(signIn)) {
    return { signIn: "unsupported" };
  }
  const { apps: present } = await listApps();
  // Any app of the command's, since one can be set up by hand under another name.
  for (const app of present) {
    if (
      app.manifest.type === "cli" &&
      app.manifest.command === signIn.command &&
      isConnected(await apps.connections.get(app.slug), app.manifestHash)
    ) {
      return { signIn: "use" };
    }
  }
  if ((await apps.connections.get(signIn.slug))?.status === "declined") {
    return { signIn: "declined" };
  }
  let connectedAs: string | undefined;
  for (const each of present) {
    if (
      (each.manifest.type === "mcp" || each.manifest.type === "api") &&
      catalogEntryForApp(each.slug, each.manifest)?.slug === signIn.service &&
      isConnected(await apps.connections.get(each.slug), each.manifestHash)
    ) {
      connectedAs = each.slug;
      break;
    }
  }
  const service =
    getAppCatalog().find((entry) => entry.slug === signIn.service)?.name ??
    signIn.service;
  return { refusal: commandWaitsOnApp(signIn, { connectedAs, service }) };
}
