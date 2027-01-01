import fs from "node:fs/promises";
import path from "node:path";

import { listComputers } from "../../lib/computers";
import { localRecordsLayout } from "../../lib/local-records/local-layout";
import { chatDir } from "../../lib/record-folders";
import { ChatRecords, chatRecords } from "../../lib/records/chat-records";
import { DEVICE_B } from "../../lib/records/test-records";
import { workspacePlaces } from "../../lib/workspace-places";
import { type ChatId } from "../../schemas/chat-id";
import { SessionMessagePart } from "../../schemas/session/message-part";
import { StoreId } from "../../schemas/store-id";

/** The computer beside the one a test runs as, by its name. */
export const STUDIO = "Studio";

/**
 * Says how the other computer stands, `since` so many ms, as its files here
 * do; `launchedAt` is an hour ago unless given, and none for a build that
 * doesn't write it. `app` is the version of the app there.
 */
export async function studioIs(
  state: "asleep" | "awake" | "closed",
  {
    app = "test",
    form,
    launchedAt = new Date(Date.now() - 60 * 60 * 1000),
    models = [],
    sinceMs = 0,
  }: {
    app?: string;
    form?: "desktop" | "laptop";
    launchedAt?: Date | "unsaid";
    models?: object[];
    sinceMs?: number;
  } = {},
): Promise<void> {
  const { devicesDir } = localRecordsLayout(
    workspacePlaces().workspaceMachineDir,
  );
  const dir = path.join(devicesDir, DEVICE_B);
  await fs.mkdir(dir, { recursive: true });
  const now = new Date().toISOString();
  const files = {
    "device.json": {
      device: DEVICE_B,
      ...(form && { form }),
      format: 1,
      name: STUDIO,
      platform: "darwin",
      seenAt: now,
    },
    "models.json": { format: 1, models, writtenAt: now },
    "status.json": {
      app,
      busy: 0,
      format: 1,
      ...(launchedAt === "unsaid"
        ? {}
        : { launchedAt: launchedAt.toISOString() }),
      locked: false,
      power: "plugged-in",
      since: new Date(Date.now() - sinceMs).toISOString(),
      state,
      stopsTurns: true,
      takesTasks: true,
      takesTurns: true,
      writtenAt: now,
    },
  };
  for (const [name, file] of Object.entries(files)) {
    await fs.writeFile(path.join(dir, name), JSON.stringify(file));
  }
  const found = (await listComputers()).some(({ name }) => name === STUDIO);
  if (!found) {
    throw new Error("The other computer is not listed");
  }
}

/** Writes to a chat as the other computer does, in its own log, then takes that in here. */
export async function asStudio(
  chatId: ChatId,
  write: (records: ChatRecords) => Promise<void>,
): Promise<void> {
  const records = new ChatRecords({
    app: "test",
    device: DEVICE_B,
    dirOf: () => chatDir(chatId),
    fsync: false,
  });
  await records.catchUp(chatId);
  await write(records);
  await records.dispose();
  await chatRecords().catchUp(chatId);
}

/** A turn the other computer began in a session, its first step partway through `command`. */
export async function studioBegins(
  chatId: ChatId,
  sessionId: StoreId.Session,
  command: string,
): Promise<StoreId.Message> {
  const opener = StoreId.newMessageId();
  await asStudio(chatId, async (records) => {
    const createdAt = new Date();
    await records.appendMessage(chatId, {
      id: opener,
      metadata: { createdAt, sessionId },
      role: "user",
    });
    const step = StoreId.newMessageId();
    await records.appendMessage(chatId, {
      id: step,
      metadata: {
        createdAt,
        finishReason: "tool-calls",
        finishedAt: createdAt,
        modelId: "m",
        providerId: "p",
        sessionId,
      },
      role: "assistant",
    });
    await records.appendPart(
      chatId,
      SessionMessagePart.coerce({
        input: { command },
        metadata: {
          createdAt,
          id: StoreId.newPartId(),
          messageId: step,
          sessionId,
          startedAt: createdAt,
        },
        state: "input-available",
        toolCallId: "call-1",
        type: "tool-bash",
      }),
    );
  });
  return opener;
}

/** The other computer's turn ends with a reply. */
export async function studioFinishes(
  chatId: ChatId,
  sessionId: StoreId.Session,
): Promise<void> {
  await asStudio(chatId, async (records) => {
    const createdAt = new Date();
    await records.appendMessage(chatId, {
      id: StoreId.newMessageId(),
      metadata: {
        createdAt,
        finishReason: "stop",
        finishedAt: createdAt,
        modelId: "m",
        providerId: "p",
        sessionId,
      },
      role: "assistant",
    });
  });
}
