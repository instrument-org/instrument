import { type AppSlug, AppSlugSchema } from "../../schemas/app-slug";
import { type AppManifest } from "./manifest";

/**
 * An app's ways: how its service is reached, each on a manifest of its own.
 * The one the app was set up on is the app's own setup; a further one is a
 * record beside it (`store.ts`), named by the app's slug, a dot and its id
 * (`linear.api`). Everything kept apart per sign-in (the key, the tokens,
 * the connection on this computer) is kept under that name, so a way is set
 * up, tested, connected and refused as an app is.
 */

/**
 * Ids no way is stored under: a service's site is worked in a tab whatever
 * else reaches it, and a command is an app of its own.
 */
const RESERVED_IDS: ReadonlySet<string> = new Set(["command", "site"]);

/**
 * The id an app's own setup goes by, which no further way of it can have:
 * what a setup's type reaches the service by. A site and a command have none.
 */
export function ownWayId({
  type,
}: {
  type?: unknown;
}): "api" | "tools" | undefined {
  switch (type) {
    case "api": {
      return "api";
    }
    case "mcp":
    case "mcp-local": {
      return "tools";
    }
    default: {
      return undefined;
    }
  }
}

/** Whether no way can have the id, whatever it is on. */
export function isReservedWayId(id: string): boolean {
  return RESERVED_IDS.has(id);
}

/**
 * Whether a further way of this id can be on a setup of this type: `api` and
 * `tools` say what they are on, and any other id is on an API or a server.
 */
export function wayTakes(id: string, setup: { type?: unknown }): boolean {
  const own = ownWayId(setup);
  return (
    own !== undefined &&
    !isReservedWayId(id) &&
    (id === own || (id !== "api" && id !== "tools"))
  );
}

/** The app a slug names, and the id of its way where it names one. */
export function splitWay(slug: string): { app: string; way?: string } {
  const dot = slug.indexOf(".");
  return dot === -1
    ? { app: slug }
    : { app: slug.slice(0, dot), way: slug.slice(dot + 1) };
}

/** The name of one of an app's ways. */
export function waySlug(app: string, way: string): AppSlug {
  return AppSlugSchema.parse(`${splitWay(app).app}.${way}`);
}

/** The name requests go by for an app's API: the app's own, but for one of another id. */
export function requestedAs(slug: string): string {
  const { app, way } = splitWay(slug);
  return way === "api" ? app : slug;
}

/** What a manifest reaches its service by, in a sentence about the app. */
export function reachWord({ type }: Pick<AppManifest, "type">): string {
  switch (type) {
    case "api": {
      return "API";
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
