import { instrumentLinkOf } from "@instrument-org/shared";

import { type StoreId } from "../../schemas/store-id";
import { type BrowserTargetId } from "../../types";
import { whyAppAddressOpensNothing } from "../broken-links";
import { actsIn, tabOfPage } from "../tab-activity";

/** What `instrument window show` puts in a tab of the user's, by an app address's kind. */
const SHOWN_KINDS = new Set<
  NonNullable<ReturnType<typeof instrumentLinkOf>>["kind"] | undefined
>(["app", "chat", "screen", "settings", "task"]);

/** An address with nothing in it a shell reads, as a page may write any. */
const PLAIN_ADDRESS = /^[\w.:/?=&-]+$/;

/** The most of a link's address a result repeats. */
const ADDRESS_MAX = 200;

/**
 * Per session, the links to an app its presses followed in its pages that it
 * has not been told of, by tab, each with whether it opened.
 */
const owed = new Map<StoreId.Session, Map<string, Map<string, boolean>>>();

/**
 * The page in tab `from` followed a link no web page answers (`slack://`, or
 * the app's own `instrument://`) while an agent drove it, which `opened` as a
 * tab of the app's or was refused: kept for the next result of the session
 * that last acted in the tab, once per address.
 */
export function notePageFollowedLink(
  from: BrowserTargetId,
  { opened, url }: { opened: boolean; url: string },
): void {
  const tabId = tabOfPage(from);
  const [driver] = actsIn(tabId);
  if (!driver) {
    return;
  }
  const tabs =
    owed.get(driver.sessionId) ?? new Map<string, Map<string, boolean>>();
  const links = tabs.get(tabId) ?? new Map<string, boolean>();
  links.set(url, opened || links.get(url) === true);
  tabs.set(tabId, links);
  owed.set(driver.sessionId, tabs);
}

/**
 * The lines a result ends with when a page it drove followed a link to an
 * app: where one of the app's own opened, which the agent cannot drive, and
 * that any other waits for the person's click. Taken, so each is told once.
 */
export async function pageFollowedLinksNote({
  sessionId,
}: {
  sessionId: StoreId.Session;
}): Promise<string | undefined> {
  const tabs = owed.get(sessionId);
  owed.delete(sessionId);
  if (!tabs || tabs.size === 0) {
    return undefined;
  }
  const lines = await Promise.all(
    [...tabs].flatMap(([tabId, links]) =>
      [...links].map(([url, opened]) => followedLinkLine(tabId, url, opened)),
    ),
  );
  return `${lines.join("\n")}\n`;
}

async function followedLinkLine(
  tabId: string,
  url: string,
  opened: boolean,
): Promise<string> {
  const address =
    url.length > ADDRESS_MAX ? `${url.slice(0, ADDRESS_MAX)}…` : url;
  const missing = await whyAppAddressOpensNothing(url);
  if (missing !== undefined) {
    return `The page in tab ${tabId} followed a link to ${address}, which names nothing in the app: ${missing}. Fix the link's address.`;
  }
  if (opened) {
    return `The page in tab ${tabId} opened ${address}, a screen of the app, in a tab of the user's, without bringing it up. It is theirs to use: \`agent-browser\` cannot read or drive it.`;
  }
  const refused = `The page in tab ${tabId} tried to open ${address}, which your click there does not open, and pressing it again won't help.`;
  return SHOWN_KINDS.has(instrumentLinkOf(url)?.kind) && PLAIN_ADDRESS.test(url)
    ? `${refused} To show it to the user, use \`instrument window show '${url}' --behind\`.`
    : `${refused} Ask the user to click it if they need it open.`;
}
