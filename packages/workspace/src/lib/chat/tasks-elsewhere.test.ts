import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { AbsolutePathSchema, WorkspaceDirSchema } from "../../schemas/paths";
import { StoreId } from "../../schemas/store-id";
import { type DeviceAsk } from "../../schemas/device-ask";
import { deviceAskOfTaskAsk, type TaskAsk } from "../../schemas/task-ask";
import { chatFor } from "../../test/helpers/chat-record";
import { chatTaskFor, writtenIn } from "../../test/helpers/chat-task";
import { removeChatsDir } from "../../test/helpers/remove-chats-dir";
import { ChatReads } from "../chat-reads";
import { ChatWrites } from "../chat-writes";
import { chatDir, forgetChatFolders } from "../record-folders";
import { chatRecords } from "../records/chat-records";
import { DEVICE_A, DEVICE_B } from "../records/test-records";
import { getWorkspaceConfig, setWorkspaceConfig } from "../workspace-config";
import {
  type AskActions,
  answerAsksHere,
  answerAsksLeftHere,
  askStopElsewhere,
  askStep,
  GIVE_UP_MS,
  newsOfAsks,
  TAKE_MS,
  UNSTARTED_WAKE_MS,
  unwatchAsks,
  watchAsksLeftOpen,
  watchedAsks,
} from "./tasks-elsewhere";

const ASKED_AT = new Date("2026-03-02T10:00:00Z");

const ask: TaskAsk = {
  ask: "ask-1",
  at: ASKED_AT,
  brief: "Turn off Slack sounds.",
  device: DEVICE_B,
  forkedAt: StoreId.newMessageId(),
  from: DEVICE_A,
  handle: "t1",
  id: StoreId.newSessionId(),
  status: "pending",
  title: "Turn off Slack sounds",
};

const after = (ms: number) => new Date(ASKED_AT.getTime() + ms);

describe("askStep", () => {
  it.each([
    [
      "waits before the few minutes are up",
      UNSTARTED_WAKE_MS - 1,
      false,
      "none",
    ],
    [
      "says it has not started once they are",
      UNSTARTED_WAKE_MS,
      false,
      "unstarted",
    ],
    ["says so once", UNSTARTED_WAKE_MS, true, "none"],
    ["takes it back at the give-up time", GIVE_UP_MS, true, "expired"],
  ])("%s", (_, waited, toldUnstarted, kind) => {
    expect(
      askStep({
        ask,
        endedAt: undefined,
        now: after(waited),
        started: false,
        told: { unstarted: toldUnstarted },
      }).kind,
    ).toBe(kind);
  });

  it("takes back a refused ask at once, and leaves a taken one waiting", () => {
    const step = (status: TaskAsk["status"]) =>
      askStep({
        ask: { ...ask, reason: "expired", status },
        endedAt: undefined,
        now: after(1000),
        started: false,
        told: { unstarted: false },
      });
    expect(step("refused")).toEqual({ kind: "refused", reason: "expired" });
    expect(
      askStep({
        ask: { ...ask, status: "taken" },
        endedAt: undefined,
        now: after(GIVE_UP_MS * 2),
        started: false,
        told: { unstarted: true },
      }).kind,
    ).toBe("none");
  });

  it("leaves a withdrawn ask alone", () => {
    expect(
      askStep({
        ask: { ...ask, withdrawn: true },
        endedAt: undefined,
        now: after(GIVE_UP_MS * 2),
        started: false,
        told: { unstarted: true },
      }).kind,
    ).toBe("none");
  });

  it("reports a turn's end once, and the next one again", () => {
    const endedAt = after(60_000);
    const step = (told: Date | undefined) =>
      askStep({
        ask,
        endedAt,
        now: after(GIVE_UP_MS * 2),
        started: true,
        told: { lastAt: told, unstarted: false },
      }).kind;
    expect(step(undefined)).toBe("ended");
    expect(step(after(61_000))).toBe("none");
    expect(step(after(30_000))).toBe("ended");
  });
});

describe("asks this computer made", () => {
  let rootDir: string;

  beforeEach(async () => {
    rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "tasks-elsewhere-"));
    setWorkspaceConfig({
      ...getWorkspaceConfig(),
      chatsDir: AbsolutePathSchema.parse(path.join(rootDir, "chats")),
      isFeatureOn: (feature) => feature === "other_computers",
      rootDir: WorkspaceDirSchema.parse(rootDir),
    });
    forgetChatFolders();
  });

  afterEach(async () => {
    for (const chatId of watchedAsks()) {
      unwatchAsks(chatId);
    }
    forgetChatFolders();
    await removeChatsDir(rootDir);
  });

  async function chatAsking(fields: Partial<TaskAsk> = {}): Promise<{
    chatId: Awaited<ReturnType<typeof chatFor>>;
    sessionId: StoreId.Session;
  }> {
    const sessionId = StoreId.newSessionId();
    const chatId = await chatFor(sessionId);
    await writtenIn(chatId);
    const forkedAt = (
      await ChatReads.messageIds({ chatId, sessionId })
    )._unsafeUnwrap()[0]!;
    const written = await ChatWrites.deviceAsk(
      chatId,
      sessionId,
      deviceAskOfTaskAsk({
        ...ask,
        forkedAt,
        from: getWorkspaceConfig().deviceId,
        id: StoreId.newSessionId(),
        ...fields,
      }),
    );
    expect(written.isOk()).toBe(true);
    return { chatId, sessionId };
  }

  it("watches again, after a launch, the chats with an ask still open", async () => {
    const open = await chatAsking();
    await chatAsking({ withdrawn: true });
    const old = await chatAsking();
    const twoDaysAgo = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000);
    const dir = chatDir(old.chatId);
    for (const name of await fs.readdir(dir)) {
      await fs.utimes(path.join(dir, name), twoDaysAgo, twoDaysAgo);
    }

    await watchAsksLeftOpen();

    expect(watchedAsks()).toEqual([open.chatId]);
  });

  it("tells the chat an ask has not started, once a few minutes have passed", async () => {
    const { chatId } = await chatAsking({ at: new Date() });
    const later = new Date(Date.now() + UNSTARTED_WAKE_MS);

    const news = await newsOfAsks(chatId, later);

    expect(news).toMatchObject([
      {
        event: {
          ended: "The other computer has not started it yet",
          status: "unstarted",
        },
        kind: "unstarted",
      },
    ]);
    expect(watchedAsks()).toEqual([chatId]);
  });

  it("tells the chat of a task's ended turn once", async () => {
    const id = StoreId.newSessionId();
    const { chatId } = await chatAsking({ device: DEVICE_B, id });
    await chatTaskFor(chatId, { sessionId: id });
    const createdAt = new Date();
    const messageId = StoreId.newMessageId();
    const written = await ChatWrites.saveMessageWithParts(
      {
        id: messageId,
        metadata: {
          createdAt,
          finishReason: "stop",
          finishedAt: createdAt,
          modelId: "test-model",
          providerId: "test-provider",
          sessionId: id,
        },
        parts: [],
        role: "assistant",
      },
      chatId,
    );
    if (written.isErr()) throw written.error;

    expect(await newsOfAsks(chatId)).toEqual([
      { kind: "ended", sessionId: id },
    ]);
    // Until the chat's note is written, as a runner whose clock is ahead
    // leaves it: said once all the same.
    expect(await newsOfAsks(chatId)).toEqual([]);
  });

  /** Actions that start a task by writing its log, as starting one does, and stop nothing. */
  function actionsFor(running: string[] = []) {
    const started: string[] = [];
    const stopped: { by: string; sessionId: string }[] = [];
    const actions: AskActions = {
      isRunning: (_chatId, sessionId) => running.includes(sessionId),
      startTask: async (chatId, _chatSessionId, task) => {
        started.push(task.id);
        await chatTaskFor(chatId, { sessionId: task.id });
      },
      stop: (_chatId, sessionId, by) => {
        stopped.push({ by, sessionId });
        return Promise.resolve();
      },
    };
    return { actions, started, stopped };
  }

  async function statuses(
    chatId: Awaited<ReturnType<typeof chatFor>>,
    sessionId: StoreId.Session,
  ) {
    const asks = await ChatReads.deviceAsks({ chatId, sessionId });
    return asks._unsafeUnwrap().map((state) => ({
      kind: state.ask.kind,
      reason: state.status === "refused" ? state.reason : undefined,
      status: state.status,
    }));
  }

  it("starts, at launch, a task asked of this computer within the take time", async () => {
    const here = chatRecords().device;
    const asked = { at: new Date(), device: here, from: DEVICE_B };
    const recent = await chatAsking(asked);
    const old = await chatAsking(asked);
    const longAgo = new Date(Date.now() - 2 * TAKE_MS);
    const dir = chatDir(old.chatId);
    for (const name of await fs.readdir(dir)) {
      await fs.utimes(path.join(dir, name), longAgo, longAgo);
    }
    const { actions, started } = actionsFor();

    await answerAsksLeftHere(actions);

    expect(started).toHaveLength(1);
    expect(await statuses(recent.chatId, recent.sessionId)).toMatchObject([
      { status: "taken" },
    ]);
  });

  it("answers an ask once and starts its task once", async () => {
    const here = chatRecords().device;
    const { chatId, sessionId } = await chatAsking({
      at: new Date(),
      device: here,
      from: DEVICE_B,
    });
    const { actions, started } = actionsFor();

    await answerAsksHere(chatId, actions);
    await answerAsksHere(chatId, actions);

    expect(started).toHaveLength(1);
    expect(await statuses(chatId, sessionId)).toEqual([
      { kind: "task", reason: undefined, status: "taken" },
    ]);
  });

  it.each([
    [
      "one asked too long ago",
      { at: new Date(Date.now() - TAKE_MS) },
      "expired",
    ],
    [
      "one stamped far ahead",
      { at: new Date(Date.now() + TAKE_MS + 60_000) },
      "future",
    ],
    ["one taken back", { at: new Date(), withdrawn: true }, "withdrawn"],
    [
      "one whose message never came",
      { at: new Date(Date.now() - TAKE_MS), forkedAt: StoreId.newMessageId() },
      "missing-file",
    ],
  ] as const)("refuses %s", async (_, fields, reason) => {
    const here = chatRecords().device;
    const { chatId, sessionId } = await chatAsking({
      device: here,
      from: DEVICE_B,
      ...fields,
    });
    const { actions, started } = actionsFor();

    await answerAsksHere(chatId, actions);

    expect(started).toEqual([]);
    expect(await statuses(chatId, sessionId)).toEqual([
      { kind: "task", reason, status: "refused" },
    ]);
  });

  it("waits for the message a task carries on from while there is time", async () => {
    const here = chatRecords().device;
    const { chatId, sessionId } = await chatAsking({
      at: new Date(),
      device: here,
      forkedAt: StoreId.newMessageId(),
      from: DEVICE_B,
    });

    await answerAsksHere(chatId, actionsFor().actions);

    expect(await statuses(chatId, sessionId)).toMatchObject([
      { status: "pending" },
    ]);
  });

  async function chatAskingRaw(fields: Partial<DeviceAsk>) {
    const sessionId = StoreId.newSessionId();
    const chatId = await chatFor(sessionId);
    await writtenIn(chatId);
    const written = await ChatWrites.deviceAsk(chatId, sessionId, {
      at: new Date(),
      device: chatRecords().device,
      from: DEVICE_B,
      id: "ask-raw",
      kind: "teleport",
      ...fields,
    });
    expect(written.isOk()).toBe(true);
    return { chatId, sessionId };
  }

  it("refuses a kind this build does not carry out", async () => {
    const { chatId, sessionId } = await chatAskingRaw({});
    await answerAsksHere(chatId, actionsFor().actions);
    expect(await statuses(chatId, sessionId)).toEqual([
      { kind: "teleport", reason: "unknown-kind", status: "refused" },
    ]);
  });

  it("leaves alone an ask that names another computer", async () => {
    const { chatId, sessionId } = await chatAskingRaw({ device: DEVICE_B });
    await answerAsksHere(chatId, actionsFor().actions);
    expect(await statuses(chatId, sessionId)).toMatchObject([
      { status: "pending" },
    ]);
  });

  it("stops a turn running here when asked, and refuses one that is not", async () => {
    const task = StoreId.newSessionId();
    const { chatId, sessionId } = await chatAskingRaw({
      kind: "stop",
      stop: { by: "person", session: task },
    });
    const idle = actionsFor();
    await answerAsksHere(chatId, idle.actions);
    expect(idle.stopped).toEqual([]);
    expect(await statuses(chatId, sessionId)).toEqual([
      { kind: "stop", reason: "ended", status: "refused" },
    ]);

    const again = await chatAskingRaw({
      kind: "stop",
      stop: { by: "person", session: task },
    });
    const busy = actionsFor([task]);
    await answerAsksHere(again.chatId, busy.actions);
    expect(busy.stopped).toEqual([{ by: "person", sessionId: task }]);
    expect(await statuses(again.chatId, again.sessionId)).toMatchObject([
      { status: "taken" },
    ]);
  });

  it("tells the chat a refused ask did not start, and takes it back", async () => {
    // Asked by the workspace's device of the device its records are
    // written as, which in a test are two, so one process reads both sides.
    const { chatId } = await chatAsking({
      at: new Date(Date.now() - TAKE_MS),
      device: chatRecords().device,
      from: getWorkspaceConfig().deviceId,
    });
    await answerAsksHere(chatId, actionsFor().actions);

    expect(await newsOfAsks(chatId)).toMatchObject([
      {
        event: {
          ended:
            "The other computer did not take it (the ask reached it too late), so the ask was taken back",
          status: "unstarted",
        },
        kind: "unstarted",
      },
    ]);
    expect(await newsOfAsks(chatId)).toEqual([]);
  });

  it("asks the computer a task runs on to stop it", async () => {
    const id = StoreId.newSessionId();
    const { chatId, sessionId } = await chatAsking({ device: DEVICE_B, id });

    expect(await askStopElsewhere(chatId, id, "agent")).toMatchObject({
      device: DEVICE_B,
    });

    const asks = (await ChatReads.deviceAsks({ chatId, sessionId }))
      ._unsafeUnwrap()
      .map((state) => state.ask);
    expect(asks.at(-1)).toMatchObject({
      device: DEVICE_B,
      kind: "stop",
      stop: { by: "agent", session: id },
    });
  });
});
