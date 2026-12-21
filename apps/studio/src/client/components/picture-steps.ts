import { createContext } from "react";

/**
 * The pictures a picture steps through: where it is among them, and the step
 * to the one before or after, missing at either end. A picture opened from a
 * chat steps through the chat's pictures (`useChatPictures`).
 */
export interface PictureSteps {
  at: number;
  count: number;
  next?: () => void;
  previous?: () => void;
}

/** The steps the picture drawn under it takes, where it is one of a set. */
export const PictureStepsContext = createContext<PictureSteps | null>(null);
