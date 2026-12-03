import {
  APP_DOMAIN,
  type AppFlavor,
  LEGACY_APP_DOMAIN,
} from "@instrument-org/shared";
import { z } from "zod";

/** The platform API servers a developer can point the app at by name. */
const PLATFORM_API_SERVERS = {
  local: "http://localhost:49100",
  production: `https://api.${APP_DOMAIN}`,
  staging: `https://staging.api.${APP_DOMAIN}`,
} as const;

/**
 * The origin production and staging had on the earlier domain, by their
 * origin now. Both still answer there, for builds made before the move, and
 * the sign-ins those builds kept are under it.
 */
const LEGACY_PLATFORM_API_ORIGINS: Record<string, string> = {
  [PLATFORM_API_SERVERS.production]: `https://api.${LEGACY_APP_DOMAIN}`,
  [PLATFORM_API_SERVERS.staging]: `https://staging.api.${LEGACY_APP_DOMAIN}`,
};

const NAMED_SERVERS = ["production", "staging", "local"] as const;

type NamedServer = (typeof NAMED_SERVERS)[number];

const SERVER_LABELS: Record<NamedServer, string> = {
  local: "Local",
  production: "Production",
  staging: "Staging",
};

/**
 * Which platform API server a developer chose in Settings: one by name, or
 * any http(s) address. Unset means the one the build was made against.
 */
export const PlatformApiServerSchema = z.union([
  z.enum(NAMED_SERVERS),
  z.object({
    // Call sites append paths to it, which a query or fragment would swallow.
    custom: z.url({ protocol: /^https?$/ }).refine((url) => {
      const parsed = URL.parse(url);
      return !parsed?.search && !parsed?.hash;
    }, "Leave out the query and fragment"),
  }),
]);

export type PlatformApiServer = z.output<typeof PlatformApiServerSchema>;

/**
 * Whether a build may talk to a server on this computer or at an address
 * typed in by hand. Only a development build may; every other build offers
 * production and staging alone.
 */
export function offersAnyPlatformApiServer(flavor: AppFlavor): boolean {
  return flavor.kind === "development";
}

/** A base URL as call sites join paths onto it: no trailing slash. */
export function trimBaseUrl(url: string): string {
  return url.replace(/\/+$/, "");
}

/**
 * The base URL `choice` stands for in a build of `flavor`, or `buildDefault`
 * when nothing is chosen or the build does not offer what was.
 */
export function resolvePlatformApiBaseUrl({
  buildDefault,
  choice,
  flavor,
}: {
  buildDefault: string;
  choice: PlatformApiServer | undefined;
  flavor: AppFlavor;
}): string {
  if (choice === undefined) {
    return buildDefault;
  }
  if (choice === "production" || choice === "staging") {
    return PLATFORM_API_SERVERS[choice];
  }
  if (!offersAnyPlatformApiServer(flavor)) {
    return buildDefault;
  }
  return choice === "local"
    ? PLATFORM_API_SERVERS.local
    : trimBaseUrl(choice.custom);
}

/** The origin a base URL is on, which is what a sign-in is kept under. */
export function platformApiOriginOf(baseUrl: string): string {
  return URL.parse(baseUrl)?.origin ?? baseUrl;
}

/** The earlier domain's origin for the server at `origin`, if it had one. */
export function legacyPlatformApiOriginOf(origin: string): string | undefined {
  return LEGACY_PLATFORM_API_ORIGINS[origin];
}

/** The origin a server on the earlier domain's `legacyOrigin` has now. */
export function platformApiOriginFromLegacy(
  legacyOrigin: string,
): string | undefined {
  return Object.keys(LEGACY_PLATFORM_API_ORIGINS).find(
    (origin) => LEGACY_PLATFORM_API_ORIGINS[origin] === legacyOrigin,
  );
}

/**
 * The named server a base URL is on, if it is one of them, on either
 * domain.
 */
export function namedPlatformApiServerOf(
  baseUrl: string,
): NamedServer | undefined {
  const origin = platformApiOriginOf(baseUrl);
  const current = platformApiOriginFromLegacy(origin) ?? origin;
  return NAMED_SERVERS.find((name) => PLATFORM_API_SERVERS[name] === current);
}

/**
 * What the window calls the server it talks to: undefined for production,
 * which needs no word, the server's name for the others, and the host for an
 * address typed in by hand.
 */
export function platformApiServerLabel(baseUrl: string): string | undefined {
  const named = namedPlatformApiServerOf(baseUrl);
  if (named === "production") {
    return undefined;
  }
  if (named !== undefined) {
    return SERVER_LABELS[named];
  }
  return URL.parse(baseUrl)?.host ?? baseUrl;
}

/** A named server's label for a picker. */
export function namedPlatformApiServerLabel(name: NamedServer): string {
  return SERVER_LABELS[name];
}
