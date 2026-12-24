import {
  type AIGatewayApp,
  type AIGatewayModel,
  setClaudeReplayProblemReporter,
} from "@instrument-org/ai-gateway";
import ms from "ms";
import { noop, omit } from "radashi";
import {
  type ActorOptions,
  type AnyActorLogic,
  type AnyActorRef,
  createActor,
} from "xstate";

import { instrumentAgent } from "../agents/instrument";
import { TASKS_DIR_NAME } from "../constants";
import {
  type WorkspaceServerActorRef,
  workspaceServerLogic,
} from "../logic/server";
import { type WorkspaceServerParentEvent } from "../logic/server/types";
import { sessionMachine, type SessionActorRef } from "../machines/session";
import { type StopReason } from "../machines/execute-tool-call";
import {
  type WindowBrowserActorRef,
  windowBrowserLogic,
} from "../machines/window-browser";
import { type ChatId } from "../schemas/chat-id";
import {
  type AbsolutePath,
  AbsolutePathSchema,
  WorkspaceDirSchema,
} from "../schemas/paths";
import { type SessionMessage } from "../schemas/session/message";
import { type StopNotice } from "../schemas/stop-notice";
import { type StoreId } from "../schemas/store-id";
import { type BrowserTargetId, type WorkspaceConfig } from "../types";
import { absolutePathJoin } from "./absolute-path-join";
import { registerActivityTelemetry } from "./activity/register-activity-telemetry";
import { isDrivenByWorkingAgent } from "./chat/driven-tabs";
import { installedRecordsCopier } from "./local-records/held-copies";
import { localRecordsLayout } from "./local-records/local-layout";
import { chatDir } from "./record-folders";
import { ChatRecords, installChatRecords } from "./records/chat-records";
import { reportClaudeReplayProblem } from "./report-claude-replay-problem";
import { reportUnreadChat } from "./report-unread-chat";
import { report } from "./reporter";
import { workspaceLayout } from "./workspace-layout";

type SessionAddress = { id: ChatId; sessionId: StoreId.Session };

type SpawnSession = {
  chatId: ChatId;
  // Absent for a turn that runs over what the session already holds.
  message?: SessionMessage.UserWithParts;
  model: AIGatewayModel.Type;
  runRequested?: boolean;
  /** The message is already in the store; see `addMessage`. */
  saved?: boolean;
  sessionId: StoreId.Session;
};

/**
 * Starts an actor the workspace owns. A failure ends that actor alone and is
 * not reported here.
 */
function startOwned<T extends AnyActorRef>(ref: T): T {
  ref.subscribe({ error: noop });
  ref.start();
  return ref;
}

/**
 * The workspace this process runs: each chat's live session actors, the
 * chats on their way to the Trash, the lifetime of the window's browser
 * guests, and the loopback server. Built once on the config its process
 * published (`startWorkspace`); building it installs this device's chat
 * records and the activity telemetry.
 *
 * What a caller asks of it runs one call at a time, in the order asked. A
 * call made while another is running waits for it to finish: a session
 * `stopSessions` stops can end at once, telling the workspace so
 * (`session.done`) and its listeners, which can ask for a turn, so the stop
 * reaches every session it names before anything that end sets off runs.
 * Reads answer at once, from what the last finished call left.
 */
export class Workspace {
  readonly config: WorkspaceConfig;

  #chatsBeingTrashed: readonly ChatId[] = [];
  #inspect: ActorOptions<AnyActorLogic>["inspect"];
  #pending: (() => void)[] = [];
  #running = false;
  // Replaced whole on every change, so a reader holding one keeps what it read.
  #sessionRefsByChatId: ReadonlyMap<ChatId, readonly SessionActorRef[]> =
    new Map();
  #started = false;
  #stopped = false;
  // The lifetime of the window's browser guests, for as long as the
  // workspace runs.
  readonly #windowBrowserRef: WindowBrowserActorRef;
  readonly #workspaceServerRef: WorkspaceServerActorRef;

  constructor(
    input: {
      aiGatewayApp: AIGatewayApp;
      /** The config its process built and published (`workspaceConfigOf`). */
      config: WorkspaceConfig;
      /**
       * When the app launched, in epoch ms, where the workspace runs in its
       * host process (`ChatRecordsOptions.launchedAt`).
       */
      launchedAt?: number;
    },
    {
      inspect,
    }: {
      /** xstate's, for a script that logs what the workspace's actors do. */
      inspect?: ActorOptions<AnyActorLogic>["inspect"];
    } = {},
  ) {
    const config = input.config;
    this.config = config;
    this.#inspect = inspect;
    // The one writer of this device's logs and marks files while the
    // workspace is open, and what every read and write of a chat goes
    // through (`lib/chat-reads.ts`, `lib/chat-writes.ts`).
    installChatRecords(
      new ChatRecords({
        app: config.appVersion,
        device: config.deviceId,
        dirOf: chatDir,
        ...(input.launchedAt !== undefined && {
          launchedAt: new Date(input.launchedAt),
        }),
        onError: report,
        onUnread: (error, chatId) => {
          void reportUnreadChat(error, chatId).catch(report);
        },
        workspaceRoot: config.rootDir,
      }),
    );
    registerActivityTelemetry();
    setClaudeReplayProblemReporter((problem) => {
      void reportClaudeReplayProblem(problem).catch(report);
    });
    this.#windowBrowserRef = createActor(windowBrowserLogic, {
      input: { browser: config.browser, isDrivenByWorkingAgent },
      ...(inspect && { inspect }),
    });
    this.#workspaceServerRef = createActor(workspaceServerLogic, {
      input: {
        aiGatewayApp: input.aiGatewayApp,
        parentRef: {
          send: (event) => {
            this.#enqueue(() => {
              this.#onServerEvent(event);
            });
          },
        },
        workspaceConfig: config,
      },
      ...(inspect && { inspect }),
    });
  }

  /** The chats on their way to the Trash, which start no session. */
  get chatsBeingTrashed(): readonly ChatId[] {
    return this.#chatsBeingTrashed;
  }

  /**
   * Each chat's session actors, the chat's own and its tasks', in the order
   * they started. A session drops out once it is done.
   */
  get sessionRefsByChatId(): ReadonlyMap<ChatId, readonly SessionActorRef[]> {
    return this.#sessionRefsByChatId;
  }

  /** Starts the browser's lifetime and the server, then the calls made before. */
  start(): void {
    if (this.#started || this.#stopped) {
      return;
    }
    startOwned(this.#windowBrowserRef);
    startOwned(this.#workspaceServerRef);
    this.#started = true;
    this.#runPending();
  }

  /** Stops every actor the workspace owns; a call after it does nothing. */
  stop(): void {
    if (this.#stopped) {
      return;
    }
    this.#stopped = true;
    this.#pending = [];
    this.#windowBrowserRef.stop();
    this.#workspaceServerRef.stop();
    for (const refs of this.#sessionRefsByChatId.values()) {
      for (const ref of refs) {
        ref.stop();
      }
    }
  }

  /** A tab's page is drawn, so it stays awake (`acquireVisible`). */
  acquireBrowserPresence(targetId: BrowserTargetId): void {
    this.#enqueue(() => {
      this.#windowBrowserRef.send({
        type: "acquireVisible",
        value: { targetId },
      });
    });
  }

  /**
   * A message for a session: to its live actor, else to a fresh actor over
   * the stored session.
   */
  addMessage(value: {
    id: ChatId;
    /** Stop the step in flight so the message runs as the next turn. */
    interrupt?: boolean;
    message: SessionMessage.UserWithParts;
    model: AIGatewayModel.Type;
    /** Already in the store, so the session shows it now and never writes it again. */
    saved?: boolean;
    sessionId: StoreId.Session;
  }): void {
    this.#enqueue(() => {
      const targetRef = this.#liveSessionRef(value);
      if (targetRef) {
        targetRef.send({
          interrupt: value.interrupt,
          model: value.model,
          saved: value.saved,
          type: "addMessage",
          value: value.message,
        });
        return;
      }
      this.#spawnSession({
        chatId: value.id,
        message: value.message,
        model: value.model,
        saved: value.saved,
        sessionId: value.sessionId,
      });
    });
  }

  /** Starts a session's actor on its first message. */
  createSession(value: {
    id: ChatId;
    message: SessionMessage.UserWithParts;
    model: AIGatewayModel.Type;
    sessionId: StoreId.Session;
  }): void {
    this.#enqueue(() => {
      this.#spawnSession({
        chatId: value.id,
        message: value.message,
        model: value.model,
        sessionId: value.sessionId,
      });
    });
  }

  /**
   * Stops the chat's sessions as the person's doing, which wakes nothing,
   * and starts none of its sessions until `removeChatBeingTrashed`.
   */
  prepareToTrashChat(id: ChatId): void {
    this.#enqueue(() => {
      this.#chatsBeingTrashed = [...this.#chatsBeingTrashed, id];
      // A task's turn this ends must not write into the chat being trashed
      // or start its turn.
      this.#stopSessions({ id, notice: { by: "person", wakesChat: false } });
    });
  }

  // A tab opened from the window and one an agent sends a command to both
  // reach the browser's lifetime here, which records the guest once.
  registerBrowserTarget(targetId: BrowserTargetId): void {
    this.#enqueue(() => {
      this.#registerBrowserTarget(targetId);
    });
  }

  /** A tab's page is no longer drawn (`releaseVisible`). */
  releaseBrowserPresence(targetId: BrowserTargetId): void {
    this.#enqueue(() => {
      this.#windowBrowserRef.send({
        type: "releaseVisible",
        value: { targetId },
      });
    });
  }

  removeChatBeingTrashed(id: ChatId): void {
    this.#enqueue(() => {
      this.#chatsBeingTrashed = this.#chatsBeingTrashed.filter(
        (trashed) => trashed !== id,
      );
    });
  }

  /**
   * A turn of the session over what it holds, on `model`: its live actor
   * runs one, unless `ifIdle` and it is live, else a fresh actor over the
   * stored session runs it.
   */
  runTurn(value: {
    id: ChatId;
    ifIdle?: boolean | undefined;
    model: AIGatewayModel.Type;
    sessionId: StoreId.Session;
  }): void {
    this.#enqueue(() => {
      const targetRef = this.#liveSessionRef(value);
      if (targetRef) {
        if (value.ifIdle !== true) {
          targetRef.send({ model: value.model, type: "runTurn" });
        }
        return;
      }
      this.#spawnSession({
        chatId: value.id,
        model: value.model,
        runRequested: true,
        sessionId: value.sessionId,
      });
    });
  }

  /** Stops every session of the chat, or the one named, with whose stop it is and why. */
  stopSessions(value: {
    id: ChatId;
    notice: StopNotice;
    reason?: StopReason;
    sessionId?: StoreId.Session;
  }): void {
    this.#enqueue(() => {
      this.#stopSessions(value);
    });
  }

  #enqueue(call: () => void): void {
    if (this.#stopped) {
      return;
    }
    this.#pending.push(call);
    if (this.#started && !this.#running) {
      this.#runPending();
    }
  }

  // The session actor for a task, while it still has a turn to run. A session
  // that finished dropped its ref, so anything asking for another turn spawns a
  // fresh actor over the same stored session rather than reaching for this one.
  #liveSessionRef({ id, sessionId }: SessionAddress) {
    return this.#sessionRefsByChatId
      .get(id)
      ?.find(
        (ref) =>
          ref.getSnapshot().context.sessionId === sessionId &&
          ref.getSnapshot().status === "active",
      );
  }

  #onServerEvent(event: WorkspaceServerParentEvent): void {
    switch (event.type) {
      case "workspaceServer.error": {
        console.log(`Workspace server error: ${event.value.error.message}`);
        break;
      }
      case "workspaceServer.started": {
        console.log(`Workspace server started on port ${event.value.port}`);
        break;
      }
      case "workspaceServer.updateCdpHeartbeat": {
        this.#registerBrowserTarget(event.value.targetId);
        break;
      }
    }
  }

  #registerBrowserTarget(targetId: BrowserTargetId): void {
    this.#windowBrowserRef.send({
      type: "registerTarget",
      value: { targetId },
    });
  }

  // A call that throws is reported and the next one runs, so no caller of
  // another call hears of it.
  #runPending(): void {
    this.#running = true;
    try {
      for (
        let call = this.#pending.shift();
        call !== undefined;
        call = this.#pending.shift()
      ) {
        try {
          call();
        } catch (error) {
          report(error);
        }
      }
    } finally {
      this.#running = false;
    }
  }

  #spawnSession({
    chatId,
    message,
    model,
    runRequested,
    saved,
    sessionId,
  }: SpawnSession): void {
    if (this.#chatsBeingTrashed.includes(chatId)) {
      return;
    }
    const sessionRef = createActor(sessionMachine, {
      input: {
        agent: instrumentAgent,
        baseLLMRetryDelayMs: ms("1 second"),
        // How long a provider may send nothing. The time a hosted request
        // waits in the app's own line does not count (`lib/hosted-line.ts`).
        llmRequestChunkTimeoutMs: ms("5 minutes"),
        model,
        parentRef: {
          send: ({ value }) => {
            this.#enqueue(() => {
              this.#dropSessionRef(value);
            });
          },
        },
        queuedMessages: message ? [message] : [],
        runRequested,
        savedMessageIds: saved && message ? [message.id] : [],
        sessionId,
        chatId,
      },
      ...(this.#inspect && { inspect: this.#inspect }),
    });
    // Listed before it starts, so a session that ends as it starts is
    // dropped from the list it is already in.
    this.#trackSessionRef(chatId, sessionRef);
    startOwned(sessionRef);
  }

  #stopSessions({
    id,
    notice,
    reason,
    sessionId,
  }: Parameters<Workspace["stopSessions"]>[0]): void {
    for (const sessionActorRef of this.#sessionRefsByChatId.get(id) ?? []) {
      if (
        sessionId === undefined ||
        sessionActorRef.getSnapshot().context.sessionId === sessionId
      ) {
        sessionActorRef.send({
          notice,
          ...(reason ? { reason } : {}),
          type: "stop",
        });
      }
    }
  }

  // Drops the finished session's ref so the task stops counting as active.
  // Later messages resolve their session from persisted store state, so
  // nothing reads a done ref.
  #dropSessionRef({ actorId, chatId }: { actorId: string; chatId: ChatId }) {
    const existing = this.#sessionRefsByChatId.get(chatId);
    if (!existing) {
      return;
    }
    const remaining = existing.filter((ref) => ref.id !== actorId);
    const next = new Map(this.#sessionRefsByChatId);
    if (remaining.length > 0) {
      next.set(chatId, remaining);
    } else {
      next.delete(chatId);
    }
    this.#sessionRefsByChatId = next;
  }

  #trackSessionRef(chatId: ChatId, sessionRef: SessionActorRef): void {
    const active = (this.#sessionRefsByChatId.get(chatId) ?? []).filter(
      (ref) => ref.getSnapshot().status !== "done",
    );
    const next = new Map(this.#sessionRefsByChatId);
    next.set(chatId, [...active, sessionRef]);
    this.#sessionRefsByChatId = next;
  }
}

/** The config's paths, which a caller passes as plain strings. */
type WorkspaceInputPath =
  | "directoryIconsDir"
  | "macHelperBinPath"
  | "mxcExecPath"
  | "outputDir"
  | "pnpmBinPath"
  | "registryDir"
  | "runtimeDir"
  | "seatbeltHelperPath"
  | "systemSkillsDir"
  | "userDataDir"
  | "uutilsDir"
  | "uvBinPath"
  | "workFoldersDir"
  | "workspaceDbFile"
  | "workspaceMachineDir";

/**
 * The workspace config as a caller gives it: its paths as strings, and
 * without the folders the workspace's layout derives from its root.
 */
export type WorkspaceInput = Omit<
  WorkspaceConfig,
  "chatsDir" | "legacyTasksDir" | "rootDir" | WorkspaceInputPath
> & {
  [K in keyof Pick<
    WorkspaceConfig,
    WorkspaceInputPath
  >]: WorkspaceConfig[K] extends AbsolutePath ? string : string | undefined;
} & {
  /**
   * Whether 1.x may have left tasks at the workspace's top level, which it
   * did only in the app's own data: then `legacyTasksDir` is its `tasks/`.
   */
  legacyTasks?: boolean;
  rootDir: string;
};

function optionalPath(path: string | undefined) {
  return path === undefined ? undefined : AbsolutePathSchema.parse(path);
}

/**
 * The workspace config `input` gives: its paths parsed, and the folders the
 * workspace's layout derives from its root added, its chats in this
 * computer's local records where a records copier is installed. The process
 * that runs the workspace builds it once, publishes it as the one
 * `getWorkspaceConfig()` reads, and starts the workspace on it.
 */
export function workspaceConfigOf(input: WorkspaceInput): WorkspaceConfig {
  const rootDir = WorkspaceDirSchema.parse(input.rootDir);
  const layout = workspaceLayout(rootDir);
  return {
    ...omit(input, ["legacyTasks"]),
    chatsDir: AbsolutePathSchema.parse(
      installedRecordsCopier()
        ? localRecordsLayout(input.workspaceMachineDir).chatsDir
        : layout.chatsDir,
    ),
    ...(input.legacyTasks && {
      legacyTasksDir: absolutePathJoin(rootDir, TASKS_DIR_NAME),
    }),
    directoryIconsDir: optionalPath(input.directoryIconsDir),
    macHelperBinPath: optionalPath(input.macHelperBinPath),
    mxcExecPath: optionalPath(input.mxcExecPath),
    outputDir: optionalPath(input.outputDir),
    pnpmBinPath: AbsolutePathSchema.parse(input.pnpmBinPath),
    registryDir: AbsolutePathSchema.parse(input.registryDir),
    rootDir,
    runtimeDir: AbsolutePathSchema.parse(input.runtimeDir),
    seatbeltHelperPath: optionalPath(input.seatbeltHelperPath),
    systemSkillsDir: AbsolutePathSchema.parse(input.systemSkillsDir),
    userDataDir: AbsolutePathSchema.parse(input.userDataDir),
    uutilsDir: optionalPath(input.uutilsDir),
    uvBinPath: AbsolutePathSchema.parse(input.uvBinPath),
    workFoldersDir: AbsolutePathSchema.parse(input.workFoldersDir),
    workspaceDbFile: optionalPath(input.workspaceDbFile),
    workspaceMachineDir: AbsolutePathSchema.parse(input.workspaceMachineDir),
  };
}
