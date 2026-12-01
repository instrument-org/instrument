import { type SessionMessageDataPart } from "../../schemas/session/message-data-part";
import { MESSAGE_COMMAND } from "../commands/message-command";
import { systemNote } from "./system-note";

/**
 * The note on the message the person sent by pressing Send on an email card
 * in a reply: the email as the card showed it, to send as written from where
 * they send mail, and the command that marks the card sent once it has gone.
 */
export function messageSendModelNote(
  data: SessionMessageDataPart.MessageSendDataPart,
): string {
  const card = `${data.card.partId}:${data.card.fence}`;
  const head = [
    data.to === undefined ? undefined : `To: ${data.to}`,
    data.subject === undefined ? undefined : `Subject: ${data.subject}`,
  ].filter((line) => line !== undefined);
  return systemNote`
    The user pressed Send on your email card. Send it for them exactly as written, from where they send mail (the Gmail or mail app they use), finding the address if the card names none:
    ${[...head, "", data.body, ""].join("\n")}
    Once it has gone, run \`${MESSAGE_COMMAND.name} sent --card ${card} --link <the sent email's address>\` (leave out --link when it has none). If you can't send it, say why and don't run it.
  `;
}
