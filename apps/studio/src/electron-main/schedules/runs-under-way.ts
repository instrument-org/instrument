import { type ChatId } from "@instrument-org/workspace/electron";

/**
 * The chats with a scheduled run under way on this computer, as the
 * scheduler answers once it has started; none before. Its own module, so
 * what asks (a page a run opens) needn't load the scheduler's.
 */
let underWay: (chatId: ChatId) => boolean = () => false;

export function answerRunsUnderWay(answer: (chatId: ChatId) => boolean) {
  underWay = answer;
}

/** Whether a scheduled run of the chat is under way on this computer. */
export function isScheduledRunUnderWay(chatId: ChatId): boolean {
  return underWay(chatId);
}
