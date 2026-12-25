import { z } from "zod";

import { type AppManifest, type AppSlug, AppSlugSchema } from "./manifest";

/**
 * An app's ways in: how its service is reached, each a manifest of its own.
 * The one the app was set up on is its setup, as every build reads it; the
 * rest are in the setup's `ways`, by id, which a build before them keeps as
 * it found it. A way is named by the app's slug, a dot and its id
 * (`linear.api`), and everything kept apart per sign-in (the key, the
 * tokens, the connection on this computer) is kept under that name, so a way
 * is set up, tested, connected and refused as an app is.
 */
export const WAY_IDS = ["api", "command", "site", "tools"] as const;

export type WayId = (typeof WAY_IDS)[number];

const WaySlugSchema = z.templateLiteral([z.string(), ".", z.enum(WAY_IDS)]);

/** The id a manifest's way has: what it reaches the service by. */
export function wayIdOf(manifest: AppManifest): WayId {
  switch (manifest.type) {
    case "api": {
      return "api";
    }
    case "cli": {
      return "command";
    }
    case "mcp":
    case "mcp-local": {
      return "tools";
    }
    case "web": {
      return "site";
    }
  }
}

/** The app a slug names, and which of its ways where it names one. */
export function splitWay(slug: string): { app: string; way?: WayId } {
  const way = WaySlugSchema.safeParse(slug).success
    ? WAY_IDS.find((id) => slug.endsWith(`.${id}`))
    : undefined;
  return way === undefined
    ? { app: slug }
    : { app: slug.slice(0, -(way.length + 1)), way };
}

/** The name of one of an app's ways. */
export function waySlug(app: string, way: WayId): AppSlug {
  return AppSlugSchema.parse(`${splitWay(app).app}.${way}`);
}

/** What a way is called in a sentence about its app. */
export const WAY_WORDS: Record<WayId, string> = {
  api: "API",
  command: "command",
  site: "site",
  tools: "tools",
};
