import { type SessionMessageDataPart } from "../../schemas/session/message-data-part";
import { TOOL_NAMES } from "../../tools/name";
import { MESSAGE_COMMAND } from "../commands/message-command";
import { systemNote } from "./system-note";

type Kind = SessionMessageDataPart.MessageSendDataPart["kind"];

/** What the card is, as the note names it. */
const WHAT: Record<Kind, string> = {
  chat: "message",
  comment: "comment",
  email: "email",
  other: "draft",
  post: "post",
  text: "text",
};

/** Where each kind goes from, and what its link is; a text has none. */
function whereFrom(data: SessionMessageDataPart.MessageSendDataPart): {
  from: string;
  link?: string;
} {
  const via = data.via?.trim() || undefined;
  switch (data.kind) {
    case "email": {
      return {
        from: "from where they send mail (the Gmail or mail app they use), finding the address if the card names none",
        link: "the sent email's address",
      };
    }
    case "text": {
      return {
        from: `from ${via ?? "Messages"} on their computer, to the person the card names`,
      };
    }
    case "chat": {
      return {
        from: via
          ? `in ${via}, in its app or on its website`
          : "in the app where they talk with the person the card names",
        link: "the sent message's permalink",
      };
    }
    case "post":
    case "comment": {
      return {
        from: via
          ? `on ${via}, where the card says it goes`
          : "where the card says it goes",
        link: `the ${WHAT[data.kind]}'s address`,
      };
    }
    case "other": {
      return {
        from: via
          ? `into ${via}, where the card says it goes`
          : "where the card says it goes",
        link: "the address of the page it went on",
      };
    }
  }
}

/**
 * The note on the message the person sent by pressing Send on a message card
 * in a reply: the message as the card showed it, to send as written from
 * where that kind goes, and the command that marks the card sent once it has.
 */
export function messageSendModelNote(
  data: SessionMessageDataPart.MessageSendDataPart,
): string {
  const card = `${data.card.partId}:${data.card.fence}`;
  const what = WHAT[data.kind];
  const { from, link } = whereFrom(data);
  const head = [
    data.to === undefined ? undefined : `To: ${data.to}`,
    data.cc === undefined ? undefined : `Cc: ${data.cc}`,
    data.bcc === undefined ? undefined : `Bcc: ${data.bcc}`,
    data.via === undefined || data.kind === "email"
      ? undefined
      : `Via: ${data.via}`,
    data.subject === undefined ? undefined : `Subject: ${data.subject}`,
  ].filter((line) => line !== undefined);
  const ask =
    data.kind === "email"
      ? ""
      : ` If you can't tell where it goes, ask with \`${TOOL_NAMES.choose}\` before sending.`;
  const mark =
    link === undefined
      ? `\`${MESSAGE_COMMAND.name} sent --card ${card}\``
      : `\`${MESSAGE_COMMAND.name} sent --card ${card} --link <${link}>\` (leave out --link when it has none)`;
  return systemNote`
    The user pressed Send on your ${what} card. Send it for them exactly as written, ${from}:
    ${[...head, "", data.body, ""].join("\n")}
    Once it has gone, run ${mark}. If you can't send it, say why and don't run it.${ask}
  `;
}
