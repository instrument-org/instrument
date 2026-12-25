import {
  type AIGatewayApp,
  type AIGatewayModel,
  setClaudeReplayProblemReporter,
} from "@instrument-org/ai-gateway";
import ms from "ms";
import { omit } from "radashi";
import {
  type ActorRefFrom,
  assign,
  enqueueActions,
  log,
  raise,
  setup,
} from "xstate";

import { instrumentAgent } from "../../agents/instrument";
import { TASKS_DIR_NAME } from "../../constants";
import { absolutePathJoin } from "../../lib/absolute-path-join";
import { createAssignEventError } from "../../lib/assign-event-error";
import { logUnhandledEvent } from "../../lib/log-unhandled-event";
import { registerActivityTelemetry } from "../../lib/activity/register-activity-telemetry";
import { chatDir } from "../../lib/record-folders";
import { reportClaudeReplayProblem } from "../../lib/report-claude-replay-problem";
import { reportUnreadChat } from "../../lib/report-unread-chat";
import {
  ChatRecords,
  installChatRecords,
} from "../../lib/records/chat-records";
import { installedRecordsCopier } from "../../lib/local-records/held-copies";
import { localRecordsLayout } from "../../lib/local-records/local-layout";
import { workspaceLayout } from "../../lib/workspace-layout";
import { workspaceServerLogic } from "../../logic/server";
import { type WorkspaceServerParentEvent } from "../../logic/server/types";
import {
  type AbsolutePath,
  AbsolutePathSchema,
  WorkspaceDirSchema,
} from "../../schemas/paths";
import { type SessionMessage } from "../../schemas/session/message";
import { type StopNotice } from "../../schemas/stop-notice";
import { type StoreId } from "../../schemas/store-id";
import { type ChatId } from "../../schemas/chat-id";
import { type BrowserTargetId, type WorkspaceConfig } from "../../types";
import { type StopReason } from "../execute-tool-call";
import {
  type SessionActorRef,
  sessionMachine,
  type SessionMachineParentEvent,
} from "../session";
import { windowBrowserLogic } from "../window-browser";
import { isDrivenByWorkingAgent } from "../../lib/chat/driven-tabs";
import { type WorkspaceContext } from "./types";

export type WorkspaceEvent =
  | SessionMachineParentEvent
  | WorkspaceServerParentEvent
  | {
      type: "acquireBrowserPresence";
      value: { targetId: BrowserTargetId };
    }
  | {
      type: "addMessage";
      value: {
        id: ChatId;
        /** Stop the step in flight so the message runs as the next turn. */
        interrupt?: boolean;
        message: SessionMessage.UserWithParts;
        model: AIGatewayModel.Type;
        /** Already in the store, so the session shows it now and never writes it again. */
        saved?: boolean;
        sessionId: StoreId.Session;
      };
    }
  | {
      type: "createSession";
      value: {
        id: ChatId;
        message: SessionMessage.UserWithParts;
        model: AIGatewayModel.Type;
        sessionId: StoreId.Session;
      };
    }
  | {
      type: "internal.spawnSession";
      value: {
        // Absent for a turn that runs over what the session already holds.
        message?: SessionMessage.UserWithParts;
        model: AIGatewayModel.Type;
        runRequested?: boolean;
        /** The message is already in the store; see `addMessage`. */
        saved?: boolean;
        sessionId: StoreId.Session;
        chatId: ChatId;
      };
    }
  | {
      type: "prepareToTrashChat";
      value: { id: ChatId };
    }
  | {
      type: "registerBrowserTarget";
      value: { targetId: BrowserTargetId };
    }
  | {
      type: "releaseBrowserPresence";
      value: { targetId: BrowserTargetId };
    }
  | { type: "removeChatBeingTrashed"; value: { id: ChatId } }
  | {
      type: "runTurn";
      value: {
        id: ChatId;
        ifIdle?: boolean | undefined;
        model: AIGatewayModel.Type;
        sessionId: StoreId.Session;
      };
    }
  | {
      type: "stopSessions";
      /** Every session of the record, or the one named, with whose stop it is and why. */
      value: {
        id: ChatId;
        notice: StopNotice;
        reason?: StopReason;
        sessionId?: StoreId.Session;
      };
    };

// The session actor for a task, while it still has a turn to run. A session
// that finished dropped its ref, so anything asking for another turn spawns a
// fresh actor over the same stored session rather than reaching for this one.
function findLiveSessionRef(
  context: WorkspaceContext,
  { id, sessionId }: { id: ChatId; sessionId: StoreId.Session },
) {
  return context.sessionRefsByChatId
    .get(id)
    ?.find(
      (ref) =>
        ref.getSnapshot().context.sessionId === sessionId &&
        ref.getSnapshot().status === "active",
    );
}

/** The config's paths, which a caller passes as plain strings. */
type WorkspaceInputPath =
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
 * `getWorkspaceConfig()` reads, and starts the workspace's actor on it.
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

export const workspaceMachine = setup({
  actions: {
    assignEventError: createAssignEventError(),

    clearSessionRefsByChatId: assign(({ context }, { id }: { id: ChatId }) => {
      const nextSessionRefs = new Map<ChatId, SessionActorRef[]>();

      for (const [
        sessionChatId,
        refs,
      ] of context.sessionRefsByChatId.entries()) {
        const shouldRemove = sessionChatId === id;

        if (shouldRemove) {
          continue;
        }

        nextSessionRefs.set(sessionChatId, refs);
      }

      return {
        sessionRefsByChatId: nextSessionRefs,
      };
    }),

    // A tab opened from the window and one an agent sends a command to both
    // reach the browser's lifetime here, which records the guest once.
    registerBrowserTarget: (
      { context },
      { targetId }: { targetId: BrowserTargetId },
    ) => {
      context.windowBrowserRef.send({
        type: "registerTarget",
        value: { targetId },
      });
    },

    dropSessionRef: assign(
      ({ context }, { actorId, id }: { actorId: string; id: ChatId }) => {
        const existingSessionActorRefs = context.sessionRefsByChatId.get(id);
        if (!existingSessionActorRefs) {
          return {};
        }

        const remaining = existingSessionActorRefs.filter(
          (ref) => ref.id !== actorId,
        );

        const newSessionRefsByChatId = new Map(context.sessionRefsByChatId);
        if (remaining.length > 0) {
          newSessionRefsByChatId.set(id, remaining);
        } else {
          newSessionRefsByChatId.delete(id);
        }

        return {
          sessionRefsByChatId: newSessionRefsByChatId,
        };
      },
    ),

    trackSessionRef: assign(
      (
        { context },
        {
          id,
          sessionRef,
        }: {
          id: ChatId;
          sessionRef: SessionActorRef;
        },
      ) => {
        const existingSessionActorRefs =
          context.sessionRefsByChatId.get(id) ?? [];

        const activeSessionActorRefs = existingSessionActorRefs.filter(
          (ref) => ref.getSnapshot().status !== "done",
        );

        const newSessionRefsByChatId = new Map(context.sessionRefsByChatId);
        newSessionRefsByChatId.set(id, [...activeSessionActorRefs, sessionRef]);

        return {
          sessionRefsByChatId: newSessionRefsByChatId,
        };
      },
    ),
  },

  actors: {
    sessionMachine,

    windowBrowserLogic,

    workspaceServerLogic,
  },

  types: {
    context: {} as WorkspaceContext,
    events: {} as WorkspaceEvent,
    input: {} as {
      aiGatewayApp: AIGatewayApp;
      /** The config its process built and published (`workspaceConfigOf`). */
      config: WorkspaceConfig;
      /**
       * When the app launched, in epoch ms, where the workspace runs in its
       * host process (`ChatRecordsOptions.launchedAt`).
       */
      launchedAt?: number;
    },
    output: {},
  },
}).createMachine({
  context: ({ input, self, spawn }) => {
    const workspaceConfig = input.config;
    // The one writer of this device's logs and marks files while the
    // workspace is open, and what every read and write of a chat goes
    // through (`lib/chat-reads.ts`, `lib/chat-writes.ts`).
    installChatRecords(
      new ChatRecords({
        app: workspaceConfig.appVersion,
        device: workspaceConfig.deviceId,
        dirOf: chatDir,
        ...(input.launchedAt !== undefined && {
          launchedAt: new Date(input.launchedAt),
        }),
        onError: workspaceConfig.captureException,
        onUnread: (error, chatId) => {
          void reportUnreadChat(error, chatId).catch(
            workspaceConfig.captureException,
          );
        },
        workspaceRoot: workspaceConfig.rootDir,
      }),
    );
    registerActivityTelemetry();
    setClaudeReplayProblemReporter((problem) => {
      void reportClaudeReplayProblem(problem).catch(
        workspaceConfig.captureException,
      );
    });
    return {
      config: workspaceConfig,
      sessionRefsByChatId: new Map(),
      windowBrowserRef: spawn("windowBrowserLogic", {
        input: {
          browser: workspaceConfig.browser,
          isDrivenByWorkingAgent,
        },
      }),
      chatsBeingTrashed: [],
      workspaceServerRef: spawn("workspaceServerLogic", {
        input: {
          aiGatewayApp: input.aiGatewayApp,
          parentRef: self,
          workspaceConfig,
        },
      }),
    };
  },
  id: "workspace",
  initial: "Running",
  on: {
    "*": {
      actions: ({ context, event, self }) => {
        logUnhandledEvent({
          captureException: context.config.captureException,
          event,
          self,
        });
      },
    },
    acquireBrowserPresence: {
      actions: ({ context, event }) => {
        context.windowBrowserRef.send({
          type: "acquireVisible",
          value: event.value,
        });
      },
    },
    addMessage: [
      {
        actions: ({ context, event }) => {
          const targetRef = findLiveSessionRef(context, event.value);
          targetRef?.send({
            interrupt: event.value.interrupt,
            model: event.value.model,
            saved: event.value.saved,
            type: "addMessage",
            value: event.value.message,
          });
        },
        guard: ({ context, event }) =>
          findLiveSessionRef(context, event.value) !== undefined,
      },
      {
        actions: raise(({ event }) => {
          const id = event.value.id;
          const chatId = id;
          return {
            type: "internal.spawnSession",
            value: {
              message: event.value.message,
              model: event.value.model,
              saved: event.value.saved,
              sessionId: event.value.sessionId,
              chatId,
            },
          };
        }),
      },
    ],
    createSession: {
      actions: raise(({ event }) => {
        const chatId = event.value.id;
        return {
          type: "internal.spawnSession",
          value: {
            message: event.value.message,
            model: event.value.model,
            sessionId: event.value.sessionId,
            chatId,
          },
        };
      }),
    },
    "internal.spawnSession": {
      actions: enqueueActions(({ enqueue, event, self }) => {
        enqueue.assign(({ spawn }) => {
          const { message, model, runRequested, saved, sessionId, chatId } =
            event.value;

          const sessionMachineRef = spawn("sessionMachine", {
            input: {
              agent: instrumentAgent,
              baseLLMRetryDelayMs: ms("1 second"),
              // How long a provider may send nothing. The time a hosted
              // request waits in the app's own line does not count
              // (`lib/hosted-line.ts`).
              llmRequestChunkTimeoutMs: ms("5 minutes"),
              model,
              parentRef: self,
              queuedMessages: message ? [message] : [],
              runRequested,
              savedMessageIds: saved && message ? [message.id] : [],
              sessionId,
              chatId,
            },
          });

          enqueue({
            params: {
              id: chatId,
              sessionRef: sessionMachineRef,
            },
            type: "trackSessionRef",
          });

          return {};
        });
      }),
      guard: ({ context, event }) => {
        const id = event.value.chatId;
        return !context.chatsBeingTrashed.includes(id);
      },
    },
    prepareToTrashChat: {
      actions: enqueueActions(({ context, enqueue, event }) => {
        enqueue.assign({
          chatsBeingTrashed: [...context.chatsBeingTrashed, event.value.id],
        });

        // The user's doing, which wakes nothing: a task's turn this ends
        // must not write into the chat being trashed or start its turn.
        enqueue.raise({
          type: "stopSessions",
          value: {
            id: event.value.id,
            notice: { by: "person", wakesChat: false },
          },
        });
      }),
    },
    registerBrowserTarget: {
      actions: {
        params: ({ event }) => event.value,
        type: "registerBrowserTarget",
      },
    },
    releaseBrowserPresence: {
      actions: ({ context, event }) => {
        context.windowBrowserRef.send({
          type: "releaseVisible",
          value: event.value,
        });
      },
    },
    removeChatBeingTrashed: {
      actions: assign(({ context, event }) => {
        return {
          chatsBeingTrashed: context.chatsBeingTrashed.filter(
            (id) => id !== event.value.id,
          ),
        };
      }),
    },
    runTurn: [
      {
        guard: ({ context, event }) =>
          event.value.ifIdle === true &&
          findLiveSessionRef(context, event.value) !== undefined,
      },
      {
        actions: ({ context, event }) => {
          findLiveSessionRef(context, event.value)?.send({ type: "runTurn" });
        },
        guard: ({ context, event }) =>
          findLiveSessionRef(context, event.value) !== undefined,
      },
      {
        actions: raise(({ event }) => ({
          type: "internal.spawnSession",
          value: {
            model: event.value.model,
            runRequested: true,
            sessionId: event.value.sessionId,
            chatId: event.value.id,
          },
        })),
      },
    ],
    "session.done": {
      actions: enqueueActions(({ enqueue, event }) => {
        // Drop the finished session's ref so the task stops counting as active.
        // Later messages resolve their session from persisted store state, so
        // nothing reads a done ref.
        enqueue({
          params: {
            actorId: event.value.actorId,
            id: event.value.chatId,
          },
          type: "dropSessionRef",
        });
      }),
    },
    stopSessions: {
      actions: ({ context, event }) => {
        const sessionActorRefs = context.sessionRefsByChatId.get(
          event.value.id,
        );
        const { notice, reason, sessionId } = event.value;
        for (const sessionActorRef of sessionActorRefs ?? []) {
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
      },
    },

    "workspaceServer.error": {
      actions: log(({ event }) => {
        return `Workspace server error: ${event.value.error.message}`;
      }),
    },

    "workspaceServer.started": {
      actions: [
        log(({ event }) => {
          return `Workspace server started on port ${event.value.port}`;
        }),
      ],
    },

    "workspaceServer.updateCdpHeartbeat": {
      actions: {
        params: ({ event }) => event.value,
        type: "registerBrowserTarget",
      },
    },
  },
  states: {
    Running: {},
  },
});

export type WorkspaceActorRef = ActorRefFrom<typeof workspaceMachine>;
