import { type ShellService } from "@instrument-org/workspace/workspace-host-protocol";
import { MessageChannelMain } from "electron";

import { startShellForHost, stopShell } from "../bash-worker";
import {
  hostShellExited,
  noteHostShell,
  noteHostTreeSettled,
  noteHostTreeStarted,
} from "../host-process-trees";
import { captureServerException } from "../capture-server-exception";
import { type HostRun, onHostEnd, onHostRun } from "../workspace-host-runs";

/** The runs of the host process under way, by number. */
const hostRuns = new Map<number, HostRun>();
/** Each shell started for a run, by its pid: its run, and its exit code once it has exited. */
const shells = new Map<number, { exit: Promise<number>; run: number }>();

onHostRun((run) => {
  hostRuns.set(run.run, run);
});
onHostEnd(({ run }) => {
  hostRuns.delete(run);
  for (const [pid, shell] of shells) {
    if (shell.run === run) {
      shells.delete(pid);
    }
  }
});

/** Main's side of the agent's shell processes, which main forks for the host. */
export function shellService(): ShellService {
  return {
    exited: async ({ pid }) => {
      const shell = shells.get(pid);
      if (!shell) {
        throw new Error(`No shell ${pid} of a run under way`);
      }
      return { code: await shell.exit };
    },
    start: async ({ run }) => {
      const hostRun = hostRuns.get(run);
      if (!hostRun) {
        throw new Error(`Run ${run} of the workspace host has ended`);
      }
      const { port1, port2 } = new MessageChannelMain();
      let exited: (code: number) => void = () => undefined;
      const exit = new Promise<number>((resolve) => {
        exited = resolve;
      });
      // Set once the shell has started, before any message or exit of it is
      // heard, and kept: Electron forgets it once the process exits.
      let pid = 0;
      // A refused process rejects here, granting nothing.
      const child = await startShellForHost({
        exited: (code) => {
          exited(code);
          void hostShellExited(run, pid).catch(captureServerException);
        },
        port: port1,
        tree: ({ pid: tree, state }) => {
          if (state === "started") {
            noteHostTreeStarted({ pid: tree, run }, pid);
          } else {
            noteHostTreeSettled({ pid: tree, run });
          }
        },
      });
      pid = child.pid ?? 0;
      if (!hostRuns.has(run) || !noteHostShell(run, child)) {
        port2.close();
        await stopShell(child);
        throw new Error(`Run ${run} of the workspace host has ended`);
      }
      shells.set(pid, { exit, run });
      hostRun.grant({ name: "shell", t: "port" }, port2);
      return { pid };
    },
  };
}
