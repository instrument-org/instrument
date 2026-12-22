import createHtmlToMarkdownWorker from "@instrument-org/workspace/html-to-markdown-worker?nodeWorker";
import {
  attachChats,
  type BashWorkerFactory,
  type CopierClient,
  type HostClient,
  hostClientInProcess,
  type InboxMessage,
  inboxBeforeStart,
  installRecordsCopier,
  loadChatIndex,
  registerInstalledApps,
  setBashWorkerFactory,
  setHtmlToMarkdownWorkerFactory,
  warmBashWorker,
  type WorkspaceInput,
  workspaceMachine,
  type WorkspaceRPCContext,
} from "@instrument-org/workspace/electron";
import { type Actor, createActor } from "xstate";

import { timeBootStep } from "./boot-timing";
import { captureServerException } from "./capture-server-exception";

/** Thrown by a call to the workspace made before it started. */
export class WorkspaceNotStartedError extends Error {
  constructor() {
    super("The workspace was asked for before it started");
    this.name = "WorkspaceNotStartedError";
  }
}

let bound: WorkspaceRPCContext | undefined;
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
  bound = context;
  client = hostClientInProcess(context);
  markReady();
}

/**
 * The context of the workspace running in this process, for main's own
 * handler of the windows' workspace calls (`startRun`); throws
 * `WorkspaceNotStartedError` before it started.
 */
export function hostContext(): WorkspaceRPCContext {
  if (!bound) {
    throw new WorkspaceNotStartedError();
  }
  return bound;
}

/** The running workspace; throws `WorkspaceNotStartedError` before it started. */
export function hostClient(): HostClient {
  if (!client) {
    throw new WorkspaceNotStartedError();
  }
  return client;
}

/**
 * What a call made before the workspace started reaches in place of its
 * context: reading either throws `WorkspaceNotStartedError`.
 */
const notStarted: WorkspaceRPCContext = {
  get workspaceConfig(): never {
    throw new WorkspaceNotStartedError();
  },
  get workspaceRef(): never {
    throw new WorkspaceNotStartedError();
  },
};

let beforeStart: HostClient | undefined;

/**
 * The host's control group (`internal.control`): starting the workspace and
 * its boot migrations, which answer from before the workspace has started.
 * A call that needs the running workspace before then throws
 * `WorkspaceNotStartedError`.
 */
export function hostControl(): HostClient["internal"]["control"] {
  return (client ?? (beforeStart ??= hostClientInProcess(notStarted))).internal
    .control;
}

/**
 * Hands the workspace the records copier main started, before anything
 * opens a chat or a synced store: what the workspace writes in the local
 * copy reaches the workspace folder through it.
 */
export function installHostRecordsCopier(copier: CopierClient): void {
  installRecordsCopier(copier);
}

/**
 * Hands the workspace the way to start the agent's shell in a process of
 * its own (`startProcess`, which main forks), and starts it ahead of the
 * first command where the shell runs in one.
 */
export function startHostShell(startProcess: BashWorkerFactory): void {
  setBashWorkerFactory(startProcess);
  warmBashWorker();
}

/**
 * Starts the workspace in this process and connects main to it
 * (`bindHost`): the html-to-markdown thread and the finder of installed
 * apps it uses, then its chat index from `chatsDir`, then its actor on the
 * input `buildInput` makes once the index is read. Throws, reported, where
 * the actor fails to start.
 */
export async function startHost({
  buildInput,
  chatsDir,
  findInstalledApps,
}: {
  buildInput: () => WorkspaceInput;
  chatsDir: string;
  findInstalledApps: (bundleIds: string[]) => Promise<ReadonlySet<string>>;
}) {
  // Pages web_fetch reads turn into Markdown in a thread, under a time limit.
  setHtmlToMarkdownWorkerFactory(createHtmlToMarkdownWorker);
  registerInstalledApps(findInstalledApps);
  // Read before the actor publishes the workspace config, which every use of
  // the chat index needs, so each one after it answers from memory.
  await timeBootStep("loadChatIndex", () => loadChatIndex(chatsDir));

  const actor = createActor(workspaceMachine, { input: buildInput() });
  attachChats(actor);
  await timeBootStep("actor.start", () => actor.start());

  const snapshot = actor.getSnapshot();
  if (snapshot.status === "error") {
    const error = new Error("Failed to create workspace actor", {
      cause: snapshot.error,
    });
    captureServerException(error);
    throw error;
  }

  started = actor;
  bindHost({ workspaceConfig: snapshot.context.config, workspaceRef: actor });
}

let started: Actor<typeof workspaceMachine> | undefined;

/**
 * Stops the workspace's actor `startHost` started, as the last of the quit
 * before the app exits. Nothing where none started.
 */
export function stopHost(): void {
  started?.stop();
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
 * applies them in the order they were told. One told before it started
 * waits for it or is dropped, as `inboxBeforeStart` says of its type.
 */
export function postToHost(message: InboxMessage): void {
  if (!client && inboxBeforeStart[message.type] === "drop") {
    return;
  }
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
