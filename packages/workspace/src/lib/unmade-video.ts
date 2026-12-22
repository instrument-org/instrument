import { type SessionMessagePart } from "../schemas/session/message-part";
import { type StoreId } from "../schemas/store-id";

type VideoPart = Extract<
  SessionMessagePart.ToolPart,
  { state: "output-available"; type: "tool-generate_video" }
>;

/**
 * A video the agent was asked for and could not ask a provider for, since
 * nothing connected makes them. The conversation draws a card for it that
 * offers a sign-in.
 */
export type UnmadeVideoPart = VideoPart & {
  output: Extract<VideoPart["output"], { state: "failure" }>;
};

export function isUnmadeVideo(
  part: SessionMessagePart.Type,
): part is UnmadeVideoPart {
  return (
    part.type === "tool-generate_video" &&
    part.state === "output-available" &&
    part.output.state === "failure" &&
    part.output.errorType === "no-video-model"
  );
}

/** The dismissal that says the person answered Not now on a video's card. */
export function videoOfferKey(partId: StoreId.Part): string {
  return `video-offer/${partId}`;
}
