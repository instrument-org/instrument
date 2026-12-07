import { type AppWay, catalogEntryForApp } from "./catalog";
import { type AppManifest } from "./manifest";

/**
 * The way an app was set up on, where that way has steps the person takes
 * on this computer: a command's, as its service's directory entry writes
 * them, or the one step every command needs when no entry does; and for an
 * app at an address the directory has, what the entry says the person may
 * still do once it is connected (`thenSteps`). Undefined for any other app.
 */
export function wayOfApp(
  slug: string,
  manifest: AppManifest,
  name: string,
): Pick<AppWay, "steps"> | undefined {
  if (manifest.type === "mcp" || manifest.type === "api") {
    const steps = catalogEntryForApp(slug, manifest)?.interfaces.find(
      (surface) => sameAddress(surface.endpoint, manifest.url),
    )?.thenSteps;
    return steps === undefined ? undefined : { steps };
  }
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

function sameAddress(one: string | undefined, other: string): boolean {
  return one?.replace(/\/+$/, "") === other.replace(/\/+$/, "");
}
