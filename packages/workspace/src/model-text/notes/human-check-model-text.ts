import { type HumanCheckReason } from "../../types";
import { WINDOW_COMMAND } from "../commands/window-command";

const SHOWS: Record<HumanCheckReason, string> = {
  "account-warning": "shows a warning about the account",
  challenge: "asks for a human-verification check",
  "rate-limit": "says too many requests were made",
};

/**
 * The line an `agent-browser` result ends with when the page in a tab asks
 * for what only the user can do. Fixed words and the site's host only: the
 * page's own text never reaches the agent this way.
 */
export function humanCheckModelNote({
  host,
  reason,
  tab,
}: {
  host: string;
  reason: HumanCheckReason;
  tab: string;
}): string {
  return `The page in tab ${tab} on ${host} ${SHOWS[reason]}. Only the user can get past it, in the tab: do not retry, solve or work around it. In a chat, hand them the tab with \`${WINDOW_COMMAND.name} wait ${tab} --title '<what to do>' --reason '<why>'\`; a task ends saying what it needs.\n`;
}
