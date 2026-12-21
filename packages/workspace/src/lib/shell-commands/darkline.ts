import { defineCommand } from "just-bash";

import {
  DARKLINE_COMMAND,
  darklineUnavailable,
} from "../../model-text/commands/darkline-command";
import { type ChatId } from "../../schemas/chat-id";
import { ensureDarkline, linkDarkline } from "../darkline/install";
import { filterShellOutput } from "../filter-shell-output";
import { getWorkspaceConfig } from "../workspace-config";
import { binaryStdout, mapStreams, shimOutput } from "./exec-shim";
import { currentShellOutputSink } from "./output-sink";
import { runNative } from "./pipe-stage";
import { hostPathArgs, resolveCommandContext, subprocessStdin } from "./utils";

/**
 * Darkline's own command line, installed first when it is not, held to the
 * chat's rules like every native command.
 */
export function createDarklineCommand(chatId: ChatId) {
  const command = defineCommand(DARKLINE_COMMAND.name, async (args, ctx) => {
    const sink = currentShellOutputSink();
    const install = await ensureDarkline((line) => {
      void sink?.(`${line}\n`);
    });
    if ("reason" in install) {
      return {
        exitCode: 1,
        stderr: `${darklineUnavailable(install.reason)}\n`,
        stdout: "",
      };
    }
    await linkDarkline(install).catch(() => undefined);
    const { env, hostCwd } = resolveCommandContext(chatId, ctx);
    const stdin = subprocessStdin(ctx.stdin);
    return runNative(
      ctx,
      install.program,
      hostPathArgs(args),
      {
        cancelSignal: ctx.signal,
        cwd: hostCwd,
        env: { ...getWorkspaceConfig().nodeExecEnv, ...env },
        // Forwarded so `-` reads a PDF from the pipe and `batch` its lines.
        ...(stdin ? { input: stdin } : { stdin: "ignore" as const }),
      },
      (result) => ({
        exitCode: result.exitCode ?? 1,
        ...mapStreams(shimOutput(result, DARKLINE_COMMAND.name), (text) =>
          filterShellOutput(text),
        ),
        // `-o -` writes a PDF or an image to stdout as it is.
        ...binaryStdout(result),
      }),
    );
  });
  return { ...command, acceptsPipeHandoff: true };
}
