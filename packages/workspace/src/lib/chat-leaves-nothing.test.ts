import fs from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";

import { ChatIdSchema } from "../schemas/chat-id";
import { AbsolutePathSchema, WorkspaceDirSchema } from "../schemas/paths";
import { StoreId } from "../schemas/store-id";
import { chatFor } from "../test/helpers/chat-record";
import { chatTaskFor } from "../test/helpers/chat-task";
import { copierHere } from "../test/helpers/copier-here";
import { fakeWorkspaceRef } from "../test/helpers/fake-workspace-ref";
import { withTempDir } from "../test/helpers/temp-dir";
import { writeMessage } from "../test/helpers/told-history";
import { grantFolder } from "./chat/grants";
import { listChats, renameChat } from "./chat/chats";
import { CHAT_FOLDER_NAMES } from "../constants";
import { chatStopped, deleteChat } from "./delete-chat";
import { installedRecordsCopier } from "./local-records/held-copies";
import { chatDir, forgetChatFolders, loadChatIndex } from "./record-folders";
import { chatRecords } from "./records/chat-records";
import {
  removalsTried,
  removeForGood,
  stopRemovals,
} from "./remove-deleted-chats";
import { closeHeldStores } from "./synced-store/held-stores";
import { workDir } from "./work-dir";
import { setWorkspaceActorRef } from "./workspace-actor-ref";
import { closeWorkspaceDb } from "./workspace-db";
import { getWorkspaceConfig, setWorkspaceConfig } from "./workspace-config";

/**
 * A word that is in all a chat has and nowhere else, looked for after the
 * chat was deleted in every byte the app keeps: the workspace folder, the
 * machine folder with its local copy and `workspace.db`, and the work
 * folders.
 */
const WORD = "zwetschgendatschi";

const dir = withTempDir("chat-leaves-nothing");
let endCopier: () => void;

beforeEach(async () => {
  const inDir = (...names: string[]) =>
    AbsolutePathSchema.parse(path.join(dir.path, ...names));
  setWorkspaceConfig({
    ...getWorkspaceConfig(),
    chatsDir: inDir("machine", "records", "chats"),
    deviceId: chatRecords().device,
    rootDir: WorkspaceDirSchema.parse(inDir("workspace")),
    workFoldersDir: inDir("work", "w"),
    workspaceDbFile: inDir("machine", "workspace.db"),
    workspaceMachineDir: inDir("machine"),
  });
  await fs.mkdir(inDir("workspace"));
  setWorkspaceActorRef(fakeWorkspaceRef());
  forgetChatFolders();
  endCopier = copierHere();
  await loadChatIndex();
});

afterEach(async () => {
  stopRemovals();
  endCopier();
  await closeHeldStores();
  closeWorkspaceDb();
  forgetChatFolders();
});

/** Every file and folder that has the word in its name or its bytes. */
async function whereTheWordIs(): Promise<string[]> {
  const entries = await fs.readdir(dir.path, {
    recursive: true,
    withFileTypes: true,
  });
  const found: string[] = [];
  for (const entry of entries) {
    const file = path.join(entry.parentPath, entry.name);
    if (
      entry.name.includes(WORD) ||
      (entry.isFile() && (await fs.readFile(file)).includes(WORD))
    ) {
      found.push(path.relative(dir.path, file).replaceAll(path.sep, "/"));
    }
  }
  return found.toSorted();
}

it("is nowhere the app keeps things once it was deleted", async () => {
  const session = StoreId.newSessionId();
  const chat = await chatFor(
    session,
    ChatIdSchema.parse(`2026-12-05-${WORD}-7k3q`),
  );
  await renameChat(chat, `Bake the ${WORD}`);
  await writeMessage(chat, session, "user", [
    { text: `How long does a ${WORD} bake?`, type: "text" },
  ]);
  await writeMessage(chat, session, "assistant", [
    { text: `A ${WORD} bakes for 45 minutes.`, type: "text" },
  ]);
  await chatTaskFor(chat, { title: `Buy plums for the ${WORD}` });
  await grantFolder({
    chatId: chat,
    path: AbsolutePathSchema.parse(path.join(dir.path, WORD)),
    source: "card",
  });
  for (const folder of [
    path.join(chatDir(chat), CHAT_FOLDER_NAMES.attachments),
    workDir(chat),
  ]) {
    await fs.mkdir(folder, { recursive: true });
    await fs.writeFile(path.join(folder, "recipe.txt"), WORD);
  }
  // Listed, so what the lists show of it is in the index.
  await listChats();
  await installedRecordsCopier()?.settled();
  const places = new Set(
    (await whereTheWordIs()).map((file) =>
      file.split("/").slice(0, 3).join("/"),
    ),
  );
  expect([...places]).toMatchInlineSnapshot(`
    [
      "machine/permissions.json",
      "machine/records/chats",
      "machine/workspace.db-wal",
      "work/w/2026-12-05-zwetschgendatschi-7k3q",
      "workspace/.instrument/chats",
    ]
  `);

  (
    await deleteChat({
      id: chat,
      workspaceConfig: getWorkspaceConfig(),
      workspaceRef: fakeWorkspaceRef(),
    })
  )._unsafeUnwrap();
  await chatStopped(chat);
  removeForGood(chat);
  await removalsTried();

  // What the person did in the app, which is History's (`action-log.md`):
  // here, the folder they allowed the chat, by its title.
  expect(
    (await whereTheWordIs()).filter(
      (file) => !file.startsWith("machine/actions/"),
    ),
  ).toEqual([]);
});
