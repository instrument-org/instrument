import { humanCheckModelNote } from "../../model-text/notes/human-check-model-text";
import { type StoreId } from "../../schemas/store-id";
import { type BrowserConfig } from "../../types";
import { pageOfTab, tabsActedInBy } from "../tab-activity";

/** How many session-and-tab pairs keep what they were last told; the oldest go first past it. */
const KEPT = 256;

/**
 * What each session was last told of each tab, as the reason and the page
 * without its query (a challenge's token changes on every try), so a page
 * that stays on its check is reported once, and again only after it has
 * shown something else.
 */
const told = new Map<string, string>();

/**
 * The line an `agent-browser` result ends with when the page in the tab the
 * session last drove asks for a human-verification check, says it is rate
 * limited, or warns about the account: once per page state. Nothing for a
 * page with no web host, or where there is no window to ask.
 */
export async function humanCheckNote({
  browser,
  sessionId,
}: {
  browser: Pick<BrowserConfig, "humanCheck">;
  sessionId: StoreId.Session;
}): Promise<string | undefined> {
  const [tab] = tabsActedInBy(sessionId);
  const targetId = tab === undefined ? undefined : pageOfTab(tab);
  if (
    tab === undefined ||
    targetId === undefined ||
    browser.humanCheck === undefined
  ) {
    return undefined;
  }
  const key = `${sessionId} ${tab}`;
  const check = await browser.humanCheck(targetId).catch(() => undefined);
  const page = check === undefined ? null : URL.parse(check.url);
  if (
    check === undefined ||
    page === null ||
    !/^https?:$/.test(page.protocol)
  ) {
    told.delete(key);
    return undefined;
  }
  const state = `${check.reason} ${page.origin}${page.pathname}`;
  if (told.get(key) === state) {
    return undefined;
  }
  told.delete(key);
  told.set(key, state);
  for (const oldest of told.keys()) {
    if (told.size <= KEPT) {
      break;
    }
    told.delete(oldest);
  }
  return humanCheckModelNote({ host: page.host, reason: check.reason, tab });
}
