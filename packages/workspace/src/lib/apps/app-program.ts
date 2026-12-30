import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";

import { type AppProgram } from "./catalog";

const execFileAsync = promisify(execFile);

/** Where macOS keeps apps, closed to a chat's commands unless the person opens it. */
const APP_FOLDERS = ["/Applications/", "/System/Applications/"];

const LOOKUP_TIMEOUT_MS = 10_000;
const SIGNATURE_TIMEOUT_MS = 30_000;

/** Where Launch Services finds the app with a bundle id, or undefined when it finds none. */
async function appPathOf(bundleId: string): Promise<string | undefined> {
  const { stdout } = await execFileAsync(
    "/usr/bin/osascript",
    [
      "-l",
      "JavaScript",
      "-e",
      `ObjC.import("AppKit"); function run(argv) { const url = $.NSWorkspace.sharedWorkspace.URLForApplicationWithBundleIdentifier(argv[0]); return url.isNil() ? "" : url.path.js; }`,
      bundleId,
    ],
    { timeout: LOOKUP_TIMEOUT_MS },
  );
  return stdout.trim() || undefined;
}

async function isFile(file: string): Promise<boolean> {
  const stat = await fs.stat(file).catch(() => undefined);
  return stat?.isFile() ?? false;
}

/** Whether the program's signature is valid, unaltered, and meets the requirement. */
async function meets(program: string, requirement: string): Promise<boolean> {
  try {
    await execFileAsync(
      "/usr/bin/codesign",
      ["--verify", "--strict", `-R=${requirement}`, program],
      { timeout: SIGNATURE_TIMEOUT_MS },
    );
    return true;
  } catch {
    return false;
  }
}

/**
 * Whether the program is the developer team's, signed and unaltered: with a
 * Developer ID certificate Apple issued to the team, or, in a copy from the
 * Mac App Store, by Apple itself, which writes the team it signed for into
 * the signature. An ad hoc or re-signed copy is neither.
 */
async function isSignedBy(program: string, teamId: string): Promise<boolean> {
  if (
    await meets(
      program,
      `anchor apple generic and certificate 1[field.1.2.840.113635.100.6.2.6] exists and certificate leaf[field.1.2.840.113635.100.6.1.13] exists and certificate leaf[subject.OU] = "${teamId}"`,
    )
  ) {
    return true;
  }
  if (
    !(await meets(
      program,
      "anchor apple generic and certificate leaf[field.1.2.840.113635.100.6.1.9] exists",
    ))
  ) {
    return false;
  }
  const described = await execFileAsync("/usr/bin/codesign", ["-dv", program], {
    timeout: SIGNATURE_TIMEOUT_MS,
  }).catch(() => undefined);
  // codesign describes a signature on stderr.
  return (
    described?.stderr.split("\n").includes(`TeamIdentifier=${teamId}`) ?? false
  );
}

/** Who an app or program says signed it: the team, and the developer's name where the certificate has it. */
async function signerOf(
  signed: string,
): Promise<undefined | { developer?: string; teamId: string }> {
  const described = await execFileAsync(
    "/usr/bin/codesign",
    ["-dv", "--verbose=2", signed],
    { timeout: SIGNATURE_TIMEOUT_MS },
  ).catch(() => undefined);
  const teamId = /^TeamIdentifier=([A-Z0-9]{10})$/m.exec(
    described?.stderr ?? "",
  )?.[1];
  const developer =
    // oxlint-disable-next-line studio/no-word-matching -- codesign's own field, and a miss only leaves the developer's name off the card
    /^Authority=Developer ID Application: (.+) \([A-Z0-9]{10}\)$/m.exec(
      described?.stderr ?? "",
    )?.[1];
  return teamId === undefined
    ? undefined
    : { ...(developer !== undefined && { developer }), teamId };
}

/** What this computer says of an app, a program in it, and who signed them. */
export const APP_SIGNATURES = {
  appPathOf: async (bundleId: string) => {
    const found = await appPathOf(bundleId).catch(() => undefined);
    return found && (await fs.realpath(found).catch(() => found));
  },
  isFile,
  isSignedBy,
  platform: process.platform,
  signerOf,
};

export type AppSignatures = typeof APP_SIGNATURES;

/** Where an installed app is, when that is the Applications folder, or an error in words for the agent. */
export async function appInApplications(
  bundleId: string,
  appName: string,
  here: Pick<AppSignatures, "appPathOf"> = APP_SIGNATURES,
): Promise<{ error: string } | { path: string }> {
  const appPath = await here.appPathOf(bundleId);
  if (appPath === undefined) {
    return {
      error: `${appName} is not installed on this computer. The user installs it; nothing else reaches it.`,
    };
  }
  if (!APP_FOLDERS.some((folder) => appPath.startsWith(folder))) {
    return {
      error: `${appName} is at ${appPath}, and its server is started only from an app in the Applications folder. The user moves it there.`,
    };
  }
  return { path: appPath };
}

/**
 * The path of a program the directory lists inside an installed app, once
 * it is safe to start outside the sandbox: the app is in the Applications
 * folder, and the program is signed, unaltered, by the developer team the
 * directory names. An error says which of those failed, in words for the
 * agent.
 */
export async function appProgramPath(
  listed: AppProgram,
  appName: string,
  here: Omit<AppSignatures, "signerOf"> = APP_SIGNATURES,
): Promise<{ error: string } | { path: string }> {
  if (here.platform !== "darwin") {
    return { error: `${appName}'s own server runs only on a Mac.` };
  }
  const app = await appInApplications(listed.bundleId, appName, here);
  if ("error" in app) {
    return app;
  }
  const program = path.join(app.path, listed.program);
  if (!(await here.isFile(program))) {
    return {
      error: `This version of ${appName} does not have its server (${listed.program}). The user updates ${appName}.`,
    };
  }
  // Checked at every start, which takes a few hundredths of a second: a
  // person can open the Applications folder to a chat, and no date on a
  // file says it was not changed since.
  if (!(await here.isSignedBy(program, listed.teamId))) {
    return {
      error: `${appName}'s server is not signed by ${appName}'s developer, so it was not started. Reinstalling ${appName} is the fix, which is the user's to do.`,
    };
  }
  return { path: program };
}
