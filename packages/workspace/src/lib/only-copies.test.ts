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
import { workFoldersWithOnlyCopies } from "./only-copies";
import { workDir } from "./work-dir";
import { getWorkspaceConfig, setWorkspaceConfig } from "./workspace-config";

const dir = withTempDir("only-copies");
let chat: ChatId;

beforeEach(async () => {
  setWorkspaceConfig({
    ...getWorkspaceConfig(),
    workFoldersDir: AbsolutePathSchema.parse(path.join(dir.path, "work", "w")),
  });
  chat = await chatFor();
});

/** A file in the person's folder. */
async function theirs(name: string, text?: string): Promise<string> {
  return written(path.join(dir.path, "Recipes", name), text);
}

/** A file in the chat's work folder. */
async function working(name: string): Promise<string> {
  return written(path.join(workDir(chat), name));
}

async function written(file: string, text = "made"): Promise<string> {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, text);
  return file;
}

it("names the work folder of a chat whose reply, or a task's, handed over a file from it, among several", async () => {
  await working("out/prices.csv");
  await handOver(chat, ["./out/prices.csv"], {
    sessionId: await chatTaskFor(chat),
  });
  const other = await chatFor(StoreId.newSessionId());
  await written(path.join(workDir(other), "scratch.py"));

  expect(await workFoldersWithOnlyCopies([other, chat])).toEqual([
    workDir(chat),
  ]);
});

it("names one for a folder handed over from it", async () => {
  await working("site/index.html");
  await handOver(chat, ["site/"]);

  expect(await workFoldersWithOnlyCopies([chat])).toEqual([workDir(chat)]);
});

it("names one for a file handed over from the person's folder too, but changed since", async () => {
  await working("report.pdf");
  const earlier = await theirs("report.pdf", "made before");
  await handOver(chat, [earlier, "report.pdf"]);

  expect(await workFoldersWithOnlyCopies([chat])).toEqual([workDir(chat)]);
});

it("names none for scratch no reply handed over, a file gone since, a kept version, or one handed over from the person's folder too", async () => {
  await working("scratch.py");
  const version = await working("Versions/index.html/v1.html");
  await working("report.pdf");
  const theirReport = await theirs("report.pdf");
  const jam = await theirs("jam.pdf");
  await handOver(chat, ["gone.csv", version, "report.pdf", theirReport, jam]);

  expect(await workFoldersWithOnlyCopies([chat])).toEqual([]);
});
