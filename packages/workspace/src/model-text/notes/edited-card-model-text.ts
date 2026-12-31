import { type SessionMessageDataPart } from "../../schemas/session/message-data-part";
import { systemNote } from "./system-note";

type EditedMessage = SessionMessageDataPart.EditedMessage;

/** What each kind of card is, as the note names it. */
const CARD_KIND: Record<EditedMessage["kind"], string> = {
  chat: "message",
  comment: "comment",
  email: "email",
  other: "draft",
  post: "post",
  prompt: "prompt",
  text: "text",
};

/**
 * Tells the agent how a message card of its reads now that the person edited
 * it in place or put it back. With a button they pressed on it still to do
 * (`pressed`), these are the words to do it with: the press's own note, earlier
 * in the chat, has the words from before.
 */
export function editedCardModelNote({
  edited,
  isRevert,
  pressed,
}: {
  edited: EditedMessage;
  isRevert: boolean;
  pressed?: string | undefined;
}): string {
  const card = `your ${CARD_KIND[edited.kind]} card (${edited.card.partId}:${edited.card.fence})`;
  const lines = [
    edited.from === undefined ? undefined : `From: ${edited.from}`,
    edited.to === undefined ? undefined : `To: ${edited.to}`,
    edited.cc === undefined ? undefined : `Cc: ${edited.cc}`,
    edited.bcc === undefined ? undefined : `Bcc: ${edited.bcc}`,
    edited.subject === undefined ? undefined : `Subject: ${edited.subject}`,
  ].filter((line) => line !== undefined);
  const now = [...lines, "", edited.body, ""].join("\n");
  if (pressed !== undefined) {
    return systemNote`
      The user ${isRevert ? `put ${card} back as you first wrote it` : `edited ${card} in place`} after pressing "${pressed}" on it. It now reads:
      ${now}
      These words replace the ones from the press: do what that button says with these, exactly as written. If the earlier words already went out, tell the user.
    `;
  }
  if (isRevert) {
    return systemNote`
      The user put ${card} back as you first wrote it, dropping their edits, and hasn't sent it. It now reads:
      ${now}
      Go by this version.
    `;
  }
  return systemNote`
    The user edited ${card} in place and hasn't sent it. It now reads:
    ${now}
    Revise from this version and keep their changes.
  `;
}
