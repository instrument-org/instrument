import { type AppWay, catalogEntryForApp } from "./catalog";
import { type AppManifest } from "./manifest";

/**
 * The way an app was set up on, where that way has steps the person takes
 * on this computer: a command's, as its service's directory entry writes
 * them, or the one step every command needs when no entry does. Undefined
 * for an app connected any other way.
 */
export function wayOfApp(
  slug: string,
  manifest: AppManifest,
  name: string,
): Pick<AppWay, "steps"> | undefined {
  if (manifest.type !== "cli") {
    return undefined;
  }
  const written = catalogEntryForApp(slug, manifest)?.ways?.find(
    (way) => way.reach?.format === "cli" && way.reach.name === manifest.command,
  );
  return (
    written ?? {
      steps: [
        {
          check: { command: manifest.command },
          text: `Install ${name}’s ${manifest.command} command.`,
        },
      ],
    }
  );
}
