/**
 * Fails unless the app inside each Mac DMG and zip a build wrote is notarized
 * with its ticket stapled, so Gatekeeper opens it on a Mac that has never
 * seen it.
 *
 *   node scripts/verify-mac-notarization.ts [<dmg | zip | folder>...]
 *
 * With no arguments it checks every `.dmg` and `.zip` in electron-builder's
 * output folder (`ELECTRON_BUILDER_OUTPUT_DIR`, else `dist`); a folder argument
 * is read the same way. The DMG is what a person downloads and the zip is what
 * the updater installs, so both are opened as they ship: the DMG attached
 * read-only, the zip unpacked with `ditto`. Each must hold one app that
 * `spctl` accepts as `source=Notarized Developer ID` and that `stapler
 * validate` passes. The DMG itself is neither signed nor stapled, which
 * Gatekeeper allows, so only the app inside is checked.
 *
 * Notarization is skipped without failing the packaging step when
 * `APPLE_NOTARIZATION_ENABLED` is not "true" (electron-builder.ts), and a
 * stapling failure is easy to miss in its log; either ships an app Gatekeeper
 * refuses to open. macOS only.
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const NOTARIZED_SOURCE = "source=Notarized Developer ID";

/** The command's exit status and its stdout and stderr together. */
function run(command: string, args: string[]): { ok: boolean; output: string } {
  const result = spawnSync(command, args, { encoding: "utf8" });
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- a command that cannot start leaves both undefined
  const output = `${result.stdout ?? ""}${result.stderr ?? ""}`.trim();
  return {
    ok: result.status === 0,
    output: result.error ? result.error.message : output,
  };
}

/** The DMGs and zips the arguments name, folders read one level deep. */
function packagesToCheck(args: string[]): string[] {
  const targets =
    args.length > 0
      ? args
      : [
          path.resolve(
            import.meta.dirname,
            "..",
            process.env.ELECTRON_BUILDER_OUTPUT_DIR ?? "dist",
          ),
        ];
  return targets.flatMap((target) => {
    if (!fs.statSync(target).isDirectory()) {
      return [path.resolve(target)];
    }
    return fs
      .readdirSync(target)
      .filter((name) => name.endsWith(".dmg") || name.endsWith(".zip"))
      .sort()
      .map((name) => path.join(target, name));
  });
}

/** The one app at the top of `folder`, or why there isn't one. */
function findApp(folder: string): string | Error {
  const apps = fs
    .readdirSync(folder, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name.endsWith(".app"));
  const [app, ...others] = apps;
  if (app === undefined || others.length > 0) {
    return new Error(
      `expected one .app at its top level, found ${app === undefined ? "none" : apps.map((entry) => entry.name).join(", ")}`,
    );
  }
  return path.join(folder, app.name);
}

/** Why Gatekeeper would refuse `app`, or undefined when it opens it. */
function gatekeeperRefusal(app: string): string | undefined {
  const assessment = run("/usr/sbin/spctl", ["-a", "-vvv", "-t", "exec", app]);
  if (!assessment.ok || !assessment.output.includes(NOTARIZED_SOURCE)) {
    return `spctl does not accept it as ${NOTARIZED_SOURCE}:\n${assessment.output}`;
  }
  const staple = run("/usr/bin/xcrun", ["stapler", "validate", app]);
  if (!staple.ok) {
    return `it has no valid stapled notarization ticket:\n${staple.output}`;
  }
  return undefined;
}

/** Opens `file` read-only in a temporary folder and checks the app in it. */
function checkPackage(file: string): string | undefined {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "verify-notarization-"));
  const contents = path.join(temp, "contents");
  fs.mkdirSync(contents);
  const isDmg = file.endsWith(".dmg");
  try {
    const opened = isDmg
      ? run("/usr/bin/hdiutil", [
          "attach",
          "-nobrowse",
          "-readonly",
          "-noautoopen",
          "-mountpoint",
          contents,
          file,
        ])
      : run("/usr/bin/ditto", ["-x", "-k", file, contents]);
    if (!opened.ok) {
      return `it could not be opened:\n${opened.output}`;
    }
    try {
      const app = findApp(contents);
      if (app instanceof Error) {
        return app.message;
      }
      const refusal = gatekeeperRefusal(app);
      if (refusal === undefined) {
        console.log(
          `${path.basename(file)}: ${path.basename(app)} is notarized and stapled.`,
        );
      }
      return refusal;
    } finally {
      if (isDmg && !run("/usr/bin/hdiutil", ["detach", contents]).ok) {
        run("/usr/bin/hdiutil", ["detach", "-force", contents]);
      }
    }
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  if (process.platform !== "darwin") {
    console.error("::error::Notarization can only be checked on macOS.");
    process.exit(1);
  }
  const files = packagesToCheck(process.argv.slice(2));
  if (files.length === 0) {
    console.error("::error::No DMG or zip to check.");
    process.exit(1);
  }
  let failed = false;
  for (const file of files) {
    const failure = checkPackage(file);
    if (failure !== undefined) {
      failed = true;
      console.error(
        `::error::${path.basename(file)} would be blocked by Gatekeeper: ${failure}`,
      );
    }
  }
  if (failed) {
    console.error(
      '::error::Not publishing a Mac build Gatekeeper refuses. Check that the APPLE_NOTARIZATION_ENABLED repository variable is "true" and that the Package Mac step notarized and stapled the app.',
    );
    process.exit(1);
  }
}
