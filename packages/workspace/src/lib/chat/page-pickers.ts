import { type StoreId } from "../../schemas/store-id";
import { type BrowserTargetId } from "../../types";
import { actsIn, tabOfPage } from "../tab-activity";

/**
 * What a page asked to put up on the user's screen in answer to an agent's
 * click, which the app refused: the file chooser of an upload control, the
 * menu of a dropdown, the print dialog, the save, open and folder pickers, and
 * a video's floating window.
 */
export type PagePicker =
  | "file"
  | "folder"
  | "menu"
  | "open"
  | "pictureInPicture"
  | "print"
  | "save";

/** Per session, the pickers its pages were refused that it has not been told of, by tab. */
const owed = new Map<StoreId.Session, Map<string, Set<PagePicker>>>();

/**
 * A picker the page in tab `from` was refused while an agent drove it: kept
 * for the next result of the session that last acted in the tab, once per
 * kind.
 */
export function notePageRefusedPicker(
  from: BrowserTargetId,
  picker: PagePicker,
): void {
  const tabId = tabOfPage(from);
  const [driver] = actsIn(tabId);
  if (!driver) {
    return;
  }
  const tabs = owed.get(driver.sessionId) ?? new Map<string, Set<PagePicker>>();
  tabs.set(tabId, (tabs.get(tabId) ?? new Set()).add(picker));
  owed.set(driver.sessionId, tabs);
}

/**
 * The lines a result ends with when a page it drove asked for a picker the
 * app does not put up for an agent, each with what to do instead. Taken, so
 * each is told once.
 */
export function pageRefusedPickersNote({
  sessionId,
}: {
  sessionId: StoreId.Session;
}): string | undefined {
  const tabs = owed.get(sessionId);
  owed.delete(sessionId);
  if (!tabs || tabs.size === 0) {
    return undefined;
  }
  const lines = [...tabs].flatMap(([tabId, pickers]) =>
    [...pickers].map((picker) => refusedPickerLine(tabId, picker)),
  );
  return `${lines.join("\n")}\n`;
}

function refusedPickerLine(tabId: string, picker: PagePicker): string {
  const opened = `The page in tab ${tabId} tried to open`;
  switch (picker) {
    case "file": {
      return `${opened} a file chooser, which is not shown for your clicks: attach files with \`agent-browser upload <file input> <path>\`. A file only the user has, ask them for.`;
    }
    case "folder":
    case "open": {
      return `${opened} a system ${picker === "folder" ? "folder" : "file"} picker, which is not shown for your clicks, and the page was told it was canceled. Ask the user to pick it in the tab themselves.`;
    }
    case "menu": {
      return `${opened} a dropdown's menu, which is not shown for your clicks or keys, so nothing in it was chosen: choose with \`agent-browser select <dropdown> '<option>'\`.`;
    }
    case "pictureInPicture": {
      return `${opened} a video in a floating window, which is not shown for your clicks, and the page was told it needs the user's own click. Ask the user to click the page's picture-in-picture button if they want it.`;
    }
    case "print": {
      return `${opened} the print dialog, which is not shown for your clicks. Save the page as a PDF with \`agent-browser pdf <path>\`.`;
    }
    case "save": {
      return `${opened} a system save dialog, which is not shown for your clicks, and the page was told it was canceled. Look for a download link or button instead, or ask the user to save it in the tab themselves.`;
    }
  }
}
