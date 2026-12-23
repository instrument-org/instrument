import { type ChatId } from "../../schemas/chat-id";
import { FFPROBE_PATH } from "../ffmpeg";
import { shellSpelledOutput } from "../filter-shell-output";
import { type WorkspaceFsLayout } from "../workspace-fs-layout";
import { getWorkspaceConfig } from "../workspace-config";
import { mapStreams, shimOutput } from "./exec-shim";
import { defineNativeCommand } from "./pipe-stage";
import { hostPathArgs, resolveCommandContext } from "./utils";

export const FFPROBE_COMMAND = {
  description: "Probe and inspect audio and video files using FFprobe.",
  name: "ffprobe",
} as const;

export function createFfprobeCommand(
  chatId: ChatId,
  _layout: WorkspaceFsLayout,
) {
  return defineNativeCommand(FFPROBE_COMMAND, async (args, ctx, run) => {
    const { env, hostCwd } = resolveCommandContext(chatId, ctx);

    return run(
      FFPROBE_PATH,
      // Same build-configuration block ffmpeg prints; `-version` still shows it.
      ["-hide_banner", ...hostPathArgs(args)],
      {
        cwd: hostCwd,
        env: {
          ...getWorkspaceConfig().nodeExecEnv,
          ...env,
        },
      },
      (result) => {
        const streams = mapStreams(
          shimOutput(result, FFPROBE_COMMAND.name),
          (text) => shellSpelledOutput(text),
        );
        return {
          exitCode: result.exitCode ?? 1,
          ...streams,
        };
      },
    );
  });
}
