// The Mac bridge (native/mac-helper) put in place when it is missing or built
// from something else than the checkout's sources. A package build makes it as
// a step of its own; this is what keeps a dev run from going without it. A
// checkout that had never built it otherwise ran without a word about it, and
// lost everything behind it: Finder icons and packages in Files,
// notifications, Calendar and Contacts.
//
// Imported by the dev supervisor and the repo's prepare step, and runnable on
// its own: node apps/studio/scripts/mac-bridge.ts

import { spawnSync } from "node:child_process";
import path from "node:path";

/**
 * Puts the Mac bridge in place, printing what the compilers said only when they
 * fail. A failed build is said and passed over: the app runs without the
 * bridge, as it does off a Mac.
 */
export function ensureMacBridge() {
  if (process.platform !== "darwin") {
    return;
  }
  const { status, stdout } = spawnSync(
    process.execPath,
    [path.join(import.meta.dirname, "build-mac-helper.ts"), "--host-arch"],
    {
      encoding: "utf8",
      // The default ends a build that prints more than 1 MB.
      maxBuffer: Infinity,
      stdio: ["ignore", "pipe", "inherit"],
    },
  );
  if (status !== 0) {
    process.stderr.write(
      `${stdout}[mac-bridge] running without the Mac bridge, since it did not build\n`,
    );
  }
}

if (import.meta.main) {
  ensureMacBridge();
}
