import { TOOL_NAMES } from "../../tools/name";
import { APP_NAME } from "@instrument-org/shared";

/** What the chat is told of an app it connected that the directory doesn't list. */
export function suggestAppLine({ name, slug }: { name: string; slug: string }) {
  return `${name} isn't in the ${APP_NAME} app directory. Once it has done what the user asked, call ${TOOL_NAMES.offerFeedback} with \`app\` "${slug}" just before your last words, so they can suggest it. Not if it didn't work, or if only the user's own company could use it.`;
}
