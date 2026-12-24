/**
 * Fails when the provisioning profile a release embeds is not made for the
 * App ID the build signs as, or does not grant an entitlement the app claims,
 * before anything is packaged.
 *
 *   node scripts/check-provisioning-profile.ts
 *
 * The profile grants the team-scoped entitlements in entitlements.mac.plist,
 * among them `com.apple.application-identifier`, which has to be
 * `<team>.<APP_BUNDLE_ID>`. One made for another App ID, or that grants less
 * than the app claims, still signs and notarizes, and the app it ships is
 * killed on exec
 * (docs/findings/an-entitlement-that-notarizes-and-will-not-launch.md).
 * verify-packaged-app.ts catches that after signing; this says which file is
 * wrong before a leg spends its time packaging. macOS only: it decodes the
 * profile with `security cms`.
 */
import { execFileSync } from "node:child_process";
import path from "node:path";

import { APP_BUNDLE_ID } from "../../../packages/shared/src/constants.ts";

const BUILD_DIR = path.resolve(import.meta.dirname, "..", "build");
const PROFILE = path.join(
  BUILD_DIR,
  "Instrument_Developer_ID.provisionprofile",
);
const ENTITLEMENTS = path.join(BUILD_DIR, "entitlements.mac.plist");

/** Entitlements any app may claim for itself, which no profile lists. */
const SELF_GRANTED = "com.apple.security.";

/** A string entry of a profile's Entitlements dictionary. */
function entitlement(entitlements: unknown, key: string): string | undefined {
  if (typeof entitlements !== "object" || entitlements === null) {
    return undefined;
  }
  const value: unknown = Object.entries(entitlements).find(
    ([name]) => name === key,
  )?.[1];
  return typeof value === "string" ? value : undefined;
}

/**
 * Why a profile whose Entitlements are `entitlements` does not fit
 * `bundleId`, or undefined when it does.
 */
export function profileMismatch(
  entitlements: unknown,
  bundleId: string,
): string | undefined {
  const appId = entitlement(entitlements, "com.apple.application-identifier");
  const team = entitlement(entitlements, "com.apple.developer.team-identifier");
  if (appId === undefined || team === undefined) {
    return "it names no App ID and team";
  }
  const expected = `${team}.${bundleId}`;
  return appId === expected
    ? undefined
    : `it is made for ${appId}, and this build signs as ${expected}`;
}

/** The entries of an entitlements dictionary, none for anything else. */
function entriesOf(entitlements: unknown): [string, unknown][] {
  return typeof entitlements === "object" && entitlements !== null
    ? Object.entries(entitlements)
    : [];
}

/**
 * Whether a profile's `grant` for an entitlement covers `claim`: each value
 * claimed is one granted, or falls under one ending in `*`.
 */
function isGranted(claim: unknown, grant: unknown): boolean {
  const grants: unknown[] = [grant].flat();
  return [claim]
    .flat()
    .every((value: unknown) =>
      grants.some(
        (each) =>
          each === value ||
          (typeof each === "string" &&
            typeof value === "string" &&
            each.endsWith("*") &&
            value.startsWith(each.slice(0, -1))),
      ),
    );
}

/**
 * The entitlements an app claims in `claimed` that a profile whose
 * Entitlements are `granted` does not grant it.
 */
export function ungrantedEntitlements(
  claimed: unknown,
  granted: unknown,
): string[] {
  const grants = new Map(entriesOf(granted));
  return entriesOf(claimed)
    .filter(
      ([key, claim]) =>
        !key.startsWith(SELF_GRANTED) && !isGranted(claim, grants.get(key)),
    )
    .map(([key]) => key);
}

if (import.meta.main) {
  const plist = execFileSync("security", ["cms", "-D", "-i", PROFILE]);
  // The Entitlements alone: the rest of a profile holds dates and data,
  // which JSON has no form for.
  const granted: unknown = JSON.parse(
    execFileSync(
      "plutil",
      ["-extract", "Entitlements", "json", "-o", "-", "-"],
      { encoding: "utf8", input: plist },
    ),
  );
  const mismatch = profileMismatch(granted, APP_BUNDLE_ID);
  if (mismatch !== undefined) {
    console.error(
      `::error::${path.basename(PROFILE)} does not fit this build: ${mismatch}. Make a Developer ID provisioning profile for that App ID in the Apple Developer portal and commit it at apps/studio/build/${path.basename(PROFILE)}.`,
    );
    process.exit(1);
  }
  const claimed: unknown = JSON.parse(
    execFileSync("plutil", ["-convert", "json", "-o", "-", ENTITLEMENTS], {
      encoding: "utf8",
    }),
  );
  const ungranted = ungrantedEntitlements(claimed, granted);
  if (ungranted.length > 0) {
    console.error(
      `::error::${path.basename(ENTITLEMENTS)} claims more than ${path.basename(PROFILE)} grants: ${ungranted.join(", ")}. The app would sign, notarize and not launch. Enable what is missing for the App ID in the Apple Developer portal, make the profile again and commit it, or take the claim out.`,
    );
    process.exit(1);
  }
  console.log(
    `${path.basename(PROFILE)} is made for ${APP_BUNDLE_ID} and grants every entitlement the app claims.`,
  );
}
