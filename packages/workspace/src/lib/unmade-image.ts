import { type SessionMessagePart } from "../schemas/session/message-part";
import { type StoreId } from "../schemas/store-id";

type ImagePart = Extract<
  SessionMessagePart.ToolPart,
  { state: "output-available"; type: "tool-generate_image" }
>;

/**
 * A picture the agent asked for and did not get, for want of an account
 * (`no-image-model`) or because Instrument refused it for the plan
 * (`refused`). The conversation draws a card for it with the way past.
 */
export type UnmadeImagePart = ImagePart & {
  output: Extract<ImagePart["output"], { state: "failure" }>;
};

export function isUnmadeImage(
  part: SessionMessagePart.Type,
): part is UnmadeImagePart {
  return (
    part.type === "tool-generate_image" &&
    part.state === "output-available" &&
    part.output.state === "failure" &&
    (part.output.errorType === "no-image-model" ||
      (part.output.errorType === "refused" &&
        part.output.refusal !== undefined))
  );
}

/** The dismissal that says the person answered Not now on a picture's card. */
export function imageOfferKey(partId: StoreId.Part): string {
  return `image-offer/${partId}`;
}
