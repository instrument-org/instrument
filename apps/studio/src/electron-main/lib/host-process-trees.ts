import {
  closeAgentBrowserSessionsOfEndedApps,
  processExists,
  terminateProcess,
  terminateSubprocessTree,
} from "@instrument-org/workspace/electron";
import { type HostTree } from "@instrument-org/workspace/workspace-host-protocol";
import { type UtilityProcess } from "electron";

import { stopShell } from "./bash-worker";
import { captureServerException } from "./capture-server-exception";
import { onHostEnd } from "./workspace-host-runs";

/**
 * What one run of the workspace's host process started that main ends when
 * the run ends, since a host that dies reaps nothing it started: the shells
 * main started for it, and the process trees it and its shells reported,
 * each with the shell that reported it, where one did.
 */
interface RunProcesses {
  shells: Map<number, UtilityProcess>;
  trees: Map<number, number | undefined>;
}

const runs = new Map<number, RunProcesses>();
/** The last run that ended. Runs end in the order they start. */
let lastEndedRun = 0;

function processesOf(run: number): RunProcesses {
  let processes = runs.get(run);
  if (!processes) {
    processes = { shells: new Map(), trees: new Map() };
    runs.set(run, processes);
  }
  return processes;
}

/**
 * Ends the tree under `pid`, and `pid` itself where it leads no group of
 * its own, as a child started without `detached` does: on POSIX a tree is
 * ended by its group.
 */
async function endTree(pid: number): Promise<void> {
  await terminateSubprocessTree(pid);
  if (processExists(pid)) {
    await terminateProcess(pid);
  }
}

/**
 * Notes a tree run `tree.run` started, or reported by its shell `shell`, so
 * it is ended when the run ends; one reported after its run ended is ended
 * at once.
 */
export function noteHostTreeStarted(tree: HostTree, shell?: number): void {
  if (tree.run <= lastEndedRun) {
    void endTree(tree.pid).catch(captureServerException);
    return;
  }
  processesOf(tree.run).trees.set(tree.pid, shell);
}

/** Forgets a tree whose leader settled, which main then leaves alone. */
export function noteHostTreeSettled(tree: HostTree): void {
  runs.get(tree.run)?.trees.delete(tree.pid);
}

/**
 * Notes a shell main started for run `run`, so it is stopped when the run
 * ends. False where the run has already ended, and nothing is noted.
 */
export function noteHostShell(run: number, shell: UtilityProcess): boolean {
  if (run <= lastEndedRun || shell.pid === undefined) {
    return false;
  }
  processesOf(run).shells.set(shell.pid, shell);
  return true;
}

/**
 * Forgets shell `pid` of run `run`, which exited, and ends the trees it
 * reported, as its client does: nothing on its side is left to end them.
 */
export async function hostShellExited(run: number, pid: number): Promise<void> {
  const processes = runs.get(run);
  if (!processes) {
    return;
  }
  processes.shells.delete(pid);
  const left = [...processes.trees].filter(([, shell]) => shell === pid);
  for (const [tree] of left) {
    processes.trees.delete(tree);
  }
  await Promise.all(left.map(([tree]) => endTree(tree)));
}

/**
 * Ends what run `run` of the host started: its shells, then the trees it
 * and its shells reported, then the agent-browser daemons of each process
 * that is now gone (named by its pid: the host's, and each shell's).
 */
export async function endHostRunProcesses(run: number): Promise<void> {
  lastEndedRun = Math.max(lastEndedRun, run);
  const processes = runs.get(run);
  runs.delete(run);
  if (processes) {
    await Promise.all([...processes.shells.values()].map(stopShell));
    await Promise.all([...processes.trees.keys()].map(endTree));
  }
  await closeAgentBrowserSessionsOfEndedApps();
}

onHostEnd(({ run }) => {
  void endHostRunProcesses(run).catch(captureServerException);
});
