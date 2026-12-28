import { type SessionMessage } from "../../schemas/session/message";
import { joinedMidTurn } from "./mid-turn";
import { isQuietTaskNote, isStopNote } from "./wake-event";

/**
 * Whether a message started a turn of the chat's own: one the user sent, or
 * a wake's. One that joined a turn already under way started none, and nor
 * did a note a stop left, which wakes nothing: a task's, or a page's that
 * the person took over or closed. Nor did a task's finish while others in
 * its box work on, or its turn's end on a folder card. Nor did the note a
 * branch is copied with, which ends the copy.
 */
export function startsTurn(message: SessionMessage.WithParts): boolean {
  return (
    message.role === "user" &&
    !isStopNote(message) &&
    !isQuietTaskNote(message) &&
    !joinedMidTurn(message) &&
    !message.parts.some(
      (part) =>
        part.type === "data-branchedFrom" ||
        (part.type === "data-pageTakeover" &&
          (part.data.stage === "taken" || part.data.stage === "closed")),
    )
  );
}
