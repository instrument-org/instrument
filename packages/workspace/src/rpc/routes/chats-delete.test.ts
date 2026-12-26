import { call } from "@orpc/server";
import fs from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from "vitest";

import { readActions } from "../../lib/actions/read";
import {
  archiveChat,
  chatById,
  renameChat,
  unarchiveChat,
} from "../../lib/chat/chats";
import {
  chatDir,
  chatIds,
  forgetChatFolders,
  isChatDeleted,
  judgeChatAgain,
  readPurgesAgain,
} from "../../lib/record-folders";
import { chatRecords } from "../../lib/records/chat-records";
import { removalsTried, stopRemovals } from "../../lib/remove-deleted-chats";
import { closeHeldStores } from "../../lib/synced-store/held-stores";
import { setWorkspaceActorRef } from "../../lib/workspace-actor-ref";
import {
  getWorkspaceConfig,
  setWorkspaceConfig,
} from "../../lib/workspace-config";
import { type ChatId } from "../../schemas/chat-id";
import { AbsolutePathSchema, WorkspaceDirSchema } from "../../schemas/paths";
import { StoreId } from "../../schemas/store-id";
import { chatFor } from "../../test/helpers/chat-record";
import { markChat, purgeChat, readWhole } from "../../test/helpers/chat-marks";
import { writtenIn } from "../../test/helpers/chat-task";
import { copierHere } from "../../test/helpers/copier-here";
import { fakeWorkspaceRef } from "../../test/helpers/fake-workspace-ref";
import { forgetRecordedActions } from "../../test/helpers/recorded-actions";
import { withTempDir } from "../../test/helpers/temp-dir";
import { type WorkspaceRPCContext } from "../base";
import { chats } from "./chats";

const dir = withTempDir("chats-delete");
const RECORDS = path.join("machine", "records");
const foldersHere = () => fs.readdir(path.join(dir.path, RECORDS, "chats"));
let context: WorkspaceRPCContext;
let endCopier: () => void;

beforeEach(() => {
  setWorkspaceConfig({
    ...getWorkspaceConfig(),
    chatsDir: AbsolutePathSchema.parse(path.join(dir.path, RECORDS, "chats")),
    deviceId: chatRecords().device,
    rootDir: WorkspaceDirSchema.parse(dir.path),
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
  endCopier = copierHere();
});

afterEach(async () => {
  stopRemovals();
  endCopier();
  await closeHeldStores();
  forgetChatFolders();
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

const erase = (...ids: ChatId[]) => call(chats.delete, { ids }, { context });
const undo = (offer = "") => call(chats.undoDelete, { offer }, { context });

/** What a live route says, as it says it, until the test is done. */
async function hears<T>(
  open: (signal: AbortSignal) => Promise<AsyncIterable<T>>,
) {
  const window = new AbortController();
  const heard: T[] = [];
  const live = await open(window.signal);
  const reading = (async () => {
    for await (const said of live) {
      heard.push(said);
    }
  })().catch(() => undefined);
  onTestFinished(async () => {
    window.abort();
    await reading;
  });
  return {
    closes: () => {
      window.abort();
    },
    heard,
  };
}

it("deletes several in one, with one Undo that restores them all, said to every window", async () => {
  const plums = await chatTitled("Plum jam");
  const figs = await chatTitled("Fig jam");
  const { heard } = await hears((signal) =>
    call(chats.live.deletions, undefined, { context, signal }),
  );

  const { deleted, failed, offer } = await erase(plums.id, figs.id);

  expect({ deleted, failed }).toEqual({
    deleted: [plums.id, figs.id],
    failed: [],
  });
  expect(chatIds()).toEqual([]);
  expect((await undo(offer)).failed).toEqual([]);
  expect(chatIds().toSorted()).toEqual([plums.id, figs.id].toSorted());
  await vi.waitFor(() => {
    expect(heard).toHaveLength(4);
  });
  expect(heard).toEqual(
    expect.arrayContaining([
      { by: "here", chat: plums.id, did: "deleted" },
      { by: "here", chat: figs.id, did: "deleted" },
      { chat: plums.id, did: "back" },
      { chat: figs.id, did: "back" },
    ]),
  );
});

it("removes the chats for good once the window showing the Undo no longer does, which then says it is over", async () => {
  const { id } = await chatTitled("Plum jam");
  const { offer = "" } = await erase(id);
  vi.useFakeTimers({ toFake: ["setTimeout"] });
  onTestFinished(() => {
    vi.useRealTimers();
  });
  const toast = await hears((signal) =>
    call(chats.live.undoOffer, { offer }, { context, signal }),
  );
  await vi.advanceTimersByTimeAsync(30_000);
  expect(toast.heard).toEqual([{ stands: true }]);
  await removalsTried();
  expect(await foldersHere()).toEqual([id]);

  toast.closes();
  await vi.advanceTimersByTimeAsync(3000);
  vi.useRealTimers();
  await removalsTried();

  expect(await foldersHere()).toEqual([]);
  await expect(undo(offer)).rejects.toThrow("can’t be undone");
});

it("deletes the rest where one could not be, and names it", async () => {
  const plums = await chatTitled("Plum jam");
  const figs = await chatTitled("Fig jam");
  const write = chatRecords().deleted.bind(chatRecords());
  vi.spyOn(chatRecords(), "deleted").mockImplementation((id, ...rest) =>
    id === figs.id
      ? Promise.reject(new Error("No space left on device"))
      : write(id, ...rest),
  );
  onTestFinished(() => {
    vi.restoreAllMocks();
  });

  expect(await erase(plums.id, figs.id)).toMatchObject({
    deleted: [plums.id],
    failed: [figs.id],
  });
  expect(chatIds()).toEqual([figs.id]);
  await expect(erase(figs.id)).rejects.toThrow("No space left on device");
});

it("takes a chat with nothing in it away at once, with no Undo and no word to the windows but that it is gone", async () => {
  const id = await chatFor();
  const { heard } = await hears((signal) =>
    call(chats.live.deletions, undefined, { context, signal }),
  );
  await call(chats.discard, { id, unsent: true }, { context });
  await removalsTried();
  expect(await foldersHere()).toEqual([]);
  await vi.waitFor(() => {
    expect(heard).toEqual([{ chat: id, did: "removed" }]);
  });
  expect(await readActions({ since: 0 })).toEqual([]);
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
  await purgeChat(path.join(dir.path, RECORDS, "devices"), id, read);
  await readPurgesAgain();
  await judgeChatAgain(id);
  expect(isChatDeleted(id)).toBe(false);

  await archiveChat(id);
  await readPurgesAgain();
  await judgeChatAgain(id);

  expect(isChatDeleted(id)).toBe(false);
  expect((await chatById(id))?.archived).toBe(true);
});

it("keeps in History, under the chat's title, that it was deleted and put back", async () => {
  const { id } = await chatTitled("Plum jam");
  const { offer } = await erase(id);
  await undo(offer);

  expect(
    (await readActions({ since: 0 })).filter(
      (action) => action.kind === "change",
    ),
  ).toMatchObject([
    { did: "trashed", id, name: "Plum jam" },
    { did: "put back", id, name: "Plum jam" },
  ]);
});
