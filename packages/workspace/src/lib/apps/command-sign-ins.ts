import { execa } from "execa";
import { realpath } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { z } from "zod";

import { shellPathReady } from "../login-shell-path";
import { inheritedEnv } from "../native-env";
import { programEnv, programSearchPath } from "../program-search-path";
import {
  heldNativeReach,
  type NativeReach,
  nativeCommandsSandboxed,
} from "../native-sandbox";
import { reachOf } from "../permissions/rules";
import { programsOnPath } from "../programs-on-path";
import { catalogEntryForApp } from "./catalog";
import { type AppManifest } from "./manifest";
import { type AppInfo } from "./store";

/** How long a command has to say who it is signed in as. */
const ASK_TIMEOUT_MS = 15_000;

/**
 * A command line whose sign-in the sandbox hides from it, and how it gets
 * that sign-in once the person connects it as an app.
 *
 * Which commands these are is decided here, in the app, and never by the
 * directory our API serves or by an app's setup: an entry is leave to use a
 * sign-in the sandbox otherwise closes.
 */
export type CommandSignIn = {
  /** Says who is signed in, in what it prints, or undefined where that names nobody. */
  account: {
    args: readonly string[];
    read: (stdout: string) => string | undefined;
  };
  command: string;
  /** The variables that give the command a sign-in of their own, which it then uses as it is. */
  ownVariables: readonly string[];
  /** The directory's slug for the service. */
  service: string;
  /** The app's slug, apart from the service's own so either can be connected without the other. */
  slug: string;
  /** What the person runs in their own terminal to sign in. */
  signIn: string;
  way:
    | {
        /** Prints the token to its stdout. */
        args: readonly string[];
        /** The variable naming its config folder, which the sandbox closes and the token stands in for. */
        configVariable: string;
        kind: "token";
        tokenVariable: string;
        /** What a run takes beside the token, for choices its config folder would have made. */
        variables: Readonly<Record<string, string>>;
      }
    | {
        /** Folders under the home folder it saves a renewed sign-in to, beside the keychain. */
        folders: readonly string[];
        kind: "keychain";
        /** Variables of the shell's it is run with; the rest of its environment is the app's own. */
        passes: readonly string[];
      };
};

const StripeAccountSchema = z.object({
  account_id: z.string(),
  display_name: z.string().optional(),
});

const COMMAND_SIGN_INS: readonly CommandSignIn[] = [
  {
    account: {
      args: ["config", "get", "user", "--host", "github.com"],
      read: (stdout) => stdout.trim() || undefined,
    },
    command: "gh",
    ownVariables: ["GH_TOKEN", "GITHUB_TOKEN", "GH_ENTERPRISE_TOKEN"],
    service: "github",
    signIn: "gh auth login",
    slug: "github-cli",
    way: {
      args: ["auth", "token", "--hostname", "github.com"],
      configVariable: "GH_CONFIG_DIR",
      kind: "token",
      tokenVariable: "GH_TOKEN",
      // The person may have turned its usage reports off in the folder the
      // run does not read.
      variables: { GH_TELEMETRY: "disabled" },
    },
  },
  {
    account: {
      args: ["whoami", "--format", "json"],
      read: (stdout) => {
        const account = StripeAccountSchema.safeParse(parseJson(stdout)).data;
        return account?.display_name ?? account?.account_id;
      },
    },
    command: "stripe",
    ownVariables: ["STRIPE_API_KEY"],
    service: "stripe",
    signIn: "stripe login",
    slug: "stripe-cli",
    // Its key is no stand-in for its sign-in: a key in the environment sends
    // every command to the mode the key is for, where the command's own
    // default is test data.
    way: {
      folders: [".config/stripe"],
      kind: "keychain",
      passes: ["CLICOLOR", "NO_COLOR", "STRIPE_DEVICE_NAME"],
    },
  },
];

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** The command's entry, for one whose sign-in the sandbox hides. */
export function commandSignIn(command: string): CommandSignIn | undefined {
  return COMMAND_SIGN_INS.find((each) => each.command === command);
}

/** The entry an app's slug names, whether or not the app is set up. */
export function commandSignInOfApp(slug: string): CommandSignIn | undefined {
  return COMMAND_SIGN_INS.find((each) => each.slug === slug);
}

/** The entry of the command an app is worked through, for one set up as that command. */
export function commandSignInFor(
  manifest: AppManifest,
): CommandSignIn | undefined {
  return manifest.type === "cli" ? commandSignIn(manifest.command) : undefined;
}

/**
 * Whether the command is the one app here of its service, so it goes by the
 * service's name and is listed as it. Beside another it is that service's
 * command line, named as one and shown on the service's page.
 */
export function isServicesOnlyApp(
  signIn: CommandSignIn,
  apps: readonly Pick<AppInfo, "manifest" | "neverConnected" | "slug">[],
): boolean {
  return !apps.some(
    (app) =>
      app.neverConnected !== true &&
      commandSignInFor(app.manifest) === undefined &&
      catalogEntryForApp(app.slug, app.manifest)?.slug === signIn.service,
  );
}

/** Whether the command can be given its sign-in on this system: a keychain opens for one command only under Seatbelt. */
export function canGiveSignIn(
  signIn: CommandSignIn,
  platform: NodeJS.Platform = process.platform,
): boolean {
  return signIn.way.kind === "token" || platform === "darwin";
}

/**
 * The person's own copy of a command: where their terminal finds it, and the
 * file that is. It is run by the first, since a version manager's `gh` links
 * to one program that goes by the name it is started with.
 */
export type OwnProgram = { file: string; path: string };

/** The command as the person's own terminal finds it, with no virtualenv or project ahead of it. */
async function ownProgram(
  signIn: CommandSignIn,
): Promise<OwnProgram | undefined> {
  await shellPathReady();
  const [found] = await programsOnPath(signIn.command, {
    path: programSearchPath(),
  });
  return found === undefined
    ? undefined
    : { file: await realpath(found), path: found };
}

/** Whether a command held to `reach` could have written the file. */
function writable(reach: NativeReach, file: string): boolean {
  return (
    reachOf(reach.rules, file, "write").level === "allow" ||
    reach.readWrite.some((folder) => {
      const within = path.relative(folder, file);
      return !within.startsWith("..") && !path.isAbsolute(within);
    })
  );
}

/**
 * The person's own copy of the command, to ask for its sign-in: undefined
 * where there is none, or where commands are held in a sandbox and this chat
 * could have changed the file.
 */
export async function personsProgram(
  signIn: CommandSignIn,
): Promise<OwnProgram | undefined> {
  const program = await ownProgram(signIn);
  if (program === undefined || !nativeCommandsSandboxed()) {
    return program;
  }
  const reach = heldNativeReach();
  return reach !== undefined &&
    !writable(reach, program.file) &&
    !writable(reach, program.path)
    ? program
    : undefined;
}

/**
 * The program to run with the person's sign-in, for `hostPath` named in the
 * shell, or undefined where it is not one to give it to: the command is not
 * held in a sandbox and reads its sign-in itself, or the file is a copy
 * other than the person's own, such as one in a project or a virtualenv, or
 * is one this chat could have changed.
 */
export async function programTakingSignIn(
  signIn: CommandSignIn,
  hostPath: string,
): Promise<OwnProgram | undefined> {
  if (heldNativeReach() === undefined || !nativeCommandsSandboxed()) {
    return undefined;
  }
  const program = await personsProgram(signIn);
  return program?.file === (await realpath(hostPath)) ? program : undefined;
}

/**
 * Runs the person's own copy of the command outside the sandbox, with the
 * app's environment and none of the shell's: only ever with the arguments
 * written above, never with the agent's.
 */
async function ask({ path: program }: OwnProgram, args: readonly string[]) {
  return execa(program, [...args], {
    cancelSignal: AbortSignal.timeout(ASK_TIMEOUT_MS),
    cwd: os.homedir(),
    env: inheritedEnv(programEnv()),
    extendEnv: false,
    reject: false,
    stdin: "ignore",
  });
}

/** The token the command prints, or undefined where it is signed out. It is asked for on each run and kept nowhere. */
export async function readCommandToken(
  program: OwnProgram,
  way: Extract<CommandSignIn["way"], { kind: "token" }>,
): Promise<string | undefined> {
  const { exitCode, stdout } = await ask(program, way.args);
  return exitCode === 0 && stdout.trim() !== "" ? stdout.trim() : undefined;
}

export type CommandStanding =
  | { account?: string; kind: "signed-in" }
  | { kind: "not-installed" | "signed-out" | "too-old" };

/** Where the command stands on this computer, asked of the command itself. */
export async function commandStanding(
  signIn: CommandSignIn,
): Promise<CommandStanding> {
  const program = await ownProgram(signIn);
  if (program === undefined) {
    return { kind: "not-installed" };
  }
  const { way } = signIn;
  const signedIn = await ask(
    program,
    way.kind === "token" ? way.args : signIn.account.args,
  );
  if (/unknown (?:command|flag)/i.test(signedIn.stderr)) {
    return { kind: "too-old" };
  }
  if (signedIn.exitCode !== 0 || signedIn.stdout.trim() === "") {
    return { kind: "signed-out" };
  }
  const named =
    way.kind === "token" ? await ask(program, signIn.account.args) : signedIn;
  const account =
    named.exitCode === 0 ? signIn.account.read(named.stdout) : undefined;
  return { ...(account !== undefined && { account }), kind: "signed-in" };
}
