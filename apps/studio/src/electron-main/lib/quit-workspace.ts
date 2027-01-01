import { FINISH_BEFORE_LEAVING_MS } from "@/electron-main/windows/finish-before-leaving";
import {
  BACKGROUND_PROCESS_TEARDOWN_MS,
  STOP_AGENTS_FOR_QUIT_MS,
} from "@instrument-org/workspace/programs";
import { type HostClient } from "@instrument-org/workspace/workspace-host-protocol";
import ms from "ms";

import { chatsAtWorkCount } from "./agent-facts";
import { BROWSER_SESSIONS_CLOSE_MS, PAGES_CLOSE_MS } from "./quit-machine";
import { jobNamesOf } from "./quit-prompt";
import { addQuitReason } from "./quit-reasons";
import { isWorkspaceNotStarted } from "./workspace-host-client";
import { HOST_SHUTDOWN_WAIT_MS } from "./workspace-host-supervisor";

/**
 * What quit teardown allows the workspace's records to be disposed in, on
 * top of the services' stop, which may take the whole of a background
 * process's grace period.
 */
const QUIT_TEARDOWN_SLACK_MS = ms("2 seconds");
/** How long the records copier gets at the quit to send what was just written. */
export const QUIT_FLUSH_MS = ms("1 second");
// Killing background processes is the slowest step, and its bound is derived
// rather than restated here: a hand-picked number would go quietly wrong the
// next time the termination grace moves. A logout or shutdown waits on it too,
// and systemd gives a stopping session 90 s by default before it kills what is
// left.
export const QUIT_TEARDOWN_MS =
  FINISH_BEFORE_LEAVING_MS +
  STOP_AGENTS_FOR_QUIT_MS +
  BROWSER_SESSIONS_CLOSE_MS +
  PAGES_CLOSE_MS +
  BACKGROUND_PROCESS_TEARDOWN_MS +
  QUIT_TEARDOWN_SLACK_MS +
  QUIT_FLUSH_MS +
  HOST_SHUTDOWN_WAIT_MS;

/**
 * How long a question the quit asks the workspace (what quitting would
 * stop) waits for its answer. A workspace that has not answered by then is
 * held, which one mid-turn may be.
 */
export const QUIT_QUESTION_MS = ms("2 seconds");

/**
 * The workspace running now (`host`), or nothing where none is: one that
 * has not started, or has ended, has nothing left running for the quit to
 * stop.
 */
function runningWorkspace(host: () => HostClient): HostClient | undefined {
  try {
    return host();
  } catch (error) {
    if (isWorkspaceNotStarted(error)) {
      return undefined;
    }
    throw error;
  }
}

/**
 * Asks the workspace running now (`host`) a question for the quit, within
 * `QUIT_QUESTION_MS`. Answers nothing where no workspace runs now, or the
 * one asked ends before it answers. Where it does not answer in time,
 * answers what `lastKnown` says, or throws without one.
 */
async function askRunningWorkspace<T>(
  host: () => HostClient,
  ask: (workspace: HostClient, signal: AbortSignal) => Promise<T>,
  lastKnown?: () => T,
): Promise<T | undefined> {
  const workspace = runningWorkspace(host);
  if (!workspace) {
    return undefined;
  }
  const signal = AbortSignal.timeout(QUIT_QUESTION_MS);
  try {
    return await ask(workspace, signal);
  } catch (error) {
    if (isWorkspaceNotStarted(error)) {
      return undefined;
    }
    if (signal.aborted && lastKnown) {
      return lastKnown();
    }
    throw error;
  }
}

/**
 * What of the workspace's work quitting now would stop: its agents at work,
 * the jobs its chats left running, and a scheduled run under way or owed. None where no workspace runs now;
 * throws where it does not answer in time (`askRunningWorkspace`).
 */
export async function readWorkspaceWork(
  host: () => HostClient,
): Promise<{ agents: number; jobs: number; scheduledRun: boolean }> {
  const [agents, jobs, scheduledRun] = await Promise.all([
    askRunningWorkspace(host, (workspace, signal) =>
      workspace.workspace.chats.agentStatus.aliveAgentCount(undefined, {
        signal,
      }),
    ),
    askRunningWorkspace(host, (workspace, signal) =>
      workspace.internal.control.quit.runningJobs(undefined, { signal }),
    ),
    askRunningWorkspace(host, (workspace, signal) =>
      workspace.internal.schedules.hasRunOwed(undefined, { signal }),
    ),
  ]);
  return {
    agents: agents?.count ?? 0,
    jobs: jobs?.length ?? 0,
    scheduledRun: scheduledRun ?? false,
  };
}

/**
 * Puts on the quit's list (`addQuitReason`) what quitting now would stop of
 * the workspace running now (`host`): its chats at work and the jobs its
 * chats left running. Each is its own reader, so where one question is
 * not answered in time the other's answer still reaches the quit question.
 * The chats are then the ones it last said were at work (`AgentFacts`), by
 * the same rule; main keeps no such word of the jobs, which are left out.
 */
export function addWorkspaceQuitReasons(host: () => HostClient): void {
  addQuitReason(async () => {
    const chats = await askRunningWorkspace(
      host,
      (workspace, signal) =>
        workspace.workspace.chats.agentStatus.aliveChatCount(undefined, {
          signal,
        }),
      () => ({ count: chatsAtWorkCount() }),
    );
    return [{ count: chats?.count ?? 0, kind: "chats" }];
  });
  addQuitReason(async () => {
    const jobs = await askRunningWorkspace(host, (workspace, signal) =>
      workspace.internal.control.quit.runningJobs(undefined, { signal }),
    );
    return [{ kind: "jobs", names: jobNamesOf(jobs ?? []) }];
  });
}

/**
 * The workspace's stages of the quit, as main runs them, each a call to
 * the workspace running now (`host`) bounded by its stage's deadline, so a
 * workspace that does not answer holds up none of what follows. A
 * workspace that is not running has nothing for them to stop.
 *
 * - `stopAgents`: every agent at work stopped (`quit.stopAgents`), while
 *   everything main serves them still works. A failure is reported
 *   (`capture`); running out of time is the quit's own report.
 * - `closeBrowserSessions`: every agent browser session closed.
 * - `stopServices`: the agent-started servers and watchers ended and the
 *   chat records disposed, together within the services' deadline, then,
 *   whatever they reached, the copier's last send (`sendRecords`) while
 *   the host process stops (`stopHostProcess`).
 */
export function workspaceQuitStages({
  capture,
  host,
  sendRecords,
  stopHostProcess,
  warn,
}: {
  capture: (error: unknown) => void;
  host: () => HostClient;
  sendRecords: () => Promise<void>;
  stopHostProcess: () => Promise<void>;
  warn: (message: string, error: unknown) => void;
}) {
  return {
    closeBrowserSessions: async (): Promise<void> => {
      await runningWorkspace(host)?.internal.control.quit.closeBrowserSessions(
        undefined,
        { signal: AbortSignal.timeout(BROWSER_SESSIONS_CLOSE_MS) },
      );
    },
    stopAgents: async (): Promise<void> => {
      const signal = AbortSignal.timeout(STOP_AGENTS_FOR_QUIT_MS);
      try {
        await runningWorkspace(host)?.internal.control.quit.stopAgents(
          undefined,
          { signal },
        );
      } catch (error) {
        if (!signal.aborted && !isWorkspaceNotStarted(error)) {
          capture(error);
        }
      }
    },
    stopServices: async (): Promise<void> => {
      const workspace = runningWorkspace(host);
      if (workspace) {
        const { quit } = workspace.internal.control;
        // One deadline over both: the services' stop takes at most a
        // background process's grace period, and the records' disposal the
        // slack after it.
        const signal = AbortSignal.timeout(
          BACKGROUND_PROCESS_TEARDOWN_MS + QUIT_TEARDOWN_SLACK_MS,
        );
        // Agent-started servers and watchers outlive the turn that started
        // them, so quitting is what ends them, then the shell's process and
        // the look at another device's records.
        await quit
          .stopServices(undefined, { signal })
          .catch((error: unknown) => {
            warn("The workspace's services did not stop", error);
          });
        // Last, so what the agents wrote as they stopped is on disk: every
        // chat's records are landed and synced before the process goes.
        await quit
          .disposeRecords(undefined, { signal })
          .catch((error: unknown) => {
            if (signal.aborted || isWorkspaceNotStarted(error)) {
              warn("The workspace's records were not disposed", error);
              return;
            }
            capture(error);
          });
      }
      // Together: the host writes nothing once its records are disposed,
      // and its exit takes as long again as the copier's send.
      await Promise.all([sendRecords(), stopHostProcess()]);
    },
  };
}
