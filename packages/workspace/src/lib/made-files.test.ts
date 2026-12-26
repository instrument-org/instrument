import fs from "node:fs/promises";
import path from "node:path";
import { beforeEach, expect, it } from "vitest";

import { type ChatId } from "../schemas/chat-id";
import { AbsolutePathSchema } from "../schemas/paths";
import { StoreId } from "../schemas/store-id";
import { chatFor } from "../test/helpers/chat-record";
import { chatTaskFor } from "../test/helpers/chat-task";
import { handOver } from "../test/helpers/hand-over";
import { withTempDir } from "../test/helpers/temp-dir";
import { ChatWrites } from "./chat-writes";
import { madeFilesOf } from "./made-files";
import { sessionOfChat } from "./record-folders";
import { userMessage } from "./records/test-records";
import { workDir } from "./work-dir";
import { getWorkspaceConfig, setWorkspaceConfig } from "./workspace-config";

const dir = withTempDir("made-files");
let chat: ChatId;

beforeEach(async () => {
  setWorkspaceConfig({
    ...getWorkspaceConfig(),
    workFoldersDir: AbsolutePathSchema.parse(path.join(dir.path, "work", "w")),
  });
  chat = await chatFor();
});

/** A file of the person's, by its name in their folder. */
async function theirs(name: string, contents = "made"): Promise<string> {
  const file = path.join(dir.path, "Recipes", name);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, contents);
  return file;
}

/** A file in the chat's work folder. */
async function working(name: string, contents = "made"): Promise<string> {
  const file = path.join(workDir(chat), name);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, contents);
  return file;
}

async function found(chats: ChatId[] = [chat]) {
  return (await madeFilesOf(chats)).map(({ isInWorkFolder, name, size }) => ({
    isInWorkFolder,
    name,
    size,
  }));
}

it("finds what a chat's replies and its tasks' handed over: made in the person's folders, or only in the work folder", async () => {
  const jam = await theirs("jam.pdf");
  const labels = await theirs("labels.pdf");
  const task = await chatTaskFor(chat);
  await handOver(chat, [jam], { made: [jam] });
  await handOver(chat, [labels], { made: [labels], sessionId: task });
  await working("out/prices.csv", "one,two");
  await handOver(chat, ["./out/prices.csv"]);

  expect(await found()).toEqual([
    { isInWorkFolder: false, name: "jam.pdf", size: 4 },
    { isInWorkFolder: false, name: "labels.pdf", size: 4 },
    { isInWorkFolder: true, name: "prices.csv", size: 7 },
  ]);
});

it("leaves out a file that was there before, one no reply handed over, one the person sent, one gone, and one kept in both places", async () => {
  const before = await theirs("before.md");
  const script = await theirs("script.py");
  const sent = await theirs("sent.txt");
  const gone = path.join(dir.path, "Recipes", "gone.txt");
  await handOver(chat, [before, sent, gone], { made: [script, sent, gone] });
  await sendFile(sent);
  await working("report.pdf");
  const copied = await theirs("report.pdf");
  await handOver(chat, ["report.pdf", copied]);

  expect(await found()).toEqual([]);
});

it("offers a folder handed over from the work folder, and no copy a version is kept in", async () => {
  await working("site/index.html");
  const version = await working("Versions/index.html/v1.html");
  await handOver(chat, ["site/", version]);

  expect(await found()).toEqual([
    { isInWorkFolder: true, name: "site", size: undefined },
  ]);
});

it("answers for each of several chats", async () => {
  const jam = await theirs("jam.pdf");
  await handOver(chat, [jam], { made: [jam] });
  const other = await chatFor(StoreId.newSessionId());
  const plums = await theirs("plums.pdf");
  await handOver(other, [plums], { made: [plums] });

  const files = await madeFilesOf([chat, other]);

  expect(files.map((file) => [file.chat, file.name])).toEqual([
    [chat, "jam.pdf"],
    [other, "plums.pdf"],
  ]);
});

/** The person sending a file of theirs in the chat. */
async function sendFile(file: string): Promise<void> {
  const sessionId = sessionOfChat(chat);
  if (sessionId === undefined) {
    throw new Error("The chat has a session");
  }
  const createdAt = new Date();
  const messageId = StoreId.newMessageId();
  (
    await ChatWrites.saveMessage(
      userMessage(sessionId, messageId, createdAt),
      chat,
    )
  )._unsafeUnwrap();
  (
    await ChatWrites.savePart(
      {
        data: {
          files: [
            {
              filename: path.basename(file),
              filePath: AbsolutePathSchema.parse(file),
              mimeType: "text/plain",
              modifiedAt: 0,
              size: 4,
            },
          ],
        },
        metadata: {
          createdAt,
          id: StoreId.newPartId(),
          messageId,
          sessionId,
        },
        type: "data-attachments",
      },
      chat,
    )
  )._unsafeUnwrap();
}
