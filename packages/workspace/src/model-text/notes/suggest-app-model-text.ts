import { TOOL_NAMES } from "../../tools/name";
import { APP_NAME } from "@instrument-org/shared";

/** What the chat is told of an app it connected that the directory doesn't list. */
export function suggestAppLine({ name, slug }: { name: string; slug: string }) {
  return `${name} isn't in the ${APP_NAME} app directory. Once everything the user asked for is done, call ${TOOL_NAMES.offerFeedback} once, just before your last words, with "${slug}" in \`apps\` beside any other app a note says this of, so they can suggest them together. Leave out one that didn't work, or that only one town, school or employer's own people could use, such as a city's water billing site.`;
}
