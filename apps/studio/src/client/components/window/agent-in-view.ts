/**
 * The tabs an agent put in view (opened in front, raised, stepped back or
 * forward, or replaced), so what they show is not logged as the person's.
 * Two things see a tab in view, each by its own measure: the window, the tab
 * with the keyboard by its address (`seeInView`), and the file screen, a
 * file shown on either side by its path (`seeFileShown`). An agent's request
 * is the agent's once either sees its tab within a second; a tab not seen by
 * then is never the agent's, so one it opened behind is the person's when
 * they bring it up. Once seen, the tab stays the agent's until the keyboard
 * leaves it, it is hidden, or it goes somewhere else, each the person's
 * doing; another request for a tab already the agent's keeps it so.
 */
const COMES_INTO_VIEW_MS = 1000;

type Mark = {
  /** The file the file screen saw, once it has seen the tab. */
  file?: string;
  /** The address the window saw, once it has seen the tab. */
  href?: string;
  /** When the agent last asked, while no one has seen what it asked. */
  pendingSince?: number;
  seen: boolean;
};

const marks = new Map<string, Mark>();
let keyboardTab: string | undefined;

export function markPutInViewByAgent(tabId: string, now = Date.now()) {
  marks.set(tabId, {
    ...(marks.get(tabId) ?? { seen: false }),
    pendingSince: now,
  });
}

function see(
  tabId: string,
  measure: "file" | "href",
  value: string | undefined,
  now: number,
): boolean {
  const mark = marks.get(tabId);
  if (mark === undefined) {
    return false;
  }
  if (mark.pendingSince !== undefined) {
    if (now - mark.pendingSince <= COMES_INTO_VIEW_MS) {
      // What the agent asked for, seen in time: the other measure takes
      // what it sees next as the agent's too.
      marks.set(tabId, { [measure]: value, seen: true });
      return true;
    }
    delete mark.pendingSince;
  }
  if (!mark.seen) {
    marks.delete(tabId);
    return false;
  }
  if (!(measure in mark)) {
    mark[measure] = value;
    return true;
  }
  if (mark[measure] === value) {
    return true;
  }
  marks.delete(tabId);
  return false;
}

/**
 * Told the tab with the keyboard and its address, on each change; says
 * whether an agent put it there.
 */
export function seeInView(
  { href, tabId }: { href: string | undefined; tabId: string | undefined },
  now = Date.now(),
): boolean {
  if (keyboardTab !== undefined && keyboardTab !== tabId) {
    marks.delete(keyboardTab);
  }
  keyboardTab = tabId;
  return tabId === undefined ? false : see(tabId, "href", href, now);
}

/** Told whether a tab's file screen is shown, and its file, on each change. */
export function seeFileShown(
  {
    file,
    isShown,
    tabId,
  }: { file: string | undefined; isShown: boolean; tabId: string },
  now = Date.now(),
) {
  if (isShown) {
    see(tabId, "file", file, now);
  } else if (marks.get(tabId)?.seen === true) {
    marks.delete(tabId);
  }
}

/** Whether the tab is in view because an agent put it there. */
export function isInViewByAgent(tabId: string | undefined): boolean {
  return tabId !== undefined && marks.get(tabId)?.seen === true;
}
