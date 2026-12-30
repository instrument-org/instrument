import { type ChildProcess } from "node:child_process";
import { subscribe } from "node:diagnostics_channel";

import { setProgramRunnerObserver } from "../program-runner";
import { hostStart } from "./host-start";
import { type MainClient } from "./main-contract";

/**
 * Tells main each process this host starts and each that ends, so main
 * ends what is left when the run ends: a host that dies reaps nothing it
 * started. Node announces every child of this thread on its
 * `child_process` channel: the trees the workspace watches
 * (`watchSubprocessTree`), and the rest, such as local app servers, Claude
 * Code sessions and ffmpeg. The programs the program runner's thread starts,
 * such as uv, its observer tells of. A child counts from its spawn to its
 * exit; one that fails to spawn never counts.
 */
export function reportTreesToMain(main: Pick<MainClient, "processes">): void {
  const run = hostStart()?.run;
  if (run === undefined) {
    throw new Error("Process trees are reported to main only from a host run");
  }
  setProgramRunnerObserver({
    settled: (pid) => {
      void main.processes.treeSettled({ pid, run });
    },
    started: (pid) => {
      void main.processes.treeStarted({ pid, run });
    },
  });
  subscribe("child_process", (message) => {
    // Node's: the one field of what it publishes on this channel.
    const child = (message as { process: ChildProcess }).process;
    child.once("spawn", () => {
      const { pid } = child;
      if (pid === undefined) {
        return;
      }
      void main.processes.treeStarted({ pid, run });
      child.once("exit", () => {
        void main.processes.treeSettled({ pid, run });
      });
    });
  });
}
