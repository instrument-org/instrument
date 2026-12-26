import { aiGatewayApp, noopModelCache } from "@instrument-org/ai-gateway";
import { noop } from "radashi";
import { describe, expect, it } from "vitest";
import {
  type AnyActorLogic,
  createActor,
  createMachine,
  fromCallback,
} from "xstate";

import { createMemoryAppsConfig } from "../../lib/apps/memory-config";
import { type SessionMessage } from "../../schemas/session/message";
import { StoreId } from "../../schemas/store-id";
import { type ChatId, ChatIdSchema } from "../../schemas/chat-id";
import { unavailableWebSearchClient } from "../../schemas/web-search";
import { createMockAIGatewayModel } from "../../test/helpers/mock-ai-gateway-model";
import {
  createStubBrowserConfig,
  MOCK_WORKSPACE_DIRS,
} from "../../test/helpers/mock-chat-config";
import { workspaceMachine } from "./index";
import { newDeviceId } from "../../lib/records/device-id";
import { getWorkspaceConfig } from "../../lib/workspace-config";

// Long-running no-op actor used to stand in for every spawned child machine.
// It stays "active" until the parent stops it, so we can assert which children
// survive a trash.
const stubActor: AnyActorLogic = fromCallback(noop);

// provide() demands each override match the original child machine's full
// logic type, which a no-op stub can't. Cast the override map so the stub can
// stand in for every child; the test only needs spawnable, stoppable children.
const stubActors = {
  sessionMachine: stubActor,
  windowBrowserLogic: stubActor,
  workspaceServerLogic: stubActor,
} as Parameters<typeof workspaceMachine.provide>[0]["actors"];

const testMachine = workspaceMachine.provide({ actors: stubActors });

function createWorkspaceActor(
  rootDir = "/tmp/workspace",
  machine = testMachine,
  deviceId = newDeviceId(),
) {
  return createActor(machine, {
    input: {
      aiGatewayApp,
      apps: createMemoryAppsConfig(),
      appVersion: "0.0.0-test",
      browser: createStubBrowserConfig(),
      captureException: noop,
      deviceId,
      getAIProviderConfigs: () => [],
      modelCache: noopModelCache,
      nodeExecEnv: {},
      pnpmBinPath: "/tmp/pnpm",
      registryDir: MOCK_WORKSPACE_DIRS.registry,
      rootDir,
      runtimeDir: "/tmp/workspace/runtime",
      systemSkillsDir: MOCK_WORKSPACE_DIRS.systemSkills,
      trashItem: () => Promise.resolve(),
      uvBinPath: "/tmp/uv",
      webSearch: unavailableWebSearchClient,
      userDataDir: MOCK_WORKSPACE_DIRS.machine,
      workspaceMachineDir: MOCK_WORKSPACE_DIRS.machine,
      workFoldersDir: MOCK_WORKSPACE_DIRS.work,
    },
  });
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

const spawnSession = (
  actor: ReturnType<typeof createWorkspaceActor>,
  chatId: ChatId,
) => {
  const sessionId = StoreId.newSessionId();
  actor.send({
    type: "internal.spawnSession",
    value: {
      message: buildUserMessage(),
      model: createMockAIGatewayModel(),
      sessionId,
      chatId,
    },
  });
  return sessionId;
};

describe("workspaceMachine config", () => {
  it("writes records as the device it was started as", () => {
    const deviceId = newDeviceId();
    const actor = createWorkspaceActor(undefined, testMachine, deviceId);
    actor.start();

    expect(actor.getSnapshot().context.config.deviceId).toBe(deviceId);
    expect(getWorkspaceConfig().deviceId).toBe(deviceId);
    actor.stop();
  });
});

describe("workspaceMachine task trashing", () => {
  // Trashing a chat is the user's doing, which wakes nothing: a task's turn
  // the trash ends must not write into the chat being trashed or start its
  // turn.
  it("stops a trashed chat's sessions as the user's, waking nothing", () => {
    const trashedId = ChatIdSchema.parse("2026-10-13-groceries");
    const received: unknown[] = [];
    const recordingSession: AnyActorLogic = fromCallback(({ receive }) => {
      receive((event) => {
        received.push(event);
      });
    });
    const recording = workspaceMachine.provide({
      actors: {
        ...stubActors,
        sessionMachine: recordingSession,
      } as Parameters<typeof workspaceMachine.provide>[0]["actors"],
    });
    const actor = createWorkspaceActor(undefined, recording);
    actor.start();
    spawnSession(actor, trashedId);

    actor.send({ type: "prepareToTrashChat", value: { id: trashedId } });

    expect(received).toEqual([
      { notice: { by: "person", wakesChat: false }, type: "stop" },
    ]);
    actor.stop();
  });

  // A finished task, a scheduled wake and a message sent as the chat is
  // deleted all come this way. A session still ending would run what it is
  // sent as another turn.
  it.each(["addMessage", "runTurn"] as const)(
    "gives a chat being trashed no turn for %s",
    (type) => {
      const trashedId = ChatIdSchema.parse("2026-10-13-groceries");
      const received: string[] = [];
      // Found by the session id in its context, as a real one is.
      const recordingSession: AnyActorLogic = createMachine({
        context: ({ input }) => input as { sessionId: StoreId.Session },
        on: {
          "*": {
            actions: ({ event }) => {
              received.push(event.type);
            },
          },
        },
      });
      const recording = workspaceMachine.provide({
        actors: {
          ...stubActors,
          sessionMachine: recordingSession,
        } as Parameters<typeof workspaceMachine.provide>[0]["actors"],
      });
      const actor = createWorkspaceActor(undefined, recording);
      actor.start();
      const sessionId = spawnSession(actor, trashedId);
      actor.send({ type: "prepareToTrashChat", value: { id: trashedId } });

      const value = {
        id: trashedId,
        model: createMockAIGatewayModel(),
        sessionId,
      };
      actor.send(
        type === "runTurn"
          ? { type, value }
          : { type, value: { ...value, message: buildUserMessage() } },
      );

      expect(received).toEqual(["stop"]);
      expect(
        actor.getSnapshot().context.sessionRefsByChatId.get(trashedId),
      ).toHaveLength(1);
      actor.stop();
    },
  );

  it("trashing a task does not stop a sibling whose id contains the trashed id", () => {
    const trashedId = ChatIdSchema.parse("2026-06-26-task");
    // Sibling id contains the trashed id as a substring (same prompt twice).
    const siblingId = ChatIdSchema.parse("2026-06-26-task-2");

    const actor = createWorkspaceActor();
    actor.start();

    spawnSession(actor, trashedId);
    spawnSession(actor, siblingId);

    const siblingRef = actor
      .getSnapshot()
      .context.sessionRefsByChatId.get(siblingId)?.[0];
    expect(siblingRef).toBeDefined();

    actor.send({ type: "prepareToTrashChat", value: { id: trashedId } });

    const { sessionRefsByChatId, chatsBeingTrashed } =
      actor.getSnapshot().context;
    expect(chatsBeingTrashed).toEqual([trashedId]);
    expect(sessionRefsByChatId.has(siblingId)).toBe(true);
    expect(siblingRef?.getSnapshot().status).toBe("active");

    actor.stop();
  });

  it("spawning a session whose task id ends with a trashed id is not blocked", () => {
    const trashedId = ChatIdSchema.parse("task");
    // New id has the trashed id as a suffix; an endsWith guard would wrongly
    // treat it as a child of the task being trashed.
    const newId = ChatIdSchema.parse("my-task");

    const actor = createWorkspaceActor();
    actor.start();

    actor.send({ type: "prepareToTrashChat", value: { id: trashedId } });
    spawnSession(actor, newId);

    expect(actor.getSnapshot().context.sessionRefsByChatId.has(newId)).toBe(
      true,
    );

    actor.stop();
  });
});

describe("workspaceMachine session ref lifecycle", () => {
  it("drops a session ref when that session finishes", () => {
    const chatId = ChatIdSchema.parse("gc-task");

    const actor = createWorkspaceActor();
    actor.start();

    spawnSession(actor, chatId);

    const sessionRef = actor
      .getSnapshot()
      .context.sessionRefsByChatId.get(chatId)?.[0];
    expect(sessionRef).toBeDefined();

    actor.send({
      type: "session.done",
      value: {
        actorId: sessionRef?.id ?? "",
        chatId,
      },
    });

    // The finished session's ref is gone, and with no refs left the task key is
    // removed so it stops counting as active.
    expect(actor.getSnapshot().context.sessionRefsByChatId.has(chatId)).toBe(
      false,
    );

    actor.stop();
  });

  it("keeps other session refs when one of several finishes", () => {
    const chatId = ChatIdSchema.parse("gc-multi-task");

    const actor = createWorkspaceActor();
    actor.start();

    spawnSession(actor, chatId);
    spawnSession(actor, chatId);

    const refs = actor.getSnapshot().context.sessionRefsByChatId.get(chatId);
    expect(refs).toHaveLength(2);
    const [first, second] = refs ?? [];

    actor.send({
      type: "session.done",
      value: {
        actorId: first?.id ?? "",
        chatId,
      },
    });

    const remaining = actor
      .getSnapshot()
      .context.sessionRefsByChatId.get(chatId);
    expect(remaining).toHaveLength(1);
    expect(remaining?.[0]?.id).toBe(second?.id);

    actor.stop();
  });
});
