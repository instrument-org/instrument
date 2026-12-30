// Signs the Mac app as electron-builder does, through @electron/osx-sign,
// after signing the keychain check helper in `Contents/MacOS` with the
// app's own bundle identifier. The Safe Storage item's ACL trusts the app by
// its designated requirement, which names that identifier and the team, so
// only a helper signed with both reads the item without a prompt.
//
// The helper is signed here, and osx-sign told to pass it over, because
// osx-sign signs the files beside the app's executable in the order it finds
// them: codesign refuses to sign `Contents/MacOS/Instrument` while an
// unsigned file sits beside it, and `Instrument` sorts first.
//
// The Mac helper takes the app's name as its identifier. macOS shows a
// program's identifier in the dialog that asks before Photos deletes, where
// "instrument-mac" would mean nothing to the person.

import {
  APP_BUNDLE_ID,
  APP_PRODUCT_NAME,
  MAC_BRIDGE_FILES,
  MAC_KEYCHAIN_CHECK,
} from "@instrument-org/shared";
import { sign as signApp, type SignOptions } from "@electron/osx-sign";
import { execFileSync, spawnSync } from "node:child_process";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

/** Where the keychain check helper is in the app at `app`. */
export function keychainCheckPath(app: string): string {
  return path.resolve(app, "Contents", "MacOS", MAC_KEYCHAIN_CHECK);
}

/**
 * The codesign arguments that sign `helper` as osx-sign would sign it with
 * `options`, under the hardened runtime and with `identifier`.
 */
export function helperSignArgs(
  options: SignOptions,
  { helper, identifier }: { helper: string; identifier: string },
): string[] {
  if (!options.identity) {
    throw new Error("mac-sign: no signing identity");
  }
  const perFile =
    options.optionsForFile?.(helper, {
      platform: options.platform ?? "darwin",
    }) ?? {};
  const entitlements = Array.isArray(perFile.entitlements)
    ? undefined
    : perFile.entitlements;
  return [
    "--sign",
    options.identity,
    "--force",
    ...(options.keychain ? ["--keychain", options.keychain] : []),
    perFile.timestamp ? `--timestamp=${perFile.timestamp}` : "--timestamp",
    "--options",
    "runtime",
    ...(entitlements ? ["--entitlements", entitlements] : []),
    ...(perFile.additionalArguments ?? []),
    "--identifier",
    identifier,
    helper,
  ];
}

/** `options` with the Mac helper signed under the app's name. */
export function withNamedHelper(options: SignOptions): SignOptions {
  return {
    ...options,
    optionsForFile: (file, context) => {
      const perFile = options.optionsForFile?.(file, context) ?? {};
      return path.basename(file) === MAC_BRIDGE_FILES.helper
        ? {
            ...perFile,
            additionalArguments: [
              ...(perFile.additionalArguments ?? []),
              "--identifier",
              APP_PRODUCT_NAME,
            ],
          }
        : perFile;
    },
  };
}

/**
 * Why `codesign -dv` output doesn't describe a helper signed with
 * `identifier` under the hardened runtime, or undefined when it does.
 */
export function helperSignatureProblem(
  codesignOutput: string,
  identifier: string,
): string | undefined {
  const signed = /^Identifier=(.+)$/m.exec(codesignOutput)?.[1];
  if (signed !== identifier) {
    return `it is signed with identifier ${signed ?? "none"}, and the app's is ${identifier}`;
  }
  if (
    !/^CodeDirectory .*flags=0x[\da-f]*\([^)]*\bruntime\b[^)]*\)/m.test(
      codesignOutput,
    )
  ) {
    return "it isn't signed with the hardened runtime";
  }
  return undefined;
}

/** Runs `sign` up to three times, as electron-builder's own signing does, since Apple's timestamp server fails now and then. */
async function withRetries(sign: () => Promise<void>): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      await sign();
      return;
    } catch (error) {
      if (attempt === 3) {
        throw error;
      }
      console.warn(`mac-sign: signing failed, trying again: ${String(error)}`);
      await sleep(5000 * attempt);
    }
  }
}

/** electron-builder's `mac.sign`. */
export async function signMacApp(options: SignOptions): Promise<void> {
  const helper = keychainCheckPath(options.app);
  await withRetries(async () => {
    execFileSync(
      "codesign",
      helperSignArgs(options, { helper, identifier: APP_BUNDLE_ID }),
      { stdio: "inherit" },
    );
  });
  // codesign -d describes a signature on stderr.
  const { stderr } = spawnSync("codesign", ["-dv", "--verbose=2", helper], {
    encoding: "utf8",
  });
  const problem = helperSignatureProblem(stderr, APP_BUNDLE_ID);
  if (problem) {
    throw new Error(
      `The keychain check helper at ${helper} is wrong: ${problem}.`,
    );
  }
  // One function: osx-sign's `ignore` takes an array of patterns, not of
  // functions.
  const ignored = [options.ignore ?? []].flat();
  await withRetries(() =>
    signApp({
      ...withNamedHelper(options),
      // One codesign call for each set of files signed at the same step with
      // the same arguments, in place of one call per file.
      batchCodesignCalls: true,
      ignore: (file) =>
        path.resolve(file) === helper ||
        ignored.some((each) =>
          typeof each === "function" ? each(file) : file.match(each) !== null,
        ),
    }),
  );
  console.log(`mac-sign: signed ${helper} as ${APP_BUNDLE_ID}`);
}
