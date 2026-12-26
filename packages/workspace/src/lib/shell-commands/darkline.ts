import {
  DARKLINE_COMMAND,
  DARKLINE_PRINTER_REFUSED,
  DARKLINE_UPDATE_REFUSED,
} from "../../model-text/commands/darkline-command";
import { type ChatId } from "../../schemas/chat-id";
import { DARKLINE_PATH } from "../darkline";
import { shellSpelledOutput } from "../filter-shell-output";
import { getWorkspaceConfig } from "../workspace-config";
import { binaryStdout, mapStreams, shimOutput } from "./exec-shim";
import { defineNativeCommand } from "./pipe-stage";
import { hostPathArgs, resolveCommandContext } from "./utils";

/**
 * Why Darkline does not run with `args`, or undefined when it does. Its
 * `update` replaces the program it runs from, which is the app's, and its
 * `print` to a printer sends the job with nobody pressing Print.
 */
function refusal(args: readonly string[]): string | undefined {
  const command = args.find((arg) => !arg.startsWith("-"));
  if (command === "update") {
    return DARKLINE_UPDATE_REFUSED;
  }
  return command === "print" &&
    args.some((arg) => /^--(default-)?printer(=|$)/.test(arg))
    ? DARKLINE_PRINTER_REFUSED
    : undefined;
}

/**
 * Darkline's own command line, held to the chat's rules like every native
 * command.
 */
export function createDarklineCommand(chatId: ChatId) {
  return defineNativeCommand(DARKLINE_COMMAND, async (args, ctx, run) => {
    const refused = refusal(args);
    if (refused) {
      return { exitCode: 1, stderr: `${refused}\n`, stdout: "" };
    }
    const { env, hostCwd } = resolveCommandContext(chatId, ctx);
    return run(
      DARKLINE_PATH,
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
