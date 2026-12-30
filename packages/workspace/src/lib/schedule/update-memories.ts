import { type AIGatewayModelURI } from "@instrument-org/ai-gateway/schemas";
import { holdsBackModels } from "@instrument-org/shared";
import { createHash } from "node:crypto";
import { encodeTime } from "ulid";

import { type ChatId, ChatIdSchema } from "../../schemas/chat-id";
import { type Schedule } from "../../schemas/schedule";
import { type SessionMessage } from "../../schemas/session/message";
import { StoreId } from "../../schemas/store-id";
import { ChatWrites } from "../chat-writes";
import { removeUnfinishedChat } from "../chat/branch-chat";
import { type Chat, listChats } from "../chat/chats";
import { initializeChat } from "../initialize-chat";
import { readJsonRecord } from "../json-record-file";
import {
  defaultModelChoice,
  isInstrumentModel,
} from "../model-access/default-model";
import { findModel } from "../model-access/find-model";
import { type ModelAccess } from "../model-access/model-access";
import { chatIds, chatIdTaken } from "../record-folders";
import { type SettingChange } from "../records/chat-records";
import { type RemovalServices } from "../remove-chat-folders";
import { report } from "../reporter";
import {
  settingsStore,
  UPDATE_MEMORIES_MADE,
} from "../settings/settings-store";
import { type Workspace } from "../workspace";
import { workspaceLayout } from "../workspace-layout";
import { workspacePlaces } from "../workspace-places";
import { temporal } from "./temporal";
import {
  UPDATE_MEMORIES_INSTRUCTIONS,
  UPDATE_MEMORIES_NAME,
  updateMemoriesChatId,
} from "./update-memories-chat";

/** How many chats the person has written in, and over how long, before the app makes the chat. */
const ENOUGH_CHATS = 20;
const LONG_ENOUGH_MS = 14 * 24 * 60 * 60 * 1000;

/**
 * What the ids of the chat's own session and its opening message are dated:
 * one fixed moment, so every computer makes the same ids, before any message
 * written in the chat.
 */
const IDS_DATED = Date.UTC(2026, 11, 1);

const WEEKDAYS = ["mo", "tu", "we", "th", "fr"] as const;

/** What making the chat asks of the app. */
type Services = RemovalServices & {
  models: ModelAccess;
  workspace: Workspace;
};

/**
 * Makes the Update memories chat once the person has written in enough chats
 * over long enough, and a new chat could reach its model now. It is made by
 * itself only once: turned off, stopped or deleted on any computer, it stays
 * so. Called as the person sends a message, never at launch.
 */
export async function makeUpdateMemoriesChatWhenReady(
  services: Services,
): Promise<ChatId | undefined> {
  if (chatIds().length < ENOUGH_CHATS || (await wasMade())) {
    return undefined;
  }
  if (!hasEnoughChats(await listChats(services.workspace))) {
    return undefined;
  }
  const modelURI = await newChatModel(services.models);
  return modelURI && (await makeUpdateMemoriesChat(services, modelURI));
}

/** Whether the chat was ever made: by its records, or by the synced settings once an older build removed them. */
async function wasMade(): Promise<boolean> {
  return (
    chatIdTaken(updateMemoriesChatId(1)) ||
    (await settingsStore()).get(UPDATE_MEMORIES_MADE) !== undefined
  );
}

function hasEnoughChats(chats: readonly Chat[]): boolean {
  return (
    chats.length >= ENOUGH_CHATS &&
    Math.max(...chats.map((chat) => chat.lastUserMessageAt)) -
      Math.min(...chats.map((chat) => chat.createdAt)) >=
      LONG_ENOUGH_MS
  );
}

/** The model a new chat starts on, where one can run now. */
async function newChatModel(
  models: ModelAccess,
): Promise<AIGatewayModelURI.Type | undefined> {
  const modelURI = await models.defaultModelURI?.();
  if (modelURI === undefined || !(await findModel(models, modelURI)).ok) {
    return undefined;
  }
  if (isInstrumentModel(modelURI) && models.accountState) {
    const account = models.accountState.lastRead();
    if (account === undefined || holdsBackModels(account)) {
      return undefined;
    }
  }
  return modelURI;
}

let making: Promise<ChatId> | undefined;

/**
 * Makes the workspace's next Update memories chat, on the model given: its
 * title, its schedule and the instructions as its first message, which starts
 * no turn. Asked while one is being made, it answers with that one.
 *
 * Two computers may each make it before either hears of the other's. Both
 * write the same chat, session and message, so what comes together is one
 * chat with one schedule, and anything the person did to it on either stands.
 */
function makeUpdateMemoriesChat(
  services: RemovalServices,
  modelURI: AIGatewayModelURI.Type,
): Promise<ChatId> {
  making ??= make(services, modelURI).finally(() => {
    making = undefined;
  });
  return making;
}

async function make(
  services: RemovalServices,
  modelURI: AIGatewayModelURI.Type,
): Promise<ChatId> {
  let nth = 1;
  while (chatIdTaken(updateMemoriesChatId(nth))) {
    nth += 1;
  }
  const chatId = ChatIdSchema.parse(updateMemoriesChatId(nth));
  const idFor = await fixedIds(chatId);
  const sessionId = StoreId.SessionSchema.parse(`ses_${idFor("session")}`);
  const made = await initializeChat({
    chatId,
    opening: UPDATE_MEMORIES_NAME,
    sessionId,
  });
  if (made.isErr()) {
    throw made.error;
  }
  try {
    const written = await ChatWrites.saveMessageWithParts(
      openingMessage(sessionId, idFor),
      chatId,
    );
    if (written.isErr()) {
      throw written.error;
    }
    const settings: SettingChange[] = [
      { field: "title", value: { auto: false, text: UPDATE_MEMORIES_NAME } },
      { field: "model", value: modelURI },
      { field: "choice", value: defaultModelChoice() ?? null },
      { field: "schedule", value: weeklySchedule() },
    ];
    for (const change of settings) {
      const set = await ChatWrites.setting(chatId, sessionId, change, {
        byApp: true,
      });
      if (set.isErr()) {
        throw set.error;
      }
    }
  } catch (error) {
    await removeUnfinishedChat(chatId, services).catch(report);
    throw error;
  }
  const store = await settingsStore();
  await store.apply([{ key: UPDATE_MEMORIES_MADE, t: "set", value: {} }]);
  return chatId;
}

/** The instructions as the chat's first message, which the app and not the person wrote. */
function openingMessage(
  sessionId: StoreId.Session,
  idFor: (what: string) => string,
): SessionMessage.UserWithParts {
  const createdAt = new Date();
  const messageId = StoreId.MessageSchema.parse(`msg_${idFor("message")}`);
  const part = (what: string) => ({
    createdAt,
    id: StoreId.PartSchema.parse(`prt_${idFor(what)}`),
    messageId,
    sessionId,
  });
  return {
    id: messageId,
    metadata: { createdAt, sessionId },
    parts: [
      {
        metadata: part("text"),
        text: UPDATE_MEMORIES_INSTRUCTIONS,
        type: "text",
      },
      { data: {}, metadata: part("opened-by-app"), type: "data-openedByApp" },
    ],
    role: "user",
  };
}

/**
 * Ids for a chat's records that every computer works out alike, and no other
 * workspace does.
 */
async function fixedIds(chatId: ChatId): Promise<(what: string) => string> {
  const { rootDir } = workspacePlaces();
  const identity = await readJsonRecord(workspaceLayout(rootDir).identityFile);
  const workspaceId = identity.kind === "read" ? identity.record.id : undefined;
  if (typeof workspaceId !== "string") {
    throw new Error("The workspace's own id could not be read");
  }
  return (what) =>
    encodeTime(IDS_DATED, 10) +
    [
      ...createHash("sha256")
        .update([workspaceId, chatId, what].join("\n"))
        .digest()
        .subarray(0, 16),
    ]
      .map((byte) => ULID_CHARACTERS[byte % ULID_CHARACTERS.length])
      .join("");
}

/** The characters a ULID is written in. */
const ULID_CHARACTERS = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/**
 * Once a week on this computer, first on the next weekday after today, at the
 * start of the hour it is now.
 */
function weeklySchedule(): Schedule {
  const T = temporal();
  const now = T.Instant.fromEpochMilliseconds(Date.now()).toZonedDateTimeISO(
    T.Now.timeZoneId(),
  );
  let day = now.toPlainDate().add({ days: 1 });
  while (day.dayOfWeek > WEEKDAYS.length) {
    day = day.add({ days: 1 });
  }
  return {
    instructions: UPDATE_MEMORIES_INSTRUCTIONS,
    name: UPDATE_MEMORIES_NAME,
    paused: false,
    rule: {
      recurrenceRules: [
        {
          byDay: [{ day: WEEKDAYS[day.dayOfWeek - 1] ?? "mo" }],
          frequency: "weekly",
        },
      ],
      start: day.toPlainDateTime({ hour: now.hour }).toString(),
      timeZone: now.timeZoneId,
    },
    runsOn: workspacePlaces().deviceId,
  };
}
