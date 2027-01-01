import { type ChatId } from "../../schemas/chat-id";
import { coversModel, type LimitedModels } from "../usage-limit-models";

/**
 * How long a usage limit with no reset time stands before a chat stops
 * showing it: the longest window a plan provider is known to use (a week).
 * ChatGPT's Subscription Sharing refusal names no reset, so without this a
 * chat it stopped would say so for good.
 */
export const UNTIMED_LIMIT_MS = 7 * 24 * 60 * 60 * 1000;

/** A spent usage window a chat's last turn stopped at. */
export interface UsageLimitStop {
  /** When the refusal came, in ms. */
  at: number;
  /** The models the limit covers, where it is not every one on the connection. */
  models?: LimitedModels;
  /** The connection that refused, by its provider config id. */
  providerConfigId?: string;
  /** When the provider said the limit resets, in ms. */
  resetsAt?: number;
}

/** When a reply last finished, by provider config id and then by model. */
export type AnsweredAt = Record<string, Record<string, number>>;

/**
 * When a reply last finished on each connection's models, across every chat
 * read in this process: an answer after a refusal, from a model its limit
 * covers, shows the limit is gone.
 */
const answeredOn = new Map<string, Map<string, number>>();

/** The chats last read as stopped at a limit, by the connection that refused. */
const limitedOn = new Map<ChatId, UsageLimitStop>();

/** Chats stopped at a limit an answer has shown is gone. */
const lifted = new Set<ChatId>();

/** Takes in a chat's answers and marks the chats they lift. */
export function noteAnswers(answeredAt: AnsweredAt): void {
  for (const [providerConfigId, byModel] of Object.entries(answeredAt)) {
    const known = answeredOn.get(providerConfigId) ?? new Map<string, number>();
    answeredOn.set(providerConfigId, known);
    for (const [modelId, at] of Object.entries(byModel)) {
      if (at <= (known.get(modelId) ?? 0)) {
        continue;
      }
      known.set(modelId, at);
      for (const [chatId, stop] of limitedOn) {
        if (
          stop.providerConfigId === providerConfigId &&
          isLiftedBy(stop, modelId, at)
        ) {
          lifted.add(chatId);
        }
      }
    }
  }
}

/** Whether an answer on the connection that refused shows its limit is gone. */
function isLiftedBy(stop: UsageLimitStop, modelId: string, at: number) {
  return at > stop.at && (!stop.models || coversModel(stop.models, modelId));
}

/**
 * Whether a usage limit still stands: not once the reset the provider named
 * has passed, nor once a model it covers has answered since, and with no
 * reset named, not past `UNTIMED_LIMIT_MS`.
 */
export function usageLimitStands(stop: UsageLimitStop, now: number): boolean {
  return usageLimitEndsAt(stop) > now && !answeredSince(stop);
}

/**
 * When a usage limit ends by time alone: the reset the provider named, or
 * with none named, `UNTIMED_LIMIT_MS` after the refusal.
 */
function usageLimitEndsAt(stop: UsageLimitStop): number {
  return stop.resetsAt ?? stop.at + UNTIMED_LIMIT_MS;
}

/** When the limit a chat was last read as stopped at ends by time alone. */
export function limitEndsAt(chatId: ChatId): number | undefined {
  const stop = limitedOn.get(chatId);
  return stop && usageLimitEndsAt(stop);
}

/**
 * Whether the connection that refused has answered since, in any chat, from
 * a model the limit covers.
 */
export function answeredSince(stop: UsageLimitStop): boolean {
  const byModel =
    stop.providerConfigId === undefined
      ? undefined
      : answeredOn.get(stop.providerConfigId);
  return [...(byModel ?? [])].some(([modelId, at]) =>
    isLiftedBy(stop, modelId, at),
  );
}

/** Records whether a chat's row was read as stopped at a limit, and on what. */
export function noteLimited(
  chatId: ChatId,
  stop: UsageLimitStop | undefined,
): void {
  if (stop) {
    limitedOn.set(chatId, stop);
  } else {
    limitedOn.delete(chatId);
  }
}

/**
 * The chats `among` the ids given that an answer elsewhere has lifted, to
 * read again. Leaves them for `takeLiftedChats`, so a reader other than the
 * live list can't use up the lift before the list's rows hear of it.
 */
export function liftedChats(among: readonly ChatId[]): ChatId[] {
  return [...lifted].filter((id) => among.includes(id));
}

/**
 * Every chat an answer elsewhere has lifted since this was last asked, for
 * the live list to read again.
 */
export function takeLiftedChats(): ChatId[] {
  const ids = [...lifted];
  lifted.clear();
  return ids;
}
