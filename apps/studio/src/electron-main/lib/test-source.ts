import { APP_FLAVOR } from "@instrument-org/shared";
import { testCopy } from "@instrument-org/workspace/test-copy";
import { app } from "electron";

/**
 * What makes this run one of our own rather than the app someone installed,
 * or undefined for an installed release. Anything that counts people or asks
 * them something of its own accord leaves these runs out.
 */
export function testSource(): "dev" | "preview" | "test" | undefined {
  if (testCopy()) {
    return "test";
  }
  if (APP_FLAVOR.kind === "preview") {
    return "preview";
  }
  // A production build run from a checkout is a release by flavor alone.
  return APP_FLAVOR.kind === "development" || !app.isPackaged
    ? "dev"
    : undefined;
}
