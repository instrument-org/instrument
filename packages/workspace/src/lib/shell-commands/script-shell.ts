import {
  type Command,
  defineCommand,
  type ExternalCommandResolver,
  type IFileSystem,
} from "just-bash";

import { shellArguments } from "../background-ampersand";
import { hostPathWithin, realHostPath } from "../host-path";
import { reachOf } from "../permissions/rules";
import {
  hostPathOf,
  shellPath,
  type WorkspaceFsLayout,
} from "../workspace-fs-layout";
import { workspacePlaces } from "../workspace-places";
import { recordBuiltinAnswered } from "./command-runs";

/** The shells a script file is handed to by name. */
export const SCRIPT_SHELLS = ["bash", "sh"] as const;

/**
 * Whether a script file is one the agent wrote or a skill came with: in a
 * chat's work folder, a temp folder or a skills folder. Those call our
 * commands (`agent-browser`, `instrument`), which only just-bash answers.
 * Links are followed, so a link in the work folder to a repo's script is the
 * repo's.
 */
function isAgentScript(hostPath: string, layout: WorkspaceFsLayout): boolean {
  return [
    workspacePlaces().workFoldersDir,
    layout.chat.hostRoot,
    ...layout.temp.map((mount) => mount.hostRoot),
    ...layout.skills.map((mount) => mount.hostRoot),
  ].some((folder) => hostPathWithin(realHostPath(folder), hostPath) !== null);
}

/**
 * `bash script.sh` and `sh script.sh`. A script in the person's own folders,
 * a repo's say, was written for a real shell (background jobs, `trap`,
 * process groups), so it runs in the computer's, held to the same folder
 * rules as any program, the way `./script.sh` does when it names its
 * interpreter. Everything else is just-bash's: the agent's own scripts,
 * `bash -c`, a script on stdin, a file that is missing or that the rules
 * close, which it reports. So is every script on Windows, where the `bash`
 * on PATH is usually WSL's, a Linux system with none of these paths.
 */
export function createScriptShellCommand(
  name: (typeof SCRIPT_SHELLS)[number],
  {
    layout,
    resolvePathProgram,
  }: {
    layout: WorkspaceFsLayout;
    resolvePathProgram: ExternalCommandResolver;
  },
): Command {
  return defineCommand(name, async (args, ctx) => {
    const { operand, runs } = shellArguments(args);
    if (
      runs === "file" &&
      operand !== undefined &&
      process.platform !== "win32"
    ) {
      const hostPath = realHostPath(
        hostPathOf(ctx.fs.resolvePath(ctx.cwd, operand)),
      );
      if (
        !isAgentScript(hostPath, layout) &&
        reachOf(layout.rules, hostPath, "read").level === "allow" &&
        (await isFile(ctx.fs, shellPath(hostPath)))
      ) {
        const shell = await resolvePathProgram(name, ctx);
        if (shell) {
          return shell.command.execute(args, ctx);
        }
      }
    }
    recordBuiltinAnswered();
    return ctx.origCommand
      ? await ctx.origCommand(args)
      : {
          exitCode: 127,
          stderr: `bash: ${name}: command not found\n`,
          stdout: "",
        };
  });
}

async function isFile(fs: IFileSystem, file: string) {
  try {
    return (await fs.stat(file)).isFile;
  } catch {
    return false;
  }
}
