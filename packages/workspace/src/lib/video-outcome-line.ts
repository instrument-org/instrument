import { type SessionMessageDataPart } from "../schemas/session/message-data-part";

/** The chat's line for a video that finished in the background. */
export function videoOutcomeLine({
  model,
  status,
}: Pick<SessionMessageDataPart.VideoOutcome, "model" | "status">): string {
  return status === "made"
    ? `Made a video with ${model.name}`
    : "Couldn’t make the video";
}
