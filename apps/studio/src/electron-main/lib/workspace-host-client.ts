import {
  type HostClient,
  hostClientInProcess,
  type InboxMessage,
  type WorkspaceRPCContext,
} from "@instrument-org/workspace/electron";

import { captureServerException } from "./capture-server-exception";

/** Thrown by a call to the workspace made before it started. */
export class WorkspaceNotStartedError extends Error {
  constructor() {
    super("The workspace was asked for before it started");
    this.name = "WorkspaceNotStartedError";
  }
}

let client: HostClient | undefined;
let markReady: () => void = () => undefined;
const ready = new Promise<void>((resolve) => {
  markReady = resolve;
});

/**
 * Connects main to the workspace it started, once its actor is up. Every
 * call main makes to the running workspace goes through the client this
 * makes, which reaches it in this process. A start asked for again after
 * one that failed (`startWorkspace`) binds the workspace it started.
 */
export function bindHost(context: WorkspaceRPCContext): void {
  client = hostClientInProcess(context);
  markReady();
}

/** The running workspace; throws `WorkspaceNotStartedError` before it started. */
export function hostClient(): HostClient {
  if (!client) {
    throw new WorkspaceNotStartedError();
  }
  return client;
}

/** Settles with the running workspace once it has started. */
export async function whenHostReady(): Promise<HostClient> {
  await ready;
  return hostClient();
}

const waiting: InboxMessage[] = [];
let flushQueued = false;
let posting = Promise.resolve();

/**
 * Tells the running workspace something one way. Messages told in one tick
 * go together, and each batch after the one before it, so the workspace
 * applies them in the order they were told; those told before it started
 * wait for it.
 */
export function postToHost(message: InboxMessage): void {
  waiting.push(message);
  if (flushQueued) {
    return;
  }
  flushQueued = true;
  queueMicrotask(() => {
    flushQueued = false;
    const batch = waiting.splice(0);
    posting = posting
      .then(async () => {
        const host = await whenHostReady();
        await host.internal.inbox.post(batch);
      })
      .catch((error: unknown) => {
        captureServerException(error);
      });
  });
}
