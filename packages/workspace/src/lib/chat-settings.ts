import {
  AIGatewayModelURI,
  type ModelChoice,
} from "@instrument-org/ai-gateway/schemas";
import {
  type ModelRoute,
  readModelURI,
  routeModel,
} from "@instrument-org/ai-gateway/client";
import { CLAUDE_ACCOUNT_PROVIDER_CONFIG } from "@instrument-org/shared";
import { errAsync, ResultAsync } from "neverthrow";

import { type ChatId } from "../schemas/chat-id";
import { type Schedule } from "../schemas/schedule";
import { type DeviceId } from "../schemas/device-id";
import { ChatReads } from "./chat-reads";
import { ChatWrites } from "./chat-writes";
import { TypedError } from "./errors";
import { claudeAccountsRead } from "./model-access/model-list";
import { sessionOfChat } from "./record-folders";
import { chatRecords } from "./records/chat-records";
import { workspacePlaces } from "./workspace-places";
import { type ModelAccess } from "./model-access/model-access";

/**
 * The model a chat's sessions run on, its tasks' included: the one the
 * composer last sent with, from the `model` setting on the chat's own
 * session. Undefined for a chat nobody has sent a message in yet, and for a
 * URI this build cannot parse (a provider since renamed or removed), so the
 * chat opens on the default model rather than failing to open. One chosen on
 * another computer that nothing here reaches is this computer's default
 * instead, so the chat goes on here on what this computer has.
 */
export async function chatModelURI(
  models: ModelAccess,
  chatId: ChatId,
): Promise<AIGatewayModelURI.Type | undefined> {
  const read = await readChatModelURI(models, chatId);
  return read.isOk() ? read.value : undefined;
}

/**
 * The chat's model as `chatModelURI` reads it, but a chat whose session or
 * settings could not be read is that failure rather than no model, for a
 * reader that says which.
 */
export function readChatModelURI(
  models: ModelAccess,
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
  return ChatReads.settings({ chatId, sessionId }).andThen(({ model }) => {
    const parsed = AIGatewayModelURI.Schema.safeParse(model?.value);
    const uri = parsed.success ? parsed.data : undefined;
    return ResultAsync.fromSafePromise(
      uri === undefined || model?.device === workspacePlaces().deviceId
        ? Promise.resolve(uri)
        : isReachableHere(models, uri).then((isReachable) =>
            isReachable ? uri : defaultModelOr(models, uri),
          ),
    );
  });
}

/**
 * The model last chosen for the chat, on any computer, where `chatModelURI`
 * answers with this computer's default in its place: what a message sent to
 * another computer asks for.
 */
export async function chatModelURIElsewhere(
  models: ModelAccess,
  chatId: ChatId,
): Promise<AIGatewayModelURI.Type | undefined> {
  const sessionId = sessionOfChat(chatId);
  if (!sessionId) {
    return undefined;
  }
  const settings = await ChatReads.settings({ chatId, sessionId });
  const parsed = AIGatewayModelURI.Schema.safeParse(
    settings.isOk() ? settings.value.model?.value : undefined,
  );
  return parsed.success && parsed.data !== (await chatModelURI(models, chatId))
    ? parsed.data
    : undefined;
}

/**
 * The model of a chat whose schedule runs on this computer, and whether it
 * was chosen here: one chosen on another computer gives way to this
 * computer's default once nothing here runs it (`chatModelURI`), where one
 * chosen here stays and its runs stop. Nothing for a chat with no schedule,
 * one another computer runs, or one with no model.
 */
export async function scheduledModelHere(
  models: ModelAccess,
  chatId: ChatId,
): Promise<
  undefined | { isChosenHere: boolean; modelURI: AIGatewayModelURI.Type }
> {
  const sessionId = sessionOfChat(chatId);
  if (!sessionId) {
    return undefined;
  }
  const settings = await ChatReads.settings({ chatId, sessionId });
  const { deviceId } = workspacePlaces();
  if (settings.isErr() || settings.value.schedule?.value?.runsOn !== deviceId) {
    return undefined;
  }
  const modelURI = await chatModelURI(models, chatId);
  return (
    modelURI && {
      isChosenHere: settings.value.model?.device === deviceId,
      modelURI,
    }
  );
}

async function defaultModelOr(
  models: Pick<ModelAccess, "defaultModelURI">,
  uri: AIGatewayModelURI.Type,
): Promise<AIGatewayModelURI.Type> {
  return (await models.defaultModelURI?.()) ?? uri;
}

/**
 * Whether a connection of this computer runs the model, by the lists it has
 * cached. One of the model's kind with no list yet may turn out to, as may a
 * Claude account while main can't read Claude Code.
 */
async function isReachableHere(
  models: ModelAccess,
  uri: AIGatewayModelURI.Type,
): Promise<boolean> {
  const provider = readModelURI(uri)?.provider;
  if (
    provider === CLAUDE_ACCOUNT_PROVIDER_CONFIG.type &&
    !(await claudeAccountsRead(models))
  ) {
    return true;
  }
  return (
    models
      .getAIProviderConfigs()
      .some(
        ({ cacheIdentifier, type }) =>
          type === provider &&
          models.modelCache.read(cacheIdentifier) === undefined,
      ) || routeHere(models, uri).kind !== "none"
  );
}

/** How this computer reaches a model, by the lists it has cached. */
function routeHere(
  models: ModelAccess,
  uri: AIGatewayModelURI.Type,
): ModelRoute {
  const connections = models.getAIProviderConfigs();
  return routeModel({
    connections,
    models: connections.flatMap(
      ({ cacheIdentifier }) => models.modelCache.read(cacheIdentifier) ?? [],
    ),
    routes: models.modelRoutes?.read() ?? {},
    unavailable: models.modelRoutes?.unavailable(),
    uri,
  });
}

/**
 * The id of the connection the chat's model goes through on this computer,
 * or this computer's default model's for a chat with no model yet; none
 * where nothing here reaches that model.
 */
export async function chatConnectionId(
  models: ModelAccess,
  chatId: ChatId,
): Promise<string | undefined> {
  const uri =
    (await chatModelURI(models, chatId)) ?? (await models.defaultModelURI?.());
  if (uri === undefined) {
    return undefined;
  }
  const route = routeHere(models, uri);
  return route.kind === "none"
    ? undefined
    : readModelURI(route.uri)?.providerConfigId;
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
 * the chat's own session, whether the chat is archived, which runs none, and
 * the times it was before; nothing for a chat with none. Rejects when the
 * settings can't be read, which says nothing of whether there is one.
 */
export async function chatSchedule(chatId: ChatId): Promise<
  | {
      archived: boolean;
      archivedSpans: { from: Date; to: Date }[];
      at: Date;
      schedule: Schedule;
    }
  | undefined
> {
  const sessionId = sessionOfChat(chatId);
  if (!sessionId) {
    return undefined;
  }
  const settings = await ChatReads.settings({ chatId, sessionId });
  if (settings.isErr()) {
    throw settings.error;
  }
  const { archived, archivedSpans = [], schedule: setting } = settings.value;
  return setting?.value
    ? {
        archived: archived?.value === true,
        archivedSpans,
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
 * The computer the person picked on this one for the chat's messages, by
 * device id: `null` once they went back to this one, nothing before they
 * picked at all. A pick made on another device says nothing here.
 */
export async function chatComputer(
  chatId: ChatId,
): Promise<DeviceId | null | undefined> {
  const sessionId = sessionOfChat(chatId);
  if (!sessionId) {
    return undefined;
  }
  const settings = await ChatReads.settings({ chatId, sessionId });
  return settings.isOk()
    ? settings.value.computerBy?.[chatRecords().device]?.value
    : undefined;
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
