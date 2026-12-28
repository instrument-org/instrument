import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import ms from "ms";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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
import { workspacePlaces } from "../workspace-places";
import {
  type AskActions,
  answerAsksAgain,
  answerAsksHere,
  answerAsksLeftHere,
  askStopElsewhere,
  askStep,
  GIVE_UP_MS,
  newsOfAsks,
  START_RETRY_MS,
  TAKE_MS,
  UNSTARTED_WAKE_MS,
  unstartedTasks,
  unwatchAsks,
  watchAsksLeftOpen,
  watchedAsks,
  workingElsewhere,
} from "./tasks-elsewhere";
import { taskStatus } from "./task-status";
import { spyOnReports } from "../../test/helpers/report-spy";
import { recordingWorkspace } from "../../test/helpers/recording-workspace";

const workspace = recordingWorkspace();

// No workspace runs an agent here.
vi.mock(import("./activity"), async (importOriginal) => ({
  ...(await importOriginal()),
  isWorking: () => false,
}));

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

const after = (waited: number) => new Date(ASKED_AT.getTime() + waited);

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
        told: { taken: false, unstarted: toldUnstarted },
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
        told: { taken: false, unstarted: false },
      });
    expect(step("refused")).toEqual({ kind: "refused", reason: "expired" });
    expect(
      askStep({
        ask: { ...ask, status: "taken" },
        endedAt: undefined,
        now: after(GIVE_UP_MS * 2),
        started: false,
        told: { taken: false, unstarted: true },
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
        told: { taken: false, unstarted: true },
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
        told: { lastAt: told, taken: false, unstarted: false },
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
        from: workspacePlaces().deviceId,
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
        kind: "note",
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

  it("says a task's turn ended once it is over, not while it rests on a card, and by whom it was stopped", async () => {
    const id = StoreId.newSessionId();
    const { chatId } = await chatAsking({ device: DEVICE_B, id });
    await chatTaskFor(chatId, { sessionId: id });
    const brief = StoreId.newMessageId();
    const turn = async (how: "card" | "finished" | "stopped") => {
      for (const written of [
        await ChatWrites.turnBegan(chatId, id, { after: brief }),
        await ChatWrites.turnEnded(chatId, id, how),
      ]) {
        if (written.isErr()) throw written.error;
      }
    };
    const stop = async (at: Date) => {
      const written = await ChatWrites.stopped(chatId, id, "person", at);
      if (written.isErr()) throw written.error;
    };

    await turn("card");
    expect(await newsOfAsks(chatId)).toEqual([]);
    expect(await workingElsewhere(workspace, chatId, id)).toBe(true);

    await turn("stopped");
    expect(await newsOfAsks(chatId)).toEqual([
      { kind: "ended", sessionId: id },
    ]);
    // Who stopped it is written after its end, and can arrive after it.
    await stop(new Date(Date.now() + 1000));
    expect(await newsOfAsks(chatId)).toEqual([
      { kind: "ended", sessionId: id, stoppedBy: "person" },
    ]);
    expect(await newsOfAsks(chatId)).toEqual([]);
  });

  it("says nobody stopped a task's turn that had finished before their stop", async () => {
    const id = StoreId.newSessionId();
    const { chatId } = await chatAsking({ device: DEVICE_B, id });
    await chatTaskFor(chatId, { sessionId: id });
    for (const written of [
      await ChatWrites.turnBegan(chatId, id, { after: StoreId.newMessageId() }),
      await ChatWrites.turnEnded(chatId, id, "finished"),
      await ChatWrites.stopped(
        chatId,
        id,
        "person",
        new Date(Date.now() + 1000),
      ),
    ]) {
      if (written.isErr()) throw written.error;
    }

    expect(await newsOfAsks(chatId)).toEqual([
      { kind: "ended", sessionId: id },
    ]);
  });

  /**
   * Actions that start a task by writing its log, as starting one does, and
   * record each stop; `stoppable` are the sessions a stop ends here.
   */
  function actionsFor(stoppable: string[] = []) {
    const started: string[] = [];
    const stopped: { by: string; sessionId: string }[] = [];
    const actions: AskActions = {
      startTask: async (chatId, _chatSessionId, task) => {
        started.push(task.id);
        await chatTaskFor(chatId, { sessionId: task.id });
      },
      stoppable: (_chatId, sessionId) =>
        Promise.resolve(stoppable.includes(sessionId)),
      stop: (_chatId, sessionId, by) => {
        stopped.push({ by, sessionId });
        return Promise.resolve();
      },
      failTurn: () => Promise.resolve(),
      runTurn: () => Promise.resolve(),
      turnModel: () => Promise.resolve(undefined),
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

  it("starts, at launch, a task asked of this computer in a chat written to lately", async () => {
    const here = chatRecords().device;
    const asked = { at: new Date(), device: here, from: DEVICE_B };
    const recent = await chatAsking(asked);
    const old = await chatAsking(asked);
    const longAgo = new Date(Date.now() - ms("2 days"));
    const dir = chatDir(old.chatId);
    for (const name of await fs.readdir(dir)) {
      await fs.utimes(path.join(dir, name), longAgo, longAgo);
    }
    const { actions, started } = actionsFor();

    await answerAsksLeftHere(workspace, actions);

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

    await answerAsksHere(workspace, chatId, actions);
    await answerAsksHere(workspace, chatId, actions);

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

    await answerAsksHere(workspace, chatId, actions);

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

    await answerAsksHere(workspace, chatId, actionsFor().actions);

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
    await answerAsksHere(workspace, chatId, actionsFor().actions);
    expect(await statuses(chatId, sessionId)).toEqual([
      { kind: "teleport", reason: "unknown-kind", status: "refused" },
    ]);
  });

  it("leaves alone an ask that names another computer", async () => {
    const { chatId, sessionId } = await chatAskingRaw({ device: DEVICE_B });
    await answerAsksHere(workspace, chatId, actionsFor().actions);
    expect(await statuses(chatId, sessionId)).toMatchObject([
      { status: "pending" },
    ]);
  });

  it("tells the chat a refused ask did not start, and takes it back", async () => {
    // Asked by the workspace's device of the device its records are
    // written as, which in a test are two, so one process reads both sides.
    const { chatId } = await chatAsking({
      at: new Date(Date.now() - TAKE_MS),
      device: chatRecords().device,
      from: workspacePlaces().deviceId,
    });
    await answerAsksHere(workspace, chatId, actionsFor().actions);

    expect(await newsOfAsks(chatId)).toMatchObject([
      {
        event: {
          ended:
            "The other computer did not take it (the ask reached it too late), so the ask was taken back",
          status: "unstarted",
        },
        kind: "note",
      },
    ]);
    expect(await newsOfAsks(chatId)).toEqual([]);
  });

  /** Writes the answer of the device the records are written as. */
  async function answered(
    chatId: Awaited<ReturnType<typeof chatFor>>,
    sessionId: StoreId.Session,
    askId: string,
    result: "refused" | "taken",
    reason?: string,
  ) {
    const written = await ChatWrites.deviceAnswer(chatId, sessionId, {
      ask: askId,
      result,
      ...(reason === undefined ? {} : { reason }),
    });
    expect(written.isOk()).toBe(true);
  }

  /** A task asked of this computer, taken here `ago` milliseconds after it was asked. */
  async function takenHere(ago: number, fields: Partial<TaskAsk> = {}) {
    const id = StoreId.newSessionId();
    const asked = await chatAsking({
      at: new Date(Date.now() - ago),
      device: chatRecords().device,
      from: DEVICE_B,
      id,
      ...fields,
    });
    await answered(asked.chatId, asked.sessionId, ask.ask, "taken");
    return { ...asked, id };
  }

  it("starts a task it took however long ago, until it has started", async () => {
    const { chatId, id } = await takenHere(GIVE_UP_MS * 3);
    const { actions, started } = actionsFor();

    await answerAsksHere(workspace, chatId, actions);
    await answerAsksHere(workspace, chatId, actions);

    expect(started).toEqual([id]);
  });

  /** A file the copier has not brought yet, as reading it fails. */
  const notArrived = () =>
    Object.assign(new Error("ENOENT: no such file"), { code: "ENOENT" });

  it("tries a task whose start failed on a file not there yet again on the next look", async () => {
    const { chatId, id } = await takenHere(1000);
    const { actions, started } = actionsFor();
    let fails = true;
    const failing: AskActions = {
      ...actions,
      startTask: async (...args) => {
        if (fails) {
          fails = false;
          throw notArrived();
        }
        return await actions.startTask(...args);
      },
    };
    spyOnReports();

    await answerAsksHere(workspace, chatId, failing);
    await answerAsksAgain(workspace, failing);

    expect(started).toEqual([id]);
  });

  /** Actions whose every start throws `error`, counting the tries. */
  function startsFailing(error: () => Error) {
    const tries: string[] = [];
    const actions: AskActions = {
      ...actionsFor().actions,
      startTask: (_chatId, _chatSessionId, task) => {
        tries.push(task.id);
        return Promise.reject(error());
      },
    };
    spyOnReports();
    return { actions, tries };
  }

  it("ends a task whose start fails for good as failed, once, which the computer that asked reads", async () => {
    const id = StoreId.newSessionId();
    const { chatId, sessionId } = await askedOfOther({ at: new Date(), id });
    await answered(chatId, sessionId, ask.ask, "taken");
    const { actions, tries } = startsFailing(
      () => new Error("Provider config for openrouter-1 not found"),
    );

    await answerAsksHere(workspace, chatId, actions);
    await answerAsksAgain(workspace, actions);
    await answerAsksHere(workspace, chatId, actions);

    expect(tries).toEqual([id]);
    expect(await newsOfAsks(chatId)).toEqual([
      { kind: "ended", sessionId: id },
    ]);
    expect(
      await taskStatus({ chatId, isRunning: false, sessionId: id }),
    ).toEqual({ kind: "failed", line: "Couldn’t start" });
    expect(await unstartedTasks(chatId)).toEqual([]);
  });

  it("ends a task whose start keeps failing on a file not there as failed, after a few minutes", async () => {
    const { chatId, id } = await takenHere(1000);
    const { actions, tries } = startsFailing(notArrived);
    const now = Date.now();

    await answerAsksHere(workspace, chatId, actions, new Date(now));
    await answerAsksAgain(
      workspace,
      actions,
      new Date(now + START_RETRY_MS - 1),
    );
    expect(await unstartedTasks(chatId)).toHaveLength(1);
    await answerAsksAgain(workspace, actions, new Date(now + START_RETRY_MS));
    await answerAsksAgain(
      workspace,
      actions,
      new Date(now + START_RETRY_MS * 2),
    );

    expect(tries).toEqual([id, id, id]);
    expect(
      await taskStatus({ chatId, isRunning: false, sessionId: id }),
    ).toEqual({ kind: "failed", line: "Couldn’t start" });
  });

  it("starts, at launch, a task it took in a chat quiet for longer than the give-up time", async () => {
    const { chatId, id } = await takenHere(ms("1 hour"));
    const anHourAgo = new Date(Date.now() - ms("1 hour"));
    const dir = chatDir(chatId);
    for (const name of await fs.readdir(dir)) {
      await fs.utimes(path.join(dir, name), anHourAgo, anHourAgo);
    }
    const { actions, started } = actionsFor();

    await answerAsksLeftHere(workspace, actions);

    expect(started).toEqual([id]);
  });

  it.each([
    ["one taken back", { at: new Date(), withdrawn: true }],
    [
      "one older than the asker waits",
      { at: new Date(Date.now() - GIVE_UP_MS) },
    ],
  ] as const)("leaves %s unanswered", async (_, fields) => {
    const { chatId, sessionId } = await chatAsking({
      device: chatRecords().device,
      from: DEVICE_B,
      ...fields,
    });
    const { actions, started } = actionsFor();

    await answerAsksHere(workspace, chatId, actions);

    expect(started).toEqual([]);
    expect((await statuses(chatId, sessionId))[0]?.status).not.toBe("refused");
  });

  /** A stop asked of this computer for a task of the chat, by its ask. */
  async function stopAsked(
    chatId: Awaited<ReturnType<typeof chatFor>>,
    sessionId: StoreId.Session,
    session: StoreId.Session,
    target = ask.ask,
  ) {
    const written = await ChatWrites.deviceAsk(chatId, sessionId, {
      at: new Date(),
      device: chatRecords().device,
      from: DEVICE_B,
      id: "stop-1",
      kind: "stop",
      stop: { ask: target, by: "person", session },
    });
    expect(written.isOk()).toBe(true);
  }

  it("never starts a task it took once a stop is asked for it, and says it stopped", async () => {
    const id = StoreId.newSessionId();
    const { chatId, sessionId } = await chatAsking({
      at: new Date(),
      device: chatRecords().device,
      from: DEVICE_B,
      id,
    });
    await answered(chatId, sessionId, ask.ask, "taken");
    await stopAsked(chatId, sessionId, id);
    const { actions, started, stopped } = actionsFor();

    await answerAsksHere(workspace, chatId, actions);

    expect(started).toEqual([]);
    expect(stopped).toEqual([]);
    const stop = (await ChatReads.deviceAsks({ chatId, sessionId }))
      ._unsafeUnwrap()
      .find((state) => state.ask.id === "stop-1");
    expect(stop).toMatchObject({
      answer: { reason: "unstarted" },
      status: "taken",
    });
  });

  it("stops a task it runs, and refuses a stop of a run it does not have", async () => {
    const { chatId, id, sessionId } = await takenHere(1000);
    const { actions } = actionsFor();
    await answerAsksHere(workspace, chatId, actions);
    await stopAsked(chatId, sessionId, id);
    // A stop naming an ask that is not this computer's run of the session.
    const written = await ChatWrites.deviceAsk(chatId, sessionId, {
      at: new Date(),
      device: chatRecords().device,
      from: DEVICE_B,
      id: "stop-2",
      kind: "stop",
      stop: { ask: "ask-gone", by: "agent", session: id },
    });
    expect(written.isOk()).toBe(true);
    // Running, or waiting on a card: either is something a stop ends.
    const running = actionsFor([id]);

    await answerAsksHere(workspace, chatId, running.actions);

    expect(running.stopped).toEqual([{ by: "person", sessionId: id }]);
    expect(
      (await statuses(chatId, sessionId)).filter(({ kind }) => kind === "stop"),
    ).toEqual([
      { kind: "stop", reason: undefined, status: "taken" },
      { kind: "stop", reason: "ended", status: "refused" },
    ]);
  });

  it("refuses a stop of a task it took whose turn has ended", async () => {
    const { chatId, id, sessionId } = await takenHere(1000);
    await answerAsksHere(workspace, chatId, actionsFor().actions);
    await stopAsked(chatId, sessionId, id);
    const idle = actionsFor();

    await answerAsksHere(workspace, chatId, idle.actions);

    expect(idle.stopped).toEqual([]);
    expect(
      (await statuses(chatId, sessionId)).find(({ kind }) => kind === "stop"),
    ).toEqual({ kind: "stop", reason: "ended", status: "refused" });
  });

  /** A task this computer asked of the device the records are written as. */
  function askedOfOther(fields: Partial<TaskAsk> = {}) {
    return chatAsking({
      device: chatRecords().device,
      from: workspacePlaces().deviceId,
      ...fields,
    });
  }

  it("says a task taken and not started has not started yet, and never gives up on it", async () => {
    const { chatId, sessionId } = await askedOfOther({ at: new Date() });
    await answered(chatId, sessionId, ask.ask, "taken");

    expect(await newsOfAsks(chatId, new Date(Date.now() + 1000))).toEqual([]);
    expect(
      await newsOfAsks(chatId, new Date(Date.now() + GIVE_UP_MS * 2)),
    ).toMatchObject([
      {
        event: {
          ended: "The other computer took it and has not started it yet",
          status: "unstarted",
          taken: true,
        },
        kind: "note",
      },
    ]);
    expect(await statuses(chatId, sessionId)).toMatchObject([
      { status: "taken" },
    ]);
  });

  it("lists a task asked of another computer by where it stands until its log arrives", async () => {
    const line = async (chatId: Awaited<ReturnType<typeof chatFor>>) =>
      (await unstartedTasks(chatId)).map(({ status, task, working }) => ({
        ...status,
        ...(task.stoppedBy && { stoppedBy: task.stoppedBy }),
        working,
      }));
    const pending = await askedOfOther({ at: new Date() });
    const taken = await askedOfOther({ at: new Date() });
    await answered(taken.chatId, taken.sessionId, ask.ask, "taken");
    const refused = await askedOfOther({ at: new Date() });
    await answered(
      refused.chatId,
      refused.sessionId,
      ask.ask,
      "refused",
      "expired",
    );
    const unanswered = await askedOfOther({ at: new Date(), withdrawn: true });
    const stoppedId = StoreId.newSessionId();
    const stopped = await askedOfOther({ at: new Date(), id: stoppedId });
    await answered(stopped.chatId, stopped.sessionId, ask.ask, "taken");
    const stop = await ChatWrites.deviceAsk(stopped.chatId, stopped.sessionId, {
      at: new Date(),
      device: chatRecords().device,
      from: workspacePlaces().deviceId,
      id: "stop-1",
      kind: "stop",
      stop: { ask: ask.ask, by: "person", session: stoppedId },
    });
    expect(stop.isOk()).toBe(true);

    expect(await line(pending.chatId)).toEqual([
      {
        kind: "running",
        line: "Waiting for the other computer",
        working: true,
      },
    ]);
    expect(await line(taken.chatId)).toEqual([
      {
        kind: "running",
        line: "Starting on the other computer",
        working: true,
      },
    ]);
    expect(await line(refused.chatId)).toEqual([
      {
        kind: "failed",
        line: "Not started on the other computer",
        working: false,
      },
    ]);
    expect(await line(unanswered.chatId)).toEqual([
      {
        kind: "failed",
        line: "No answer from the other computer",
        working: false,
      },
    ]);
    expect(await line(stopped.chatId)).toEqual([
      {
        kind: "done",
        line: "Stopped before it started on the other computer",
        stoppedBy: "person",
        working: false,
      },
    ]);
  });

  it("gives up on an unanswered ask saying it may still start, and says when it was taken after all", async () => {
    const { chatId, sessionId } = await askedOfOther({
      at: new Date(Date.now() - GIVE_UP_MS),
    });

    expect(await newsOfAsks(chatId)).toMatchObject([
      {
        event: {
          ended:
            "The other computer has not answered in 10 minutes, so the ask was taken back, though it may still start there",
        },
      },
    ]);
    // Taken there before the withdrawal reached it.
    await answered(chatId, sessionId, ask.ask, "taken");

    expect(await newsOfAsks(chatId)).toMatchObject([
      {
        event: {
          ended:
            "The other computer took it after the ask was taken back, so it runs there after all",
          taken: true,
        },
        kind: "note",
      },
    ]);
  });

  it("tells the chat a stop came before the task started there, once", async () => {
    const id = StoreId.newSessionId();
    const { chatId, sessionId } = await askedOfOther({ at: new Date(), id });
    await answered(chatId, sessionId, ask.ask, "taken");

    expect(await askStopElsewhere(workspace, chatId, id, "agent")).toEqual({
      device: chatRecords().device,
      kind: "asked",
      unstarted: true,
    });
    const stop = (await ChatReads.deviceAsks({ chatId, sessionId }))
      ._unsafeUnwrap()
      .at(-1)!;
    expect(stop.ask.stop).toEqual({ ask: ask.ask, by: "agent", session: id });
    await answered(chatId, sessionId, stop.ask.id, "taken", "unstarted");

    const news = await newsOfAsks(chatId);
    expect(news).toMatchObject([
      {
        event: {
          ended: "Stopped by you before it started on the other computer",
          status: "done",
        },
        kind: "note",
      },
    ]);
    expect(news[0]).not.toHaveProperty("quiet");
    expect(await newsOfAsks(chatId)).toEqual([]);
  });

  it("tells the chat the task had already finished when its stop arrived", async () => {
    const id = StoreId.newSessionId();
    const { chatId, sessionId } = await askedOfOther({ at: new Date(), id });
    await answered(chatId, sessionId, ask.ask, "taken");
    await chatTaskFor(chatId, { sessionId: id });
    const written = await ChatWrites.deviceAsk(chatId, sessionId, {
      at: new Date(),
      device: chatRecords().device,
      from: workspacePlaces().deviceId,
      id: "stop-1",
      kind: "stop",
      stop: { ask: ask.ask, by: "person", session: id },
    });
    expect(written.isOk()).toBe(true);
    await answered(chatId, sessionId, "stop-1", "refused", "ended");

    expect(
      (await newsOfAsks(chatId)).filter(({ kind }) => kind === "note"),
    ).toMatchObject([
      {
        event: {
          ended:
            "Already finished on the other computer when the stop reached it",
        },
        quiet: true,
      },
    ]);
  });

  it("takes back an ask not answered yet when its task is stopped, and asks the stop as well", async () => {
    const id = StoreId.newSessionId();
    const { chatId, sessionId } = await chatAsking({ device: DEVICE_B, id });

    expect(await askStopElsewhere(workspace, chatId, id, "agent")).toEqual({
      device: DEVICE_B,
      kind: "withdrawn",
    });

    const states = (
      await ChatReads.deviceAsks({ chatId, sessionId })
    )._unsafeUnwrap();
    expect(states.map(({ ask: each, status }) => [each.kind, status])).toEqual([
      ["task", "withdrawn"],
      ["stop", "pending"],
    ]);
    // Nothing more to stop: the ask is taken back and nothing took it.
    expect(await askStopElsewhere(workspace, chatId, id, "agent")).toEqual({
      kind: "none",
    });
  });
});
