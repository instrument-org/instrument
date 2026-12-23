import { APP_NAME } from "@instrument-org/shared";

import { publisher } from "../../rpc/publisher";
import { type AskingCall } from "../chat/asks";
import { macAppNamed, macAppWithBundleId } from "../mac-apps/bundled-apps";
import { macosRefusalIn } from "../mac-apps/refusal";
import { type MacAppDefinition } from "../mac-apps/tool";
import {
  lookAgainAtMacApps,
  lookedAtMacAppStatus,
  macAppStatus,
  macosAppCard,
  noteMacAppAnswer,
} from "../permissions/macos";
import { getWorkspaceConfig } from "../workspace-config";
import type { AppConnection } from "./connection";
import { type AppManifest } from "./manifest";

/**
 * The Mac app an app's manifest runs the bundled server of, whatever the
 * app's own slug: what decides the gate below, so an app of any name
 * pointed at Mail is held to Mail's.
 */
export function bundledMacApp(
  manifest: AppManifest,
): MacAppDefinition | undefined {
  return manifest.type === "mcp-local" && manifest.runtime === "bundled"
    ? macAppNamed(manifest.package)
    : undefined;
}

/**
 * The bundled Mac app for the Mac app `bundleId` names, where this computer
 * and build can run it: macOS, the server shipped, and the helper too for
 * the apps it answers.
 */
export function bundledMacAppHere(
  bundleId: string,
): MacAppDefinition | undefined {
  const { macAppsServer, macHelperBinPath } = getWorkspaceConfig();
  if (process.platform !== "darwin" || macAppsServer === undefined) {
    return undefined;
  }
  const app = macAppWithBundleId(bundleId);
  return app?.through === "helper" && macHelperBinPath === undefined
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
  if (refusal === undefined) {
    if (!isError) {
      noteMacAppAnswer(app, "allowed");
    }
    return undefined;
  }
  const { automation } = refusal;
  if (refusal.reason === "denied") {
    noteMacAppAnswer(app, "denied", { automation });
    return macosAppCard(asker, app, { automation, known: "denied" });
  }
  return macosAppCard(asker, app, { automation });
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
    default: {
      return connection;
    }
  }
}

/**
 * What a connection macOS refuses says of `app`: the permission the app
 * needs, which is controlling a Mac app reached through its scripts and
 * access to the data of one reached through the helper.
 */
export function macosRefusalError(app: MacAppDefinition): string {
  return app.through === "helper"
    ? `${APP_NAME} needs access to ${app.name}.`
    : `${APP_NAME} needs permission to control ${app.name}.`;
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
