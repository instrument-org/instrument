import { aiGatewayApp, noopModelCache } from "@instrument-org/ai-gateway";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type AnyEventObject } from "xstate";

import { type SessionMachineParentEvent } from "../machines/session";
import { type SessionMessage } from "../schemas/session/message";
import { StoreId } from "../schemas/store-id";
import { type ChatId, ChatIdSchema } from "../schemas/chat-id";
import { unavailableWebSearchClient } from "../schemas/web-search";
import { createMockAIGatewayModel } from "../test/helpers/mock-ai-gateway-model";
import { createStubBrowserConfig } from "../test/helpers/mock-chat-config";
import { PERSON_ALLOWS } from "../test/helpers/person-allows";
import { STUB_TRASH } from "../test/helpers/stub-trash";
import { createMemoryAppsConfig } from "./apps/memory-config";
import { Workspace } from "./workspace";
import { servicesOf } from "./workspace-services";

type StandInSession = {
  chatId: ChatId;
  parentRef: { send: (event: SessionMachineParentEvent) => void };
  sessionId: StoreId.Session;
};

/** What each stand-in session was sent, and what it sees as it is stopped. */
const sessions = vi.hoisted(() => ({
  onStop: undefined as undefined | ((chatId: ChatId) => void),
  received: [] as unknown[],
}));

// A session that stays active until the workspace stops, and says it is
// done, as a session does, when it is sent `finish`. A stop reaches
// `sessions.onStop`.
vi.mock(import("../machines/session"), async (importOriginal) => {
  const { setup } = await import("xstate");
  return {
    ...(await importOriginal()),
    sessionMachine: setup({
      types: {} as {
        context: StandInSession;
        events: AnyEventObject;
        input: StandInSession;
      },
    }).createMachine({
      context: ({ input }) => input,
      on: {
        "*": {
          actions: ({ context, event, self }) => {
            sessions.received.push(event);
            if (event.type === "stop") {
              sessions.onStop?.(context.chatId);
            }
            if (event.type === "finish") {
              context.parentRef.send({
                type: "session.done",
                value: { actorId: self.id, chatId: context.chatId },
              });
            }
          },
        },
      },
    }) as never,
  };
});

// The server, which a test has no use for.
vi.mock(import("../logic/server"), async (importOriginal) => {
  const { fromCallback } = await import("xstate");
  return {
    ...(await importOriginal()),
    workspaceServerLogic: fromCallback(() => undefined) as never,
  };
});

const started: Workspace[] = [];

beforeEach(() => {
  sessions.onStop = undefined;
  sessions.received = [];
});

afterEach(() => {
  for (const workspace of started.splice(0)) {
    workspace.stop();
  }
});

function startedWorkspace({ apps } = { apps: createMemoryAppsConfig() }) {
  const workspace = new Workspace({
    aiGatewayApp,
    services: servicesOf({
      apps,
      browser: createStubBrowserConfig(),
      hosted: { webSearch: unavailableWebSearchClient },
      models: { getAIProviderConfigs: () => [], modelCache: noopModelCache },
      preferences: PERSON_ALLOWS,
      trash: STUB_TRASH,
    }),
  });
  workspace.start();
  started.push(workspace);
  return workspace;
}

const buildUserMessage = (): SessionMessage.UserWithParts => {
  const sessionId = StoreId.newSessionId();
  const messageId = StoreId.newMessageId();
  return {
    id: messageId,
    metadata: { createdAt: new Date(0), sessionId },
    parts: [
      {
        metadata: {
          createdAt: new Date(0),
          id: StoreId.newPartId(),
          messageId,
          sessionId,
        },
        text: "hi",
        type: "text",
      },
    ],
    role: "user",
  };
};

const createSession = (workspace: Workspace, chatId: ChatId) => {
  workspace.createSession({
    id: chatId,
    message: buildUserMessage(),
    model: createMockAIGatewayModel(),
    sessionId: StoreId.newSessionId(),
  });
};

describe("Workspace services", () => {
  it("runs on the services it is given, itself among them", () => {
    const apps = createMemoryAppsConfig();
    const workspace = startedWorkspace({ apps });

    expect(workspace.services.apps).toBe(apps);
    expect(workspace.services.workspace).toBe(workspace);
  });
});

describe("Workspace task trashing", () => {
  // Trashing a chat is the user's doing, which wakes nothing: a task's turn
  // the trash ends must not write into the chat being trashed or start its
  // turn.
  it("stops a trashed chat's sessions as the user's, waking nothing", () => {
    const trashedId = ChatIdSchema.parse("2026-10-13-groceries");
    const workspace = startedWorkspace();
    createSession(workspace, trashedId);

    workspace.prepareToTrashChat(trashedId);

    expect(sessions.received).toEqual([
      { notice: { by: "person", wakesChat: false }, type: "stop" },
    ]);
  });

  // A finished task, a scheduled wake and a message sent as the chat is
  // deleted all come this way. A session still ending would run what it is
  // sent as another turn.
  it.each(["addMessage", "runTurn"] as const)(
    "gives a chat being trashed no turn for %s",
    (method) => {
      const id = ChatIdSchema.parse("2026-10-13-groceries");
      const workspace = startedWorkspace();
      const message = buildUserMessage();
      const { sessionId } = message.metadata;
      const model = createMockAIGatewayModel();
      workspace.createSession({ id, message, model, sessionId });
      workspace.prepareToTrashChat(id);

      workspace[method]({ id, message, model, sessionId });

      expect(sessions.received).toEqual([
        expect.objectContaining({ type: "stop" }),
      ]);
      expect(workspace.sessionRefsByChatId.get(id)).toHaveLength(1);
    },
  );

  it("trashing a task does not stop a sibling whose id contains the trashed id", () => {
    const trashedId = ChatIdSchema.parse("2026-06-26-task");
    // Sibling id contains the trashed id as a substring (same prompt twice).
    const siblingId = ChatIdSchema.parse("2026-06-26-task-2");
    const workspace = startedWorkspace();

    createSession(workspace, trashedId);
    createSession(workspace, siblingId);

    const siblingRef = workspace.sessionRefsByChatId.get(siblingId)?.[0];
    expect(siblingRef).toBeDefined();

    workspace.prepareToTrashChat(trashedId);

    expect(workspace.chatsBeingTrashed).toEqual([trashedId]);
    expect(workspace.sessionRefsByChatId.has(siblingId)).toBe(true);
    expect(siblingRef?.getSnapshot().status).toBe("active");
  });

  it("spawning a session whose task id ends with a trashed id is not blocked", () => {
    const trashedId = ChatIdSchema.parse("task");
    // New id has the trashed id as a suffix; an endsWith guard would wrongly
    // treat it as a child of the task being trashed.
    const newId = ChatIdSchema.parse("my-task");
    const workspace = startedWorkspace();

    workspace.prepareToTrashChat(trashedId);
    createSession(workspace, newId);

    expect(workspace.sessionRefsByChatId.has(newId)).toBe(true);
  });
});

describe("Workspace turns", () => {
  it("tells a session still winding down which model a turn was asked for on", () => {
    const id = ChatIdSchema.parse("2026-10-13-groceries");
    const workspace = startedWorkspace();
    const message = buildUserMessage();
    const { sessionId } = message.metadata;
    workspace.createSession({
      id,
      message,
      model: createMockAIGatewayModel(),
      sessionId,
    });
    const model = createMockAIGatewayModel({
      canonicalId: "switched-model-id",
    });

    workspace.runTurn({ id, model, sessionId });

    expect(sessions.received).toEqual([expect.objectContaining({ model })]);
  });
});

describe("Workspace session ref lifecycle", () => {
  it("drops a session ref when that session finishes", () => {
    const chatId = ChatIdSchema.parse("gc-task");
    const workspace = startedWorkspace();

    createSession(workspace, chatId);
    const sessionRef = workspace.sessionRefsByChatId.get(chatId)?.[0];
    expect(sessionRef).toBeDefined();

    sessionRef?.send({ type: "finish" } as never);

    // The finished session's ref is gone, and with no refs left the task key is
    // removed so it stops counting as active.
    expect(workspace.sessionRefsByChatId.has(chatId)).toBe(false);
  });

  it("keeps other session refs when one of several finishes", () => {
    const chatId = ChatIdSchema.parse("gc-multi-task");
    const workspace = startedWorkspace();

    createSession(workspace, chatId);
    createSession(workspace, chatId);

    const refs = workspace.sessionRefsByChatId.get(chatId);
    expect(refs).toHaveLength(2);
    const [first, second] = refs ?? [];

    first?.send({ type: "finish" } as never);

    const remaining = workspace.sessionRefsByChatId.get(chatId);
    expect(remaining).toHaveLength(1);
    expect(remaining?.[0]?.id).toBe(second?.id);
  });

  // A session can end as it is stopped, and what hears of its end can ask
  // the workspace for more; that waits until the stop has reached every
  // session it names.
  it("drops a session that ends as it is stopped once the stop reached every session", () => {
    const chatId = ChatIdSchema.parse("gc-stopped-task");
    const workspace = startedWorkspace();
    createSession(workspace, chatId);
    createSession(workspace, chatId);
    const listedAsStopped: number[] = [];
    sessions.onStop = (stopped) => {
      listedAsStopped.push(
        workspace.sessionRefsByChatId.get(stopped)?.length ?? 0,
      );
      for (const ref of workspace.sessionRefsByChatId.get(stopped) ?? []) {
        ref.send({ type: "finish" } as never);
      }
    };

    workspace.stopSessions({
      id: chatId,
      notice: { by: "person", wakesChat: false },
    });

    expect(listedAsStopped).toEqual([2, 2]);
    expect(workspace.sessionRefsByChatId.has(chatId)).toBe(false);
  });
});
