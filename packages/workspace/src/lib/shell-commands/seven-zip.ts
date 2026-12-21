import { defineCommand } from "just-bash";

import { type ChatId } from "../../schemas/chat-id";
import { filterShellOutput } from "../filter-shell-output";
import { SEVEN_ZIP_PATH } from "../seven-zip";
import { getWorkspaceConfig } from "../workspace-config";
import { binaryStdout, mapStreams, shimOutput } from "./exec-shim";
import { runNative } from "./pipe-stage";
import { hostPathArgs, resolveCommandContext, subprocessStdin } from "./utils";

export const SEVEN_ZIP_COMMAND = {
  description:
    "Create, list, test and extract archives (zip, 7z, rar, tar, gz, xz, iso, ...) using 7-Zip.",
  name: "7z",
} as const;

/** Other names 7-Zip's own programs go by, which run the same command. */
export const SEVEN_ZIP_ALIASES = ["7zz", "7za"] as const;

/** 7-Zip's commands that read an archive and so may ask for its password. */
const READING_COMMANDS = new Set(["e", "l", "t", "x"]);

/**
 * The switches put ahead of the agent's own, so 7-Zip never waits at a
 * prompt the shell can't answer: `-y` says yes to an overwrite (an `-ao`
 * switch of the agent's still decides), and for a command that reads an
 * archive with no `-p` of the agent's, `-p` gives an empty password, so a
 * locked archive fails as `Wrong password` rather than waiting for one. A
 * command that writes one keeps the agent's switches alone, since a bare
 * `-p` there asks for the password to lock it with. On Windows its console
 * output is UTF-8, which the shell reads it as. A switch the agent already
 * gave is not put again, since 7-Zip refuses one given twice.
 */
export function sevenZipSwitches(
  args: readonly string[],
  platform: NodeJS.Platform = process.platform,
): string[] {
  const command = args.find((arg) => !arg.startsWith("-"))?.toLowerCase();
  const asksPassword =
    command !== undefined &&
    READING_COMMANDS.has(command) &&
    !args.some((arg) => /^-p/i.test(arg));
  const gives = (pattern: RegExp) => args.some((arg) => pattern.test(arg));
  return [
    ...(gives(/^-y$/i) ? [] : ["-y"]),
    ...(asksPassword ? ["-p"] : []),
    ...(platform === "win32" && !gives(/^-scc/i) ? ["-sccUTF-8"] : []),
  ];
}

/**
 * The agent's arguments with the shell's spelling of a path (`/c/Users/...`
 * on Windows) made the host's, including where 7-Zip takes one joined to a
 * switch, as `-o<folder>` and `-w<folder>` do.
 */
function sevenZipPathArgs(args: string[]): string[] {
  return hostPathArgs(args).map((arg) => {
    const joined = /^(-[ow])(\/[a-z]\/.*)$/i.exec(arg);
    return joined?.[1] && joined[2]
      ? `${joined[1]}${hostPathArgs([joined[2]])[0] ?? joined[2]}`
      : arg;
  });
}

export function createSevenZipCommand(chatId: ChatId, name: string) {
  const command = defineCommand(name, async (args, ctx) => {
    const { env, hostCwd } = resolveCommandContext(chatId, ctx);
    const stdin = subprocessStdin(ctx.stdin);

    return runNative(
      ctx,
      SEVEN_ZIP_PATH,
      [...sevenZipSwitches(args), ...sevenZipPathArgs(args)],
      {
        cancelSignal: ctx.signal,
        cwd: hostCwd,
        env: {
          ...getWorkspaceConfig().nodeExecEnv,
          ...env,
          // A Linux with no locale set would have it read and write names in
          // ASCII; a Mac's 7-Zip always uses UTF-8.
          ...(process.platform === "win32" ? {} : { LC_ALL: "C.UTF-8" }),
        },
        // Forwarded so `-si` reads the pipe. Without a pipe, an ignored
        // stdin is what makes any prompt left fail at once rather than wait.
        ...(stdin ? { input: stdin } : { stdin: "ignore" as const }),
      },
      (result) => {
        const streams = mapStreams(shimOutput(result, name), (text) =>
          filterShellOutput(text),
        );
        return {
          exitCode: result.exitCode ?? 1,
          ...streams,
          // `-so` writes what it extracts to stdout, a file's bytes as they are.
          ...binaryStdout(result, { data: args.includes("-so") }),
        };
      },
    );
  });
  return { ...command, acceptsPipeHandoff: true };
}
