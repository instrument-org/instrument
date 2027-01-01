import { execFile } from "node:child_process";
import os from "node:os";

import { type ComputerBackend } from "./backend";
import { stayAwakeBy, stayAwakeFile } from "./stay-awake";
import { tryDisplaysBy } from "./try-displays";
import { windowsCalls, windowsDisplaysTrial } from "./windows-calls";

/** How long one of the Mac's programs may take to answer. */
const PROGRAM_TIMEOUT_MS = 30_000;

/** This computer's own settings, for a server started as `program`. */
export function computerBackend(program: {
  args: string[];
  command: string;
}): ComputerBackend {
  // The app's process, which started this one.
  const appPid = process.ppid;
  return {
    appPid,
    program: (file, args, signal) =>
      new Promise((resolve) => {
        execFile(
          file,
          args,
          {
            encoding: "utf8",
            // English whatever the Mac's language, since the answers are read.
            env: { HOME: os.homedir(), LC_ALL: "C", USER: process.env.USER },
            signal,
            timeout: PROGRAM_TIMEOUT_MS,
          },
          (error, stdout, stderr) => {
            const code =
              error === null
                ? 0
                : typeof error.code === "number"
                  ? error.code
                  : 1;
            resolve({
              exitCode: code,
              stderr: stderr || (error?.message ?? ""),
              stdout,
            });
          },
        );
      }),
    stayAwake: stayAwakeBy(program, { file: stayAwakeFile() }),
    ...(process.platform === "win32" && {
      tryDisplays: tryDisplaysBy(program, {
        appPid,
        trial: windowsDisplaysTrial,
      }),
      windows: windowsCalls,
    }),
  };
}
