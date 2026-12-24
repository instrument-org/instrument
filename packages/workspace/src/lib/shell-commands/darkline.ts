import {
  DARKLINE_COMMAND,
  darklineUnavailable,
} from "../../model-text/commands/darkline-command";
import { type ChatId } from "../../schemas/chat-id";
import { ensureDarkline, linkDarkline } from "../darkline/install";
import { shellSpelledOutput } from "../filter-shell-output";
import { getWorkspaceConfig } from "../workspace-config";
import { binaryStdout, mapStreams, shimOutput } from "./exec-shim";
import { currentShellOutputSink } from "./output-sink";
import { defineNativeCommand } from "./pipe-stage";
import { hostPathArgs, resolveCommandContext } from "./utils";

/**
 * Darkline's own command line, installed first when it is not, held to the
 * chat's rules like every native command.
 */
export function createDarklineCommand(chatId: ChatId) {
  return defineNativeCommand(DARKLINE_COMMAND, async (args, ctx, run) => {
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
    return run(
      install.program,
      hostPathArgs(args),
      {
        cwd: hostCwd,
        env: { ...getWorkspaceConfig().nodeExecEnv, ...env },
      },
      (result) => ({
        exitCode: result.exitCode ?? 1,
        ...mapStreams(shimOutput(result, DARKLINE_COMMAND.name), (text) =>
          shellSpelledOutput(text),
        ),
        // `-o -` writes a PDF or an image to stdout as it is.
        ...binaryStdout(result),
      }),
    );
  });
}
