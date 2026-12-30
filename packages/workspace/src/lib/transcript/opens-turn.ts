import { type SessionMessage } from "../../schemas/session/message";
import { type SessionMessagePart } from "../../schemas/session/message-part";
import { type TranscriptPart } from "./transcript-message";

/**
 * Whether a message opens a turn: the person wrote or sent something, or the
 * chat wrote to its task. A user message with none of that is a wake, the app
 * telling the agent what happened.
 */
export function opensTurn(message: {
  parts: readonly (SessionMessagePart.Type | TranscriptPart)[];
  role: SessionMessage.WithParts["role"];
}): boolean {
  if (message.role !== "user") {
    return false;
  }
  return message.parts.some((part) => {
    switch (part.type) {
      case "text": {
        return part.text.trim() !== "";
      }
      case "data-asks":
      case "data-fromChat": {
        return true;
      }
      case "data-attachments": {
        return (
          part.data.files.length > 0 || (part.data.folders?.length ?? 0) > 0
        );
      }
      default: {
        return false;
      }
    }
  });
}
