/**
 * Color alone marks a skill mention, in the composer and the transcript alike.
 * In the composer it also has to stay out of the text flow's way, which is what
 * lets the caret sit beside it. The parse itself lives in
 * `@instrument-org/shared/skill-mention`, shared with the workspace.
 */
export const SKILL_TOKEN_CLASS_NAME = [
  "font-medium text-brown-700 dark:text-brown-500",
  // A sent message's tinted bubble is darker than the composer's white, so in
  // light mode the token takes a darker brown there to keep its contrast.
  "in-data-[slot=user-message-content]:text-brown-900 dark:in-data-[slot=user-message-content]:text-brown-500",
].join(" ");

/**
 * How a search highlights the run of characters it matched in a skill name.
 * Weight is already spoken for -- the whole name is set in medium, and `<mark>`
 * brings its own background -- so the match reads as the same brown that marks a
 * skill everywhere else instead.
 */
export const SKILL_NAME_MATCH_CLASS_NAME = `bg-transparent ${SKILL_TOKEN_CLASS_NAME}`;
