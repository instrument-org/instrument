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
        from: "where they send mail (the Gmail or mail app they use), finding the address if the card names none",
        link: "the email's or draft's address",
      };
    }
    case "text": {
      return {
        from: `in ${via ?? "Messages"} on their computer, to the person the card names`,
      };
    }
    case "chat": {
      return {
        from: via
          ? `in ${via}, in its app or on its website`
          : "in the app where they talk with the person the card names",
        link: "the message's permalink",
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

/** What a button may leave undone or put off, said once whatever it is for. */
const NOTHING_PAST_IT =
  "nothing past it (a draft is saved unsent, or where a site saves none, left filled in its compose box in a tab the user can see, which counts as done; a later send the app can't hold goes to a chat you schedule for that time, with the message in what its run does)";

function cardOf({ card }: SessionMessageDataPart.MessageSendDataPart): string {
  return `${card.partId}:${card.fence}`;
}

/** Keeps the send on the card once a draft is saved. */
const OFFER_NEXT =
  ' When you saved a draft and nothing is set to send it, add `--next "Send now"`, the button the card then offers; a message sent or scheduled takes no --next.';

/**
 * How to go on from what an earlier press made. The draft is the person's to
 * change where it was saved, so it is what goes out, not the card's words.
 */
const GO_ON =
  "go on from that as it stands there now, with any change they made, and never make it again from the words here; if it is no longer there, ask before you use them";

/** What came of an earlier press on the card, where this one goes on from it. */
function madeBefore({
  done,
}: SessionMessageDataPart.MessageSendDataPart): string {
  return done === undefined
    ? ""
    : `you marked it "${done.as}"${done.link === undefined ? "" : `, ${done.link}`}`;
}

/** A message as its card showed it: who it goes to, then its words. */
function shownWords(data: SessionMessageDataPart.MessageSendDataPart): string {
  const head = [
    data.from === undefined ? undefined : `From: ${data.from}`,
    data.to === undefined ? undefined : `To: ${data.to}`,
    data.cc === undefined ? undefined : `Cc: ${data.cc}`,
    data.bcc === undefined ? undefined : `Bcc: ${data.bcc}`,
    data.via === undefined || data.kind === "email"
      ? undefined
      : `Via: ${data.via}`,
    data.subject === undefined ? undefined : `Subject: ${data.subject}`,
  ].filter((line) => line !== undefined);
  return [...head, "", data.body, ""].join("\n");
}

/**
 * The note on the message the person sent by pressing a button on a message
 * card in a reply: the button's words, each message it is for as the card
 * showed it, where that kind goes, and the command that marks a card once the
 * agent has done what the button says.
 */
export function messageActionModelNote({
  action,
  messages,
}: SessionMessageDataPart.MessageActionDataPart): string {
  const [data] = messages;
  if (data === undefined) {
    return "";
  }
  const what = data.called ?? WHAT[data.kind];
  const { from, link } = whereFrom(data);
  const unsure =
    data.kind === "email"
      ? "they have more than one address it could go from"
      : "more than one app or account could be where it goes";
  const ask = messages.every((each) => each.from !== undefined)
    ? ` It goes from the account "From" names and no other: if you can't use that one, ask which with \`${TOOL_NAMES.choose}\` before sending.`
    : ` If ${unsure} and the chat doesn't say which, ask which with \`${TOOL_NAMES.choose}\` before sending.`;
  const isSet = messages.length > 1;
  const mark = `${MESSAGE_COMMAND.name} done --card ${isSet ? "<its card>" : cardOf(data)} --as "<what came of it, such as Drafted or Sent>"`;
  const run =
    link === undefined
      ? `\`${mark}\``
      : `\`${mark} --link <${link}>\` (leave out --link when it has none)`;
  const goesOn = messages.some(({ done }) => done !== undefined);
  if (isSet) {
    return systemNote`
      The user pressed "${action}" on your card of ${messages.length} messages. Do what that button says for these, in this order, and ${NOTHING_PAST_IT}, with the words exactly as written, ${from}:
      ${messages
        .map((each) =>
          [
            `Card ${cardOf(each)}${each.done === undefined ? "" : ` (${madeBefore(each)})`}`,
            shownWords(each),
          ].join("\n"),
        )
        .join("\n")}
      ${goesOn ? `For a card you marked before, ${GO_ON}. ` : ""}As each is done, run ${run}.${OFFER_NEXT} Messages that went out as one thing, as a thread's do, take one run with every card, separated by commas. If you can't do one, say why and leave its card out.${ask}
    `;
  }
  return systemNote`
    The user pressed "${action}" on your ${what} card. Do what that button says and ${NOTHING_PAST_IT}, with the words exactly as written, ${from}:
    ${shownWords(data)}
    ${goesOn ? `Your earlier work on this card: ${madeBefore(data)}; ${GO_ON}. ` : ""}Once that is done, run ${run}.${OFFER_NEXT} If you can't do it, say why and don't run it.${ask}
  `;
}
