import { defineCommand } from "just-bash";

import { type ChatId } from "../../schemas/chat-id";
import { FFMPEG_PATH } from "../ffmpeg";
import { filterShellOutput } from "../filter-shell-output";
import { type WorkspaceFsLayout } from "../workspace-fs-layout";
import { getWorkspaceConfig } from "../workspace-config";
import {
  binaryStdout,
  collapseProgress,
  mapStreams,
  shimOutput,
} from "./exec-shim";
import { runNative } from "./pipe-stage";
import { hostPathArgs, resolveCommandContext, subprocessStdin } from "./utils";

export const FFMPEG_COMMAND = {
  description: "Process audio and video files using FFmpeg.",
  name: "ffmpeg",
} as const;

export function createFfmpegCommand(
  chatId: ChatId,
  _layout: WorkspaceFsLayout,
) {
  const command = defineCommand(FFMPEG_COMMAND.name, async (args, ctx) => {
    const { env, hostCwd } = resolveCommandContext(chatId, ctx);
    const stdin = subprocessStdin(ctx.stdin);

    return runNative(
      ctx,
      FFMPEG_PATH,
      [
        // ffmpeg reads stdin for interactive keystrokes whenever it is not
        // itself an input, so piped bytes it does not consume would be taken as
        // commands -- a `q` anywhere in the stream aborts the encode midway.
        // This disables only that interaction; a `pipe:0`/`-` input still reads
        // the pipe.
        "-nostdin",
        // Drops the version and ~1 KB build-configuration block ffmpeg prints
        // before every run. An explicit `-version` still prints it, so the
        // agent can still ask; it just no longer arrives with each encode.
        "-hide_banner",
        ...hostPathArgs(args),
      ],
      {
        cancelSignal: ctx.signal,
        cwd: hostCwd,
        env: {
          ...getWorkspaceConfig().nodeExecEnv,
          ...env,
        },
        ...(stdin ? { input: stdin } : { stdin: "ignore" as const }),
      },
      (result) => {
        const streams = mapStreams(
          shimOutput(result, FFMPEG_COMMAND.name),
          // ffmpeg redraws one `frame=... speed=...` line per second with a
          // carriage return, so a long encode is tens of kilobytes on a single
          // line. Only its final state says anything.
          (text) => filterShellOutput(collapseProgress(text)),
        );
        return {
          exitCode: result.exitCode ?? 1,
          ...streams,
          ...binaryStdout(result),
        };
      },
    );
  });
  // Raw frames piped in are far larger than the shell can collect.
  return { ...command, acceptsPipeHandoff: true };
}
