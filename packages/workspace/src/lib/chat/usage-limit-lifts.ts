import { type ChatId } from "../../schemas/chat-id";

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
  /** The connection that refused, by its provider config id. */
  providerConfigId?: string;
  /** When the provider said the limit resets, in ms. */
  resetsAt?: number;
}

/**
 * When a reply last finished on each connection, across every chat read in
 * this process: any answer on a connection after its refusal shows the
 * limit is gone.
 */
const answeredOn = new Map<string, number>();

/** The chats last read as stopped at a limit, by the connection that refused. */
const limitedOn = new Map<ChatId, UsageLimitStop>();

/** Chats stopped at a limit on a connection that has answered since. */
const lifted = new Set<ChatId>();

/** Takes in a chat's answers, by connection, and marks the chats they lift. */
export function noteAnswers(answeredAt: Record<string, number>): void {
  for (const [providerConfigId, at] of Object.entries(answeredAt)) {
    if (at <= (answeredOn.get(providerConfigId) ?? 0)) {
      continue;
    }
    answeredOn.set(providerConfigId, at);
    for (const [chatId, stop] of limitedOn) {
      if (stop.providerConfigId === providerConfigId && stop.at < at) {
        lifted.add(chatId);
      }
    }
  }
}

/**
 * Whether a usage limit still stands: not once the reset the provider named
 * has passed, nor once the same connection has answered since, and with no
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

/** Whether the connection that refused has answered since, in any chat. */
export function answeredSince(stop: UsageLimitStop): boolean {
  return (
    stop.providerConfigId !== undefined &&
    (answeredOn.get(stop.providerConfigId) ?? 0) > stop.at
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
