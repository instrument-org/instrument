import { WORKSPACE_PORT_CHANNEL } from "@/shared/workspace-port";
import {
  type HostPortGrant,
  type WindowPortMessage,
} from "@instrument-org/workspace/workspace-host-protocol";
import { MessageChannelMain, type MessagePortMain } from "electron";

import { logger } from "./electron-logger";
import { onWorkspacePortAsk } from "./workspace-process-launch";
import {
  type HostRun,
  onHostEnd,
  onHostRun,
  onHostStarted,
  onHostStoppedForGood,
} from "./workspace-host-runs";

/** The part of a window's `webContents` its ports are made for. */
type WindowContents<P> = {
  id: number;
  isDestroyed(): boolean;
  once(event: "destroyed", listener: () => void): unknown;
  postMessage(channel: string, message: unknown, transfer: P[]): void;
};

/** The part of a run of the host process a window's port is granted to. */
type RunGrants<P> = {
  grant(grant: HostPortGrant, port: P): void;
  run: number;
};

/**
 * Gives each window that asked a port straight to the workspace in its host
 * process, at once where a run has started and again on each run that
 * starts: one end of a channel `makeChannel` makes goes to the run, granted
 * as `window` with the window's `webContents` id, the other to the window's
 * page with the nonce its preload gave the page. A window that asks again,
 * as a page that loads again does, is given a port for its new page; one
 * that is destroyed is given none again. Once no run follows, every window,
 * and each that asks after, is told so in place of a port, until a host is
 * started afresh (`expectRuns`).
 */
export function windowHostPorts<P>({
  makeChannel,
}: {
  makeChannel: () => { port1: P; port2: P };
}) {
  const windows = new Map<
    number,
    { contents: WindowContents<P>; nonce: string }
  >();
  const runs = new Map<number, RunGrants<P>>();
  let started: RunGrants<P> | undefined;
  let stopped = false;

  /**
   * Posts `message` to a window's page, and answers whether it went: posting
   * to one whose renderer has crashed throws. The page it loads next asks for
   * a port of its own.
   */
  const post = (
    { contents }: { contents: WindowContents<P> },
    message: WindowPortMessage,
    transfer: P[],
  ): boolean => {
    try {
      contents.postMessage(WORKSPACE_PORT_CHANNEL.port, message, transfer);
      return true;
    } catch (error) {
      logger.warn(
        `Could not post ${message.type} to window ${contents.id}`,
        error,
      );
      return false;
    }
  };

  const give = (
    window: { contents: WindowContents<P>; nonce: string },
    run: RunGrants<P>,
  ) => {
    const { port1: hostEnd, port2: pageEnd } = makeChannel();
    const message = {
      nonce: window.nonce,
      run: run.run,
      type: "workspace-port",
    } as const;
    if (post(window, message, [pageEnd])) {
      run.grant(
        { name: "window", t: "port", webContentsId: window.contents.id },
        hostEnd,
      );
    }
  };

  const tellStopped = (window: {
    contents: WindowContents<P>;
    nonce: string;
  }) => {
    post(window, { nonce: window.nonce, type: "workspace-stopped" }, []);
  };

  return {
    /** A window's page asked for its port, with the nonce its preload gave it. */
    asked(contents: WindowContents<P>, nonce: string): void {
      if (contents.isDestroyed()) {
        return;
      }
      const known = windows.has(contents.id);
      const window = { contents, nonce };
      windows.set(contents.id, window);
      if (!known) {
        contents.once("destroyed", () => {
          windows.delete(contents.id);
        });
      }
      if (started) {
        give(window, started);
      } else if (stopped) {
        tellStopped(window);
      }
    },
    /** Run `run` of the host process ended: no window is given a port to it again. */
    ended(run: number): void {
      runs.delete(run);
      if (started?.run === run) {
        started = undefined;
      }
    },
    /** A host that stopped for good is started afresh: a window that asks from here on waits for its run. */
    expectRuns(): void {
      stopped = false;
    },
    /** Run `run` of the host process answered `hello`, and can be granted ports. */
    linked(run: RunGrants<P>): void {
      runs.set(run.run, run);
    },
    /** Run `run`'s workspace started: every window is given a port to it. */
    started(run: number): void {
      const reached = runs.get(run);
      if (!reached) {
        return;
      }
      started = reached;
      for (const window of windows.values()) {
        give(window, reached);
      }
    },
    /** No run of the host process follows: every window is told so. */
    stoppedForGood(): void {
      stopped = true;
      for (const window of windows.values()) {
        tellStopped(window);
      }
    },
  };
}

let ports: ReturnType<typeof windowHostPorts<MessagePortMain>> | undefined;

/**
 * Gives each window a port straight to the workspace's host process, and
 * again on each run that starts (`windowHostPorts`), taking windows' asks
 * and the host's runs from the first call on.
 */
export function startWindowHostPorts(): void {
  if (ports) {
    return;
  }
  const windowPorts = windowHostPorts<MessagePortMain>({
    makeChannel: () => new MessageChannelMain(),
  });
  ports = windowPorts;
  onWorkspacePortAsk((contents, nonce) => {
    windowPorts.asked(contents, nonce);
  });
  onHostRun((run: HostRun) => {
    windowPorts.linked(run);
  });
  onHostStarted((run) => {
    windowPorts.started(run);
  });
  onHostEnd(({ run }) => {
    windowPorts.ended(run);
  });
  onHostStoppedForGood(() => {
    windowPorts.stoppedForGood();
  });
}

/** Has windows wait for a port again, as a host that stopped for good is started afresh. */
export function expectWindowHostPorts(): void {
  ports?.expectRuns();
}
