/**
 * The tab an agent last put in view (opened in front, raised, stepped back
 * or forward, or replaced), so what it shows is not logged as the person's.
 * It stays the agent's until another tab comes into view or the tab goes
 * somewhere else, either of which is the person's doing. A tab that does not
 * come into view soon after is never the agent's: one it opened behind is the
 * person's when they bring it up.
 */
const COMES_INTO_VIEW_MS = 1000;

let marked:
  | { at: number; isInView: false; tabId: string }
  | { href: string | undefined; isInView: true; tabId: string }
  | undefined;

export function markPutInViewByAgent(tabId: string, now = Date.now()) {
  marked = { at: now, isInView: false, tabId };
}

/**
 * Told the tab in view and where it is, on each change; says whether an
 * agent put it there.
 */
export function seeInView(
  { href, tabId }: { href: string | undefined; tabId: string | undefined },
  now = Date.now(),
): boolean {
  if (marked === undefined) {
    return false;
  }
  if (!marked.isInView) {
    if (marked.tabId === tabId) {
      marked = { href, isInView: true, tabId };
      return true;
    }
    if (now - marked.at > COMES_INTO_VIEW_MS) {
      marked = undefined;
    }
    return false;
  }
  if (marked.tabId === tabId && marked.href === href) {
    return true;
  }
  marked = undefined;
  return false;
}

/** Whether the tab is in view because an agent put it there. */
export function isInViewByAgent(tabId: string | undefined): boolean {
  return marked?.isInView === true && marked.tabId === tabId;
}
