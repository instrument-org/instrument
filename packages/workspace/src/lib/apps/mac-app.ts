import os from "node:os";

import { publisher } from "../../rpc/publisher";
import { type AskingCall } from "../chat/asks";
import { macAppWithBundleId } from "../mac-apps/bundled-apps";
import { macosRefusalIn } from "../mac-apps/refusal";
import { type MacAppDefinition } from "../mac-apps/tool";
import {
  folderOfApp,
  lookAgainAtMacApp,
  lookAgainAtMacApps,
  lookedAtMacAppStatus,
  macAppStatus,
  macosAppCard,
  macosAppFolderCard,
  noteMacAppAnswer,
} from "../permissions/macos";
import { appleAppFoldersIn } from "../permissions/ask-target";
import { reachedByPermission } from "../permissions/macos-permission-apps";
import { workspacePlaces } from "../workspace-places";
import {
  bundledMacApp,
  macosRefusalError,
  platformOf,
} from "./bundled-mac-app";
import type { AppConnection } from "./connection";
import { type AppManifest } from "./manifest";

/**
 * The bundled Mac app for the Mac app `bundleId` names, where this computer
 * and build can run it: the app's own system, the server shipped, and the
 * helper too for the apps it answers.
 */
export function bundledMacAppHere(
  bundleId: string,
): MacAppDefinition | undefined {
  const { macAppsServer, macHelperBinPath } = workspacePlaces();
  const app = macAppWithBundleId(bundleId);
  if (
    app === undefined ||
    macAppsServer === undefined ||
    process.platform !== platformOf(app)
  ) {
    return undefined;
  }
  return app.through === "helper" && macHelperBinPath === undefined
    ? undefined
    : app;
}

/**
 * The arguments with each file argument of the tool (Mail's attachments)
 * resolved by `readableFile`, which holds it to the chat's folder rules and
 * throws what it refuses: the app reads it outside every sandbox.
 */
export async function withReadableFiles(
  app: MacAppDefinition,
  tool: string,
  args: Record<string, unknown>,
  readableFile: (named: string) => Promise<string>,
): Promise<Record<string, unknown>> {
  const files = app.tools.find((each) => each.name === tool)?.files ?? [];
  const resolved = { ...args };
  for (const name of files) {
    const given: unknown = resolved[name];
    if (Array.isArray(given)) {
      const each: unknown[] = given;
      resolved[name] = await Promise.all(
        each.map((named) =>
          typeof named === "string" ? readableFile(named) : named,
        ),
      );
    } else if (typeof given === "string") {
      resolved[name] = await readableFile(given);
    }
  }
  return resolved;
}

/**
 * The arguments with each folder argument of the tool (where Photos copies
 * go) resolved by `writableFolder`, which holds it to the chat's folder
 * rules for writing and throws what it refuses: the app writes there
 * outside every sandbox.
 */
export async function withWritableFolders(
  app: MacAppDefinition,
  tool: string,
  args: Record<string, unknown>,
  writableFolder: (named: string) => Promise<string>,
): Promise<Record<string, unknown>> {
  const folders = app.tools.find((each) => each.name === tool)?.folders ?? [];
  const resolved = { ...args };
  for (const name of folders) {
    const given: unknown = resolved[name];
    if (typeof given === "string") {
      resolved[name] = await writableFolder(given);
    }
  }
  return resolved;
}

/** Whether the tool reaches the app through what macOS asks about for it (`MacAppTool.reachesApp`). */
export function toolReachesApp(app: MacAppDefinition, tool: string): boolean {
  return app.tools.find((each) => each.name === tool)?.reachesApp ?? true;
}

/**
 * Whether a call of the tool with these arguments controls the app through
 * its scripting (Photos' search, Music's playback), which macOS asks about
 * under Automation apart from the app's data.
 */
export function callNeedsAutomation(
  app: MacAppDefinition,
  tool: string,
  args: Record<string, unknown>,
): boolean {
  const automation =
    app.tools.find((each) => each.name === tool)?.automation ?? [];
  return (
    automation === true || automation.some((name) => args[name] !== undefined)
  );
}

/**
 * Whether the tool only controls the app through its scripting (Music's
 * playback), so macOS is asked about Automation alone and not about the
 * app's data.
 */
export function toolOnlyControlsApp(
  app: MacAppDefinition,
  tool: string,
): boolean {
  return app.tools.find((each) => each.name === tool)?.automation === true;
}

/**
 * The card for what a Mac app's tool result says of macOS, raised once the
 * server named its refusal: refused outright, or an Apple Event that timed
 * out while macOS's prompt was up, which macOS is asked about now. Undefined
 * when the result names none, or the timeout was the app being slow.
 */
export async function macosRefusalCard({
  app,
  asker,
  isError,
  meta,
}: {
  app: MacAppDefinition;
  asker: AskingCall;
  isError: boolean;
  meta: unknown;
}): Promise<{ askId: string; message: string } | undefined> {
  const refusal = isError ? macosRefusalIn(meta) : undefined;
  // A message sent says nothing of the folder Messages is read from, so an
  // app with a folder is told by a look at it, whatever the call answered.
  const hasFolder = folderOfApp(app) !== undefined;
  if (hasFolder) {
    await lookAgainAtFolderOf(app);
  }
  if (refusal === undefined) {
    if (!isError && !hasFolder) {
      noteMacAppAnswer(app, "allowed");
    }
    return undefined;
  }
  if (refusal.folder !== undefined) {
    return macosAppFolderCard(asker, app, refusal.folder);
  }
  const { automation, bundleId, name } = refusal;
  // Another app one of the tools controls is named by the refusal.
  const refused = name === undefined ? app : { bundleId, name };
  if (refusal.reason === "denied") {
    noteMacAppAnswer(refused, "denied", { automation });
    return macosAppCard(asker, refused, { automation, known: "denied" });
  }
  return macosAppCard(asker, refused, { automation });
}

/**
 * Looks again inside the folder `app` is read from, and has every list of
 * apps read again when macOS's answer moved, as the person choosing it on a
 * chat's card moves it.
 */
async function lookAgainAtFolderOf(app: MacAppDefinition): Promise<void> {
  const before = await lookedAtMacAppStatus(app);
  if ((await lookAgainAtMacApp(app)) !== before) {
    publisher.publish("app.updated", null);
  }
}

/**
 * macOS's answer on the app reaching the Mac app the manifest runs the
 * bundled server of, asked now: its prompt when nobody has answered yet,
 * waited on. Undefined for any other app.
 */
export async function askMacosForBundledApp(
  manifest: AppManifest,
): Promise<"allowed" | "denied" | "not-asked" | "unknown" | undefined> {
  const app = bundledMacApp(manifest);
  return app === undefined ? undefined : macAppStatus(app, { request: true });
}

/**
 * An app's connection as macOS stands on the Mac app it runs the bundled
 * server of, looked at without asking: connected where macOS never asked
 * reads as waiting on Connect, which asks it, and connected where macOS
 * refuses reads as failed. Everything else, and an app macOS can't say
 * about now (one it answers for only while it runs), reads as recorded.
 * Nothing of this is written.
 */
export async function connectionAsMacosSays(
  manifest: AppManifest,
  connection: AppConnection | undefined,
): Promise<AppConnection | undefined> {
  const app = bundledMacApp(manifest);
  if (app === undefined || connection?.status !== "connected") {
    return connection;
  }
  switch (await lookedAtMacAppStatus(app)) {
    case "not-asked": {
      return { ...connection, status: "needs-approval" };
    }
    case "denied": {
      return {
        ...connection,
        error: macosRefusalError(app),
        status: "failed",
      };
    }
    case "allowed":
    case "unknown": {
      return connection;
    }
  }
}

/**
 * The folder connecting the app has the person choose, looked at now: the
 * one Messages' or Voice Memos' tools read, while macOS keeps Instrument out
 * of it. Undefined once macOS lets Instrument in, where there is no such
 * folder, and for any other app.
 */
export async function folderToChooseFor(
  manifest: AppManifest,
): Promise<undefined | { holds: string; path: string }> {
  const app = bundledMacApp(manifest);
  const folder = app && folderOfApp(app);
  if (
    app === undefined ||
    folder === undefined ||
    (await lookAgainAtMacApp(app)) !== "not-asked"
  ) {
    return undefined;
  }
  return { holds: folder.app.holds, path: folder.path };
}

/**
 * The bundled servers of the Mac apps whose folder macOS keeps Instrument out
 * of, as last looked at: connecting one has the person choose its folder.
 */
export async function macAppFoldersToChoose(): Promise<string[]> {
  const closed = await Promise.all(
    appleAppFoldersIn(os.homedir()).map(async ({ app }) =>
      (await lookedAtMacAppStatus(app)) === "not-asked" ? [app.server] : [],
    ),
  );
  return closed.flat();
}

/**
 * Whether connecting the Mac app the manifest runs the bundled server of has
 * macOS ask the person. Not for one whose data is in a folder
 * (`macAppFoldersToChoose`), nor for any other app.
 */
export function connectingAsksMacos(manifest: AppManifest): boolean {
  const app = bundledMacApp(manifest);
  return app !== undefined && reachedByPermission(app);
}

/** Every app's connection by slug, each as `connectionAsMacosSays` reads it. */
export async function connectionsAsMacosSays(
  apps: { manifest: AppManifest; slug: string }[],
  connections: Record<string, AppConnection>,
): Promise<Record<string, AppConnection>> {
  const read = { ...connections };
  await Promise.all(
    apps.map(async ({ manifest, slug }) => {
      const connection = await connectionAsMacosSays(
        manifest,
        connections[slug],
      );
      if (connection !== undefined) {
        read[slug] = connection;
      }
    }),
  );
  return read;
}

/**
 * Looks again at where macOS stands on the Mac apps looked at before, which
 * macOS sends no word of, and has every list of apps read again when that
 * moved.
 */
export async function lookAgainAtBundledMacApps(): Promise<void> {
  if (await lookAgainAtMacApps()) {
    publisher.publish("app.updated", null);
  }
}
