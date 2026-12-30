import { type SessionMessageDataPart } from "../../schemas/session/message-data-part";
import { TOOL_NAMES } from "../../tools/name";
import { WINDOW_COMMAND } from "../commands/window-command";
import { systemNote } from "./system-note";

/**
 * The note on a message the person sent instead of answering a card, which
 * took the card down: what it was, and what puts it up again.
 */
export function closedCardsModelNote({
  cards,
}: SessionMessageDataPart.ClosedCardsDataPart): string {
  const lines = cards.map((card) => `- ${closedCard(card)}`);
  return systemNote`
    The user sent this instead of answering your card, which took the card down, so they have no button to press now:
    ${lines.join("\n")}
    Answer their message. Then, if the work still needs them there, put the card up again before your turn ends, rather than pointing them to the one that is gone. If they settled it or moved on, leave it down.
  `;
}

function closedCard({
  for: what,
  target,
  title,
}: SessionMessageDataPart.ClosedCardsDataPart["cards"][number]): string {
  switch (what) {
    case "page": {
      return `${title ? `"${title}", on` : "The one on"} tab ${target}. \`${WINDOW_COMMAND.name} wait ${target}\` puts it up again.`;
    }
    case "files": {
      return `The one asking them to choose ${target}. ${TOOL_NAMES.pickFiles} puts it up again.`;
    }
    case "folder": {
      return `The one asking for ${target}. Running what needed it asks again.`;
    }
    case "app": {
      return `The one asking to use ${target}. Running what needed it asks again.`;
    }
    case "location": {
      return "The one asking for their approximate location. Running what needed it asks again.";
    }
  }
}
