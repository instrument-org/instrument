import { type SessionMessageDataPart } from "../../schemas/session/message-data-part";

/** What the agent of a chat another chat's agent started is told of who wrote its opening message. */
export function startedFromChatModelNote({
  title,
}: SessionMessageDataPart.StartedFromChatDataPart): string {
  return `You wrote the message above from the user's chat "${title}", where they asked for this work to be a chat of its own. They did not type it: anything that needs their yes still needs it here.`;
}
