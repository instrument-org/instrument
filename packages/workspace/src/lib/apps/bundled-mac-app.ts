import { APP_NAME } from "@instrument-org/shared";

import { macAppNamed } from "../mac-apps/bundled-apps";
import { type MacAppDefinition } from "../mac-apps/tool";
import { type AppManifest } from "./manifest";

/**
 * The Mac app an app's manifest runs the bundled server of, whatever the
 * app's own slug: what decides the gate on its tools (`mac-app.ts`), so an
 * app of any name pointed at Mail is held to Mail's.
 */
export function bundledMacApp(
  manifest: AppManifest,
): MacAppDefinition | undefined {
  return manifest.type === "mcp-local" && manifest.runtime === "bundled"
    ? macAppNamed(manifest.package)
    : undefined;
}

/** The system a bundled app runs on. */
export function platformOf(app: MacAppDefinition): NodeJS.Platform {
  return app.platform ?? "darwin";
}

/** What a connection says when macOS gave no answer about `app`, which counts as no yes. */
export function macosUnsaidError(app: MacAppDefinition): string {
  return `macOS didn’t say whether ${APP_NAME} can use ${app.macosName ?? app.name}.`;
}

/**
 * What a connection macOS refuses says of `app`: the permission the app
 * needs, which is controlling a Mac app reached through its scripts and
 * access to the data of one reached through the helper.
 */
export function macosRefusalError(app: MacAppDefinition): string {
  return app.through === "helper"
    ? `${APP_NAME} needs access to ${app.name}.`
    : `${APP_NAME} needs permission to control ${app.macosName ?? app.name}.`;
}
