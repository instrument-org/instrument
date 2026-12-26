import { call } from "@orpc/server";
import fs from "node:fs/promises";
import path from "node:path";
import { beforeEach, expect, it, onTestFinished } from "vitest";

import { readActions } from "../../lib/actions/read";
import { askTask } from "../../lib/chat/children";
import {
  archiveChat,
  chatById,
  renameChat,
  setChatProject,
  unarchiveChat,
} from "../../lib/chat/chats";
import { createProject } from "../../lib/chat/projects";
import {
  chatDir,
  forgetChatFolders,
  isChatDeleted,
  judgeChatAgain,
  readPurgesAgain,
} from "../../lib/record-folders";
import { DeviceIdSchema } from "../../lib/records/device-id";
import { workDir } from "../../lib/work-dir";
import { setWorkspaceActorRef } from "../../lib/workspace-actor-ref";
import {
  getWorkspaceConfig,
  setWorkspaceConfig,
} from "../../lib/workspace-config";
import { type ChatId } from "../../schemas/chat-id";
import { AbsolutePathSchema } from "../../schemas/paths";
import { StoreId } from "../../schemas/store-id";
import { chatFor } from "../../test/helpers/chat-record";
import { markChat, purgeChat, readWhole } from "../../test/helpers/chat-marks";
import { chatTaskFor, writtenIn } from "../../test/helpers/chat-task";
import { fakeWorkspaceRef } from "../../test/helpers/fake-workspace-ref";
import { forgetRecordedActions } from "../../test/helpers/recorded-actions";
import { withTempDir } from "../../test/helpers/temp-dir";
import { type WorkspaceRPCContext } from "../base";
import { chats } from "./chats";
import { message } from "./message";
import { storage } from "./storage";

const dir = withTempDir("chats-delete");
let context: WorkspaceRPCContext;

beforeEach(() => {
  setWorkspaceConfig({
    ...getWorkspaceConfig(),
    chatsDir: AbsolutePathSchema.parse(path.join(dir.path, "chats")),
    workFoldersDir: AbsolutePathSchema.parse(path.join(dir.path, "work", "w")),
    workspaceMachineDir: AbsolutePathSchema.parse(
      path.join(dir.path, "machine"),
    ),
  });
  forgetChatFolders();
  forgetRecordedActions();
  context = {
    workspaceConfig: getWorkspaceConfig(),
    workspaceRef: fakeWorkspaceRef(),
  };
  setWorkspaceActorRef(context.workspaceRef);
  onTestFinished(() => {
    forgetChatFolders();
  });
});

/** A chat with a message in it, by its title. */
async function chatTitled(title: string): Promise<{
  id: ChatId;
  session: StoreId.Session;
}> {
  const session = StoreId.newSessionId();
  const id = await chatFor(session);
  await writtenIn(id);
  await renameChat(id, title);
  return { id, session };
}

const erase = (id: ChatId) => call(chats.delete, { id }, { context });
const putBack = (id: ChatId) => call(chats.putBack, { id }, { context });

it("lists the deleted chats, the last deleted first, again as each is deleted or put back", async () => {
  const plums = await chatTitled("Plum jam");
  const figs = await chatTitled("Fig jam");
  const controller = new AbortController();
  const live = await call(chats.live.deleted, undefined, {
    context,
    signal: controller.signal,
  });
  const next = async () => {
    const { done, value } = await live.next();
    return done === true ? [] : value;
  };
  expect(await next()).toEqual([]);

  await erase(plums.id);
  expect(await next()).toEqual([
    { deletedAt: expect.any(Number), id: plums.id, title: "Plum jam" },
  ]);
  await erase(figs.id);
  expect((await next()).map(({ title }) => title)).toEqual([
    "Fig jam",
    "Plum jam",
  ]);
  await putBack(figs.id);
  expect((await next()).map(({ title }) => title)).toEqual(["Plum jam"]);
  controller.abort();
  await live.return?.(undefined).catch(() => undefined);
});

it("stays a chat put back by unarchiving it, with a delete it had not seen, once archived again", async () => {
  const { id } = await chatTitled("Plum jam");
  await archiveChat(id);
  await unarchiveChat(id);
  await markChat(chatDir(id), "delete", { at: new Date(0) });
  await judgeChatAgain(id);
  expect(isChatDeleted(id)).toBe(false);

  await archiveChat(id);
  await judgeChatAgain(id);

  expect(isChatDeleted(id)).toBe(false);
  expect((await chatById(id))?.archived).toBe(true);
});

it("stays a chat another computer purged, listed by unarchiving it, once archived again", async () => {
  const { id } = await chatTitled("Plum jam");
  await archiveChat(id);
  await unarchiveChat(id);
  const { read } = await readWhole(chatDir(id));
  await purgeChat(path.join(dir.path, "devices"), id, read);
  await readPurgesAgain();
  await judgeChatAgain(id);
  expect(isChatDeleted(id)).toBe(false);

  await archiveChat(id);
  await readPurgesAgain();
  await judgeChatAgain(id);

  expect(isChatDeleted(id)).toBe(false);
  expect((await chatById(id))?.archived).toBe(true);
});

it("answers a tab on a chat with whether it is deleted, and a deleted one's title", async () => {
  const { id, session } = await chatTitled("Plum jam");
  const asked = () => call(chats.session, { id }, { context });
  expect(await asked()).toEqual({ sessionId: session });

  await erase(id);
  expect(await asked()).toEqual({
    deleted: { sessionId: session, title: "Plum jam" },
    sessionId: null,
  });

  await putBack(id);
  expect(await asked()).toEqual({ sessionId: session });
});

it("answers a tab on a deleted chat with its tasks, the files it names and its ratings", async () => {
  const { id, session } = await chatTitled("Plum jam");
  const folder = path.join(dir.path, "Orchard");
  await fs.mkdir(folder);
  const project = await createProject({ folder, name: "Orchard" });
  await setChatProject(id, project.id);
  const task = await chatTaskFor(id, { title: "Price the jars" });
  const label = path.join(workDir(id), "label.svg");
  const inProject = path.join(folder, "Prices", "jars.csv");
  for (const file of [label, inProject]) {
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, "made");
  }
  // One another computer has not started.
  const asked = await askTask(id, {
    at: new Date(),
    brief: "Weigh the plums.",
    device: DeviceIdSchema.parse("dev_CCCCCCCC"),
    forkedAt: StoreId.newMessageId(),
    from: getWorkspaceConfig().deviceId,
    id: StoreId.newSessionId(),
    title: "Weigh the plums",
  });
  const reply = StoreId.newMessageId();
  await call(
    chats.rateReply,
    { id, messageId: reply, rating: "good" },
    { context },
  );
  const first = async <T>(feed: Promise<AsyncIterator<T>>) => {
    const reading = await feed;
    const { value } = await reading.next();
    await reading.return?.();
    return value as T;
  };
  const shown = async () => ({
    files: await call(
      chats.files.hostPaths,
      { chatId: id, filePaths: ["label.svg", "Prices/jars.csv"] },
      { context },
    ),
    notes: await first(
      call(
        message.live.developerNotes,
        { id, sessionId: session },
        { context },
      ),
    ),
    ratings: await first(call(chats.live.ratedReplies, { id }, { context })),
    tasks: (await first(call(chats.live.tasks, { id }, { context }))).map(
      (row) => ({ id: row.id, title: row.title, working: row.working }),
    ),
    titles: await first(call(chats.live.taskTitles, { id }, { context })),
  });
  const listed = await shown();
  expect(listed).toMatchObject({
    files: { "Prices/jars.csv": inProject, "label.svg": label },
    ratings: { [reply]: "good" },
    tasks: [
      { id: asked.id, title: "Weigh the plums", working: true },
      { id: task, title: "Price the jars", working: false },
    ],
    titles: [{ id: task, title: "Price the jars" }],
  });

  await erase(id);
  expect(await shown()).toEqual(listed);
});

it("keeps in History, under the chat's title, that it was deleted and put back", async () => {
  const { id } = await chatTitled("Plum jam");
  await erase(id);
  await putBack(id);

  expect(
    (await readActions({ since: 0 })).filter(
      (action) => action.kind === "change",
    ),
  ).toMatchObject([
    { did: "trashed", id, name: "Plum jam" },
    { did: "put back", id, name: "Plum jam" },
  ]);
});

it("sizes a deleted chat by its records and its work folder, and no other chat", async () => {
  const { id } = await chatTitled("Plum jam");
  await fs.mkdir(workDir(id), { recursive: true });
  await fs.writeFile(path.join(workDir(id), "labels.csv"), "x".repeat(50_000));
  const size = async () =>
    (await call(storage.deletedChats.size, { id }, { context })).bytes;
  expect(await size()).toBe(0);

  await erase(id);

  const records = await fs.readdir(path.join(dir.path, "chats", id));
  const sizes = await Promise.all(
    records.map(
      async (name) =>
        (await fs.stat(path.join(dir.path, "chats", id, name))).size,
    ),
  );
  expect(await size()).toBe(
    50_000 + sizes.reduce((sum, bytes) => sum + bytes, 0),
  );
});
