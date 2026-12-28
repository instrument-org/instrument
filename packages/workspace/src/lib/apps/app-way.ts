import { type AppStep, appProgramLaunch, catalogEntryForApp } from "./catalog";
import { APP_SCRIPTS_FORMAT } from "../mac-apps/app-scripts";
import { commandSignIn } from "./command-sign-ins";
import { type AppManifest } from "./manifest";

/** The steps of the way an app was set up on, and how many of them come before it connects. */
export type AppWaySteps = {
  /**
   * How many of the steps, from the first, the person takes before the app
   * can connect. The rest are theirs to take or leave once it has.
   */
  before: number;
  steps: AppStep[];
};

/**
 * The steps the person takes for an app, on the way it was set up on: what
 * its service's directory entry says comes before it connects (installing
 * the app, turning on a setting in it), then what the entry says they may
 * still do once it has (`thenSteps`). A command with no entry has the one
 * step every command needs. A step that asks for the key is left out: the
 * app waits on its key once its steps are done (`needs-key`), and the key
 * card asks for it. Undefined for an app with no steps either side.
 */
export function wayOfApp(
  slug: string,
  manifest: AppManifest,
  name: string,
): AppWaySteps | undefined {
  const entry = catalogEntryForApp(slug, manifest);
  if (manifest.type === "cli") {
    // Asked for by its sign-in, with nothing for the person to do first.
    if (commandSignIn(manifest.command) !== undefined) {
      return undefined;
    }
    const written = entry?.ways?.find(
      (way) =>
        way.reach?.format === "cli" && way.reach.name === manifest.command,
    );
    const steps = written?.steps ?? [
      {
        check: { command: manifest.command },
        text: `Install ${name}’s ${manifest.command} command.`,
      },
    ];
    return { before: steps.length, steps };
  }
  const surface = entry?.interfaces.find((candidate) =>
    manifest.type === "mcp" || manifest.type === "api"
      ? sameAddress(candidate.endpoint, manifest.url)
      : manifest.type !== "mcp-local"
        ? false
        : manifest.runtime === "app"
          ? candidate.format === "mcp-app" &&
            manifest.macApp !== undefined &&
            candidate.bundleId === manifest.macApp &&
            candidate.program === manifest.package &&
            appProgramLaunch(manifest.macApp, manifest.package) !== undefined
          : manifest.runtime === "bundle"
            ? candidate.format === "mcp-bundle" &&
              candidate.bundleId === manifest.macApp
            : manifest.runtime === "bundled"
              ? candidate.format === APP_SCRIPTS_FORMAT &&
                entry.slug === manifest.package
              : candidate.format === "mcp-local" &&
                candidate.package === manifest.package,
  );
  const before = (surface?.steps ?? []).filter(
    ({ action }) => !(action !== undefined && "key" in action),
  );
  const after = surface?.thenSteps ?? [];
  return before.length + after.length === 0
    ? undefined
    : { before: before.length, steps: [...before, ...after] };
}

function sameAddress(one: string | undefined, other: string): boolean {
  return one?.replace(/\/+$/, "") === other.replace(/\/+$/, "");
}
