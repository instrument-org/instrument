import {
  AIGatewayModelURI,
  type ModelChoice,
} from "@instrument-org/ai-gateway/schemas";
import { errAsync, type ResultAsync } from "neverthrow";

import { type ChatId } from "../schemas/chat-id";
import { type Schedule } from "../schemas/schedule";
import { type DeviceId } from "../schemas/device-id";
import { ChatReads } from "./chat-reads";
import { ChatWrites } from "./chat-writes";
import { TypedError } from "./errors";
import { sessionOfChat } from "./record-folders";

/**
 * The model a chat's sessions run on, its tasks' included: the one the
 * composer last sent with, from the `model` setting on the chat's own
 * session. Undefined for a chat nobody has sent a message in yet, and for a
 * URI this build cannot parse (a provider since renamed or removed), so the
 * chat opens on the default model rather than failing to open.
 */
export async function chatModelURI(
  chatId: ChatId,
): Promise<AIGatewayModelURI.Type | undefined> {
  const read = await readChatModelURI(chatId);
  return read.isOk() ? read.value : undefined;
}

/**
 * The chat's model as `chatModelURI` reads it, but a chat whose session or
 * settings could not be read is that failure rather than no model, for a
 * reader that says which.
 */
export function readChatModelURI(
  chatId: ChatId,
): ResultAsync<
  AIGatewayModelURI.Type | undefined,
  TypedError.NotFound | TypedError.Parse | TypedError.Storage
> {
  const sessionId = sessionOfChat(chatId);
  if (!sessionId) {
    return errAsync(
      new TypedError.NotFound(`Chat ${chatId} has no session of its own`),
    );
  }
  return ChatReads.settings({ chatId, sessionId }).map((settings) => {
    const parsed = AIGatewayModelURI.Schema.safeParse(settings.model?.value);
    return parsed.success ? parsed.data : undefined;
  });
}

/** What the person chose for the chat's model, or nothing for its defaults. */
export async function chatModelChoice(
  chatId: ChatId,
): Promise<ModelChoice | undefined> {
  const sessionId = sessionOfChat(chatId);
  if (!sessionId) {
    return undefined;
  }
  const settings = await ChatReads.settings({ chatId, sessionId });
  return settings.isOk()
    ? (settings.value.choice?.value ?? undefined)
    : undefined;
}

/** Sets what the chat's sessions ask of its model, from their next request on. */
export function setChatModelChoice(
  chatId: ChatId,
  choice: ModelChoice | null,
): ResultAsync<void, TypedError.NotFound | TypedError.Storage> {
  const sessionId = sessionOfChat(chatId);
  if (!sessionId) {
    return errAsync(
      new TypedError.NotFound(`Chat ${chatId} has no session of its own`),
    );
  }
  return ChatWrites.setting(chatId, sessionId, {
    field: "choice",
    value: choice,
  });
}

/**
 * Picks the model the chat's sessions run on, in this device's settings
 * file. The same model again writes nothing.
 */
export function setChatModel(
  chatId: ChatId,
  modelURI: AIGatewayModelURI.Type,
): ResultAsync<void, TypedError.NotFound | TypedError.Storage> {
  const sessionId = sessionOfChat(chatId);
  if (!sessionId) {
    return errAsync(
      new TypedError.NotFound(`Chat ${chatId} has no session of its own`),
    );
  }
  return ChatWrites.setting(chatId, sessionId, {
    field: "model",
    value: modelURI,
  });
}

/**
 * The chat's schedule and when it was set, from the `schedule` setting on
 * the chat's own session, and whether the chat is archived, which runs none;
 * nothing for a chat with none. Rejects when the
 * settings can't be read, which says nothing of whether there is one.
 */
export async function chatSchedule(
  chatId: ChatId,
): Promise<{ archived: boolean; at: Date; schedule: Schedule } | undefined> {
  const sessionId = sessionOfChat(chatId);
  if (!sessionId) {
    return undefined;
  }
  const settings = await ChatReads.settings({ chatId, sessionId });
  if (settings.isErr()) {
    throw settings.error;
  }
  const { archived, schedule: setting } = settings.value;
  return setting?.value
    ? {
        archived: archived?.value === true,
        at: setting.at,
        schedule: setting.value,
      }
    : undefined;
}

/** Sets when the chat runs by itself, or takes its schedule off with `null`. */
export function setChatSchedule(
  chatId: ChatId,
  schedule: null | Schedule,
): ResultAsync<void, TypedError.NotFound | TypedError.Storage> {
  const sessionId = sessionOfChat(chatId);
  if (!sessionId) {
    return errAsync(
      new TypedError.NotFound(`Chat ${chatId} has no session of its own`),
    );
  }
  return ChatWrites.setting(chatId, sessionId, {
    field: "schedule",
    value: schedule,
  });
}

/**
 * The computer the person picked for the chat's messages, by device id:
 * `null` once they picked whichever computer the chat is open on, nothing
 * before they picked at all.
 */
export async function chatComputer(
  chatId: ChatId,
): Promise<DeviceId | null | undefined> {
  const sessionId = sessionOfChat(chatId);
  if (!sessionId) {
    return undefined;
  }
  const settings = await ChatReads.settings({ chatId, sessionId });
  return settings.isOk() ? settings.value.computer?.value : undefined;
}

/** Keeps the computer the person picked for the chat's messages. The same one again writes nothing. */
export function setChatComputer(
  chatId: ChatId,
  device: DeviceId | null,
): ResultAsync<void, TypedError.NotFound | TypedError.Storage> {
  const sessionId = sessionOfChat(chatId);
  if (!sessionId) {
    return errAsync(
      new TypedError.NotFound(`Chat ${chatId} has no session of its own`),
    );
  }
  return ChatWrites.setting(chatId, sessionId, {
    field: "computer",
    value: device,
  });
}
