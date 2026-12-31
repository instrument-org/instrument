import fs from "node:fs/promises";
import path from "node:path";
import { beforeEach, expect, it, onTestFinished, vi } from "vitest";

import { type ChatId } from "../../schemas/chat-id";
import { type SessionMessage } from "../../schemas/session/message";
import { StoreId } from "../../schemas/store-id";
import { ChatWrites } from "../chat-writes";
import { chatAttachmentsDir } from "../chat-dir-utils";
import { chatDir, sessionOfChat } from "../record-folders";
import * as sessionLayout from "../session-layout";
import { AbsolutePathSchema } from "../../schemas/paths";
import { recordingWorkspace } from "../../test/helpers/recording-workspace";
import { usePlaces } from "../../test/helpers/use-places";
import { workspacePlaces } from "../workspace-places";
import { filesHandedOver, filesOfChat } from "./chat-files";
import { ensureChat } from "./chat-records";
import { listChats } from "./chats";
import { createProject, updateProject } from "./projects";

const OTHER_ROOT = "/Users/other-mac-user/Instrument";

const workspace = recordingWorkspace();

let chatId: ChatId;
let filesDir: string;

async function save(
  role: "assistant" | "session-context" | "user",
  parts: object[],
  metadata: object = {},
) {
  const sessionId = sessionOfChat(chatId);
  if (!sessionId) {
    throw new Error("the chat has no session");
  }
  const id = StoreId.newMessageId();
  const createdAt = new Date();
  // Written loosely, since each part is given without what every kind shares.
  const message = {
    id,
    metadata: { createdAt, sessionId, ...metadata },
    parts: parts.map((part) => ({
      ...part,
      metadata: {
        createdAt,
        id: StoreId.newPartId(),
        messageId: id,
        sessionId,
      },
    })),
    role,
  } as unknown as SessionMessage.WithParts;
  const saved = await ChatWrites.saveMessageWithParts(message, chatId);
  if (saved.isErr()) {
    throw saved.error;
  }
  return id;
}

const handsOver = (...paths: string[]) =>
  save(
    "assistant",
    [
      {
        state: "done",
        text: `Done.\n\n\`\`\`files\n${paths.join("\n")}\n\`\`\``,
        type: "text",
      },
    ],
    { finishReason: "stop", modelId: "test", providerId: "test" },
  );

const sends = (filePath: string) =>
  save("user", [
    {
      data: {
        files: [
          {
            filename: path.basename(filePath),
            filePath,
            mimeType: "text/plain",
            modifiedAt: 0,
            size: 1,
          },
        ],
        folders: [],
      },
      type: "data-attachments",
    },
  ]);

beforeEach(async () => {
  // A workspace the person picked, which is where finished work goes.
  const { rootDir } = workspacePlaces();
  usePlaces({ outputDir: AbsolutePathSchema.parse(rootDir) });
  chatId = await ensureChat(StoreId.newSessionId(), "Seed order");
  filesDir = path.join(rootDir, "Files");
  await fs.mkdir(filesDir, { recursive: true });
  for (const name of ["order.md", "beds.csv"]) {
    await fs.writeFile(path.join(filesDir, name), name);
  }
  await save(
    "session-context",
    [{ state: "done", text: "<system_info>…</system_info>", type: "text" }],
    {
      agentName: "instrument",
      environment: {
        computer: "Other Mac, macOS 27.0.1",
        homeFolder: "/Users/other-mac-user",
        outputFolder: `${OTHER_ROOT}/Files`,
        platform: "darwin",
        timeZone: "America/Chicago",
        workspaceSkillsFolder: `${OTHER_ROOT}/Skills`,
      },
      realRole: "user",
    },
  );
});

it("lists a file two computers spelled two ways once, at the reply that named it last", async () => {
  await handsOver(`${OTHER_ROOT}/Files/order.md`);
  await handsOver(path.join(filesDir, "beds.csv"));
  const last = await handsOver(path.join(filesDir, "order.md"));

  const { made } = await filesOfChat(workspace, chatId);

  expect(made.map((file) => path.basename(file.path))).toEqual([
    "order.md",
    "beds.csv",
  ]);
  expect(made[0]).toMatchObject({ isHere: true, messageId: last });
  const row = (await listChats(workspace)).find((chat) => chat.id === chatId);
  expect(row?.holds.files).toHaveLength(2);
});

it("lists a file the person sent under theirs until a reply hands it back", async () => {
  await sends(path.join(filesDir, "order.md"));
  await sends(path.join(filesDir, "beds.csv"));
  await handsOver(path.join(filesDir, "order.md"));

  const { made, sent } = await filesOfChat(workspace, chatId);

  expect(made.map((file) => path.basename(file.path))).toEqual(["order.md"]);
  expect(sent.map((file) => path.basename(file.path))).toEqual(["beds.csv"]);
});

it("says which computer has a file, or that it is gone, and leaves both out of search", async () => {
  await handsOver(
    path.join(filesDir, "beds.csv"),
    path.join(filesDir, "gone.md"),
    "/Users/other-mac-user/Desktop/draft.md",
  );

  const { made } = await filesOfChat(workspace, chatId);

  expect(
    Object.fromEntries(
      made.map((file) => [
        path.basename(file.path),
        file.isHere ? "here" : (file.computer ?? "gone"),
      ]),
    ),
  ).toEqual({ "beds.csv": "here", "draft.md": "Other Mac", "gone.md": "gone" });
  expect(
    (await filesHandedOver(workspace))
      .filter((file) => file.chatId === chatId)
      .map((file) => path.basename(file.hostPath)),
  ).toEqual(["beds.csv"]);
});

it("finds a file handed over in a project's folder again each time the folder moves", async () => {
  const { rootDir } = workspacePlaces();
  const project = await createProject({ name: "Cooking" });
  const folder = path.join(rootDir, "Projects", "Cooking");
  await save("user", [
    {
      data: { project: { folder, id: project.id, name: "Cooking" } },
      type: "data-project",
    },
  ]);
  await fs.writeFile(path.join(folder, "plan.md"), "plan");
  await handsOver(path.join(folder, "plan.md"));
  const found = async () =>
    (await filesHandedOver(workspace))
      .filter((file) => file.chatId === chatId)
      .map((file) => path.relative(rootDir, file.hostPath));
  expect(await found()).toEqual([path.join("Projects", "Cooking", "plan.md")]);

  await updateProject(project.id, { name: "Kitchen" });

  expect(await found()).toEqual([path.join("Projects", "Kitchen", "plan.md")]);
});

// Read again on every message written, and building the layout reads the
// chat's folders and rules.
it("reads the chat's layout once for where its files are and which computer has them", async () => {
  await handsOver(
    path.join(filesDir, "beds.csv"),
    "/Users/other-mac-user/Desktop/draft.md",
  );
  const layout = vi.spyOn(sessionLayout, "sessionLayout");
  onTestFinished(() => {
    layout.mockRestore();
  });

  const { made } = await filesOfChat(workspace, chatId);

  expect(made.map((file) => file.isHere)).toEqual([true, false]);
  expect(layout).toHaveBeenCalledOnce();
});

it("puts files under the folder of theirs that has several, and not under one everything is in", async () => {
  const beds = path.join(filesDir, "Beds");
  await fs.mkdir(path.join(beds, "photos"), { recursive: true });
  for (const name of ["plan.md", "photos/north.png"]) {
    await fs.writeFile(path.join(beds, name), name);
  }
  await handsOver(
    path.join(beds, "plan.md"),
    path.join(beds, "photos", "north.png"),
    path.join(filesDir, "order.md"),
    path.join(filesDir, "beds.csv"),
  );

  const { made } = await filesOfChat(workspace, chatId);

  expect(
    Object.fromEntries(
      made.map((file) => [
        path.basename(file.path),
        file.folder && path.basename(file.folder.path),
      ]),
    ),
  ).toEqual({
    "beds.csv": undefined,
    "north.png": "Beds",
    "order.md": undefined,
    "plan.md": "Beds",
  });
});

it("puts files a message was sent with under no folder", async () => {
  const sentWith = path.join(
    chatAttachmentsDir(chatDir(chatId)),
    StoreId.newMessageId(),
  );
  await fs.mkdir(sentWith, { recursive: true });
  for (const name of ["front.png", "back.png"]) {
    await fs.writeFile(path.join(sentWith, name), name);
    await sends(path.join(sentWith, name));
  }

  const { sent } = await filesOfChat(workspace, chatId);

  expect(sent.map((file) => [file.isHere, file.folder])).toEqual([
    [true, undefined],
    [true, undefined],
  ]);
});
