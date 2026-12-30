import { existsSync } from "node:fs";
import path from "node:path";

import { workspacePlaces } from "../workspace-places";
import { programsWithoutSandbox } from "./programs-without-sandbox";
import {
  bwrapAvailable,
  bwrapCommand,
  bwrapInstalled,
  bwrapState,
} from "./bwrap";
import { holdInPlace, movablePlaces } from "./held-folders";
import { type MxcCommand, mxcLaunch, mxcPolicyFor, mxcState } from "./mxc";
import { recordProgramStart } from "../shell-commands/command-runs";
import { PERMISSIONS_UNREAD } from "../permissions/permissions-file";
import { splitStartupVariables } from "../startup-variables";
import { currentReach, type NativeReach } from "./reach";
import { seatbeltAvailable, seatbeltCommand, seatbeltState } from "./seatbelt";

export { bwrapArgs, bwrapAvailable } from "./bwrap";
export {
  mxcCanaryLaunch,
  mxcFilesystemPolicy,
  mxcRequest,
  windowsCommandLine,
} from "./mxc";
export {
  appNativeReach,
  heldNativeReach,
  type NativeReach,
  reachesSshKeys,
  withNativeReach,
} from "./reach";
export { packageScopeNote } from "../../model-text/commands/package-scope-note";
export {
  hearSeatbeltRefusals,
  SeatbeltRefusals,
  withSeatbeltRefusals,
} from "./seatbelt-refusals";
export {
  seatbeltAvailable,
  seatbeltProfile,
  settleCommand,
  withInstallerClosed,
  withTcpListenerClosed,
} from "./seatbelt";

/**
 * Why no system sandbox holds native commands here, by what the system
 * itself shows: no `sandbox-exec` on a Mac, no bubblewrap or user namespaces
 * closed on Linux, a probe that failed for a reason the settings do not
 * show, and Windows until MXC holds them. Undefined where a sandbox holds
 * them.
 */
export type SandboxOff =
  | "did-not-start"
  | "no-bubblewrap"
  | "no-seatbelt"
  | "user-namespaces-closed"
  | "windows";

let simulatedOff: SandboxOff | undefined;

/**
 * Reports the sandbox as off for this reason, or as it really is with
 * undefined, so the app's warnings can be seen on a computer whose sandbox
 * works. Changes only what is reported, never what holds a command.
 */
export function simulateSandboxOff(off: SandboxOff | undefined): void {
  simulatedOff = off;
}

/** `hasStarted` is whether the workspace has (the call context's). */
export function nativeSandboxOff({
  hasStarted,
}: {
  hasStarted: boolean;
}): SandboxOff | undefined {
  if (simulatedOff) {
    return simulatedOff;
  }
  // Before the workspace starts nothing runs a command, and the probes read
  // its places.
  if (!hasStarted) {
    return undefined;
  }
  const states = [seatbeltState(), bwrapState(), mxcState()];
  if (states.includes("works")) {
    return undefined;
  }
  if (states.includes("failed")) {
    return "did-not-start";
  }
  if (process.platform === "darwin") {
    return "no-seatbelt";
  }
  if (process.platform === "linux") {
    return bwrapInstalled() ? "user-namespaces-closed" : "no-bubblewrap";
  }
  return "windows";
}

/**
 * Whether a native command started now runs held to the rules: a reach
 * applies here and a system sandbox can hold it.
 */
export function nativeCommandsSandboxed(): boolean {
  return (
    currentReach() !== undefined &&
    (seatbeltAvailable() ||
      bwrapAvailable() ||
      (mxcState() === "works" && Boolean(workspacePlaces().mxcExecPath)))
  );
}

/**
 * Thrown in place of running a command with no sandbox, where none holds
 * native commands here and the person has not chosen to run them without
 * one, or whether they have, or the rules a sandbox would hold it to, was not
 * read.
 */
export class NativeSandboxUnavailableError extends Error {
  constructor(
    file: string,
    why = `no sandbox holds programs to the permission settings on this computer, and ${
      programsWithoutSandbox() === false
        ? "Instrument runs none without one unless the person allows it"
        : "Instrument could not read whether the person allows them without one, so it runs none"
    }. Settings › Permissions says why and has the switch, which only they can turn on. Don't look for another way to run it. The shell's own commands and your file tools still work.`,
  ) {
    super(`${path.basename(file)} did not run: ${why}`);
    this.name = "NativeSandboxUnavailableError";
  }
}

/**
 * A command as `wrapNativeCommand` left it: run as it is, held by Seatbelt
 * or bubblewrap in its arguments, or held by MXC, whose launcher's request
 * `launchNative` builds once the working folder and environment are known.
 */
export type WrappedCommand =
  | {
      args: string[];
      file: string;
      kind: "unwrapped";
      reach?: undefined;
      /**
       * The reach the rules give the command where no sandbox here holds it
       * to them, which still decides what it inherits from the app.
       */
      unheld?: NativeReach;
    }
  | {
      args: string[];
      file: string;
      kind: "sandboxed";
      /** Where in `args` the program is, its own arguments after it. */
      programAt: number;
      reach: NativeReach;
    }
  | (MxcCommand & { kind: "mxc"; reach: NativeReach });

/**
 * The command to spawn for a native binary, held to `reach` under Seatbelt,
 * bubblewrap or MXC. Where none can apply, the command comes back unwrapped.
 */
export function wrapNativeCommand(
  file: string,
  args: readonly string[],
  /** Null runs the command unwrapped, for an app the person allowed. */
  reach: NativeReach | null | undefined = currentReach(),
  /**
   * A descriptor past stdin, stdout and stderr that the spawn hands the
   * program, which bubblewrap's step that closes the rest leaves open.
   */
  passFd?: number,
): WrappedCommand {
  const wrapped = wrap(file, args, reach, passFd);
  // A program a shell command starts is wrapped here, so this is where the
  // call's record learns what held it.
  recordProgramStart(
    file,
    reach === null
      ? "skipped"
      : wrapped.kind === "unwrapped"
        ? "none"
        : wrapped.kind === "mxc"
          ? "mxc"
          : process.platform === "darwin"
            ? "seatbelt"
            : "bwrap",
  );
  return wrapped;
}

function wrap(
  file: string,
  args: readonly string[],
  reach: NativeReach | null | undefined,
  passFd: number | undefined,
): WrappedCommand {
  const unwrapped: WrappedCommand = {
    args: [...args],
    file,
    kind: "unwrapped",
    unheld: reach ?? undefined,
  };
  // A binary that is not there is left to fail as itself, so the shim's
  // not-found diagnostic names it rather than sandbox-exec's execvp error.
  if (!reach || (path.isAbsolute(file) && !existsSync(file))) {
    return unwrapped;
  }
  if (reach.rules.unread) {
    throw new NativeSandboxUnavailableError(file, PERMISSIONS_UNREAD);
  }
  const seatbelt = seatbeltState();
  if (seatbelt === "works") {
    return sandboxed(seatbeltCommand(reach, file, args), args, reach);
  }
  const bwrap = bwrapState();
  const mxc = mxcState();
  const failed =
    seatbelt === "failed" || bwrap === "failed" || mxc === "failed";
  // No sandbox holds it: it runs only where the person chose that, and on
  // Windows, which Settings says has none until MXC can hold it.
  const runsAnyway =
    programsWithoutSandbox() === true ||
    (process.platform === "win32" && !failed);
  if (failed && !runsAnyway) {
    throw new NativeSandboxUnavailableError(file);
  }
  const mxcExec = workspacePlaces().mxcExecPath;
  if (mxc === "works" && mxcExec) {
    return {
      argv: [file, ...args],
      file: mxcExec,
      filesystem: mxcPolicyFor(reach),
      kind: "mxc",
      reach,
    };
  }
  if (bwrap === "works") {
    return sandboxed(bwrapCommand(reach, file, args, passFd), args, reach);
  }
  if (!runsAnyway) {
    throw new NativeSandboxUnavailableError(file);
  }
  return unwrapped;
}

/** A command held by its arguments, which end in the program and `args`. */
function sandboxed(
  command: { args: string[]; file: string },
  args: readonly string[],
  reach: NativeReach,
): WrappedCommand {
  return {
    ...command,
    kind: "sandboxed",
    programAt: command.args.length - args.length - 1,
    reach,
  };
}

/**
 * Starts Seatbelt's or bubblewrap's launcher without the variables that
 * change how a program starts (`startup-variables.ts`), since it runs before
 * there is a sandbox, and has `env` give them to the program inside it.
 */
function launchSandboxed(
  { args, file, programAt }: WrappedCommand & { kind: "sandboxed" },
  env: Record<string, string | undefined>,
) {
  const { held, rest } = splitStartupVariables(env);
  const given = Object.entries(held).map(([name, value]) => `${name}=${value}`);
  return {
    args:
      given.length === 0 ||
      // `env` reads a leading `NAME=VALUE` as a variable, not a program.
      args[programAt]?.includes("=")
        ? args
        : args.toSpliced(programAt, 0, "/usr/bin/env", ...given),
    env: rest,
    file,
  };
}

/**
 * The program, arguments and environment to spawn for what
 * `wrapNativeCommand` returned:
 * for a command held under MXC, the launcher with its request, built now
 * that the working folder and environment are known. Every caller that
 * spawns what `wrapNativeCommand` returned goes through this.
 */
export function launchNative(
  spawned: WrappedCommand,
  context: {
    cwd?: string;
    env: Record<string, string | undefined>;
    /** The environment holds a secret: see `mxcLaunch`. */
    privateRequest?: true;
    windowsVerbatimArguments?: boolean;
  },
): {
  args: string[];
  env: Record<string, string | undefined>;
  file: string;
  request?: string;
} {
  if (spawned.kind === "sandboxed") {
    return launchSandboxed(spawned, context.env);
  }
  return {
    ...(spawned.kind === "mxc"
      ? mxcLaunch(spawned, context)
      : { args: spawned.args, file: spawned.file }),
    env: context.env,
  };
}

/**
 * Holds the places a program just started under MXC may not open, or not
 * change, where they are until it ends (`holdInPlace`). Seatbelt and bubblewrap refuse the rename
 * themselves. Called in the turn of the spawn, before the launcher can have
 * started the program.
 */
export function holdPlacesFor(
  spawned: WrappedCommand,
  child: {
    once: (event: "close", listener: () => void) => unknown;
    pid?: number | undefined;
  },
): void {
  // A program that did not start may never say it closed.
  if (spawned.kind === "mxc" && child.pid !== undefined) {
    child.once("close", holdInPlace(movablePlaces(spawned.filesystem)));
  }
}
