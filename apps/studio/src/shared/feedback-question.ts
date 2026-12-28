import { APP_NAME } from "@instrument-org/shared";

/**
 * The question the app asks at the sidebar's foot and what follows it. Each
 * answer goes to the reports service under its id here, which is how answers
 * are counted: a new wording that means something else takes a new id.
 */

export const FEEDBACK_QUESTION = `How would you feel if you could no longer use ${APP_NAME}?`;

/** The answers to the question, always in this order, since they are a scale. */
export const FEEDBACK_ANSWERS = [
  { followUp: "miss", id: "very-disappointed", label: "Very disappointed" },
  {
    followUp: "better",
    id: "somewhat-disappointed",
    label: "Somewhat disappointed",
  },
  { followUp: "better", id: "not-disappointed", label: "Not disappointed" },
] as const;
export type FeedbackAnswer = (typeof FEEDBACK_ANSWERS)[number];

/** What is asked after an answer, by its `followUp`. */
export const FEEDBACK_FOLLOW_UPS = {
  better: `What would make ${APP_NAME} better?`,
  miss: "What would you miss most?",
} as const;
export type FeedbackFollowUp = keyof typeof FEEDBACK_FOLLOW_UPS;

/** What someone can pick as missing most, shown in a different order each time. */
export const MISSED_PARTS = [
  { id: "chats", label: "Chats" },
  { id: "browser", label: "The browser" },
  { id: "files", label: "Working with files" },
  { id: "apps", label: "Connected apps" },
] as const;
export type MissedPart = (typeof MISSED_PARTS)[number];

/** The id a follow-up written in the person's own words is counted under. */
export const WRITTEN_FOLLOW_UP_IDS = {
  better: "better",
  miss: "something-else",
} as const satisfies Record<FeedbackFollowUp, string>;
